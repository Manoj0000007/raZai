-- RaZAI — migration 001
-- Agentic commerce control plane: catalog, mandates, policy, orders, ledger.
--
-- Money-safety notes are inline. Read them; they are the interview answers.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Catalog
-- ---------------------------------------------------------------------------
create table products (
  id            text primary key,               -- stable sku, used by agents
  title         text        not null,
  description   text        not null default '',
  category      text        not null,           -- checked against the policy allowlist
  -- Money is stored in PAISE as an integer. Never floats: 0.1 + 0.2 != 0.3
  -- and a rounding error in a payment system is a defect, not a nuisance.
  price_paise   bigint      not null check (price_paise > 0),
  currency      text        not null default 'INR' check (currency = 'INR'),
  -- Cost floor the upsell agent may never discount below.
  cost_paise    bigint      not null check (cost_paise >= 0),
  in_stock      boolean     not null default true,
  created_at    timestamptz not null default now(),
  constraint price_covers_cost check (price_paise >= cost_paise)
);

-- ---------------------------------------------------------------------------
-- Mandates — the signed permissions an agent operates under
-- ---------------------------------------------------------------------------
create type mandate_kind   as enum ('intent', 'cart', 'payment');
create type mandate_status as enum ('active', 'consumed', 'expired', 'revoked');

create table mandates (
  id            text primary key,                   -- im_… / cm_… / pm_…
  kind          mandate_kind not null,
  parent_id     text references mandates(id),       -- cart -> intent, payment -> cart
  run_id        text         not null,
  status        mandate_status not null default 'active',
  -- The signed document itself (JWS compact serialisation) plus its decoded
  -- claims. We keep the JWS so anyone can re-verify the signature offline.
  jws           text         not null,
  claims        jsonb        not null,
  cap_paise     bigint       not null check (cap_paise > 0),
  spent_paise   bigint       not null default 0 check (spent_paise >= 0),
  expires_at    timestamptz  not null,
  created_at    timestamptz  not null default now(),
  constraint spent_within_cap check (spent_paise <= cap_paise),
  -- A cart mandate without a parent intent is an unbounded permission.
  constraint child_mandates_have_parents
    check (kind = 'intent' or parent_id is not null)
);

create index mandates_run_idx on mandates(run_id);

-- ---------------------------------------------------------------------------
-- Carts
-- ---------------------------------------------------------------------------
create type cart_status as enum ('open', 'signed', 'rejected', 'paid', 'cancelled', 'expired');

create table carts (
  id            text primary key,
  run_id        text        not null,
  status        cart_status not null default 'open',
  items         jsonb       not null default '[]'::jsonb,
  total_paise   bigint      not null default 0 check (total_paise >= 0),
  -- Set when the cart mandate is signed. If the recomputed total ever differs
  -- from this, the price drifted after the human authorised it -> refuse.
  signed_total_paise bigint,
  upsell_item_id     text references products(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index carts_run_idx on carts(run_id);

-- ---------------------------------------------------------------------------
-- Orders — our mirror of Razorpay state
-- ---------------------------------------------------------------------------
create type order_status as enum (
  'created', 'awaiting_payment', 'paid', 'failed', 'cancelled', 'refunded'
);

create table orders (
  id                  text primary key,
  run_id              text         not null,
  cart_id             text         not null references carts(id),
  status              order_status not null default 'created',
  amount_paise        bigint       not null check (amount_paise > 0),
  razorpay_order_id   text unique,
  razorpay_payment_id text unique,
  -- Derived from the cart mandate id. Sending the SAME key on a retry is what
  -- makes a retry safe: the gateway returns the original result instead of
  -- charging a second time. This is the single most important column here.
  idempotency_key     text         not null unique,
  failure_reason      text,
  created_at          timestamptz  not null default now(),
  updated_at          timestamptz  not null default now()
);

create index orders_run_idx on orders(run_id);

-- ---------------------------------------------------------------------------
-- Policy rules — the fence, as data, so it is inspectable and editable
-- ---------------------------------------------------------------------------
create table policy_rules (
  code        text primary key,     -- MAX_TXN_AMOUNT, DAILY_VELOCITY, …
  label       text    not null,     -- human name shown in the UI
  enabled     boolean not null default true,
  config      jsonb   not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);

insert into policy_rules (code, label, config) values
  ('MAX_TXN_AMOUNT',     'Max per transaction',   '{"limit_paise": 200000}'),
  ('DAILY_VELOCITY',     'Daily velocity',        '{"max_count": 5, "max_value_paise": 500000}'),
  ('CATEGORY_ALLOWLIST', 'Allowed categories',    '{"allowed": ["consumables", "accessories"]}'),
  ('STEP_UP_REQUIRED',   'Human approval above',  '{"threshold_paise": 150000}'),
  ('PRICE_DRIFT',        'Price drift guard',     '{"tolerance_paise": 0}'),
  ('MANDATE_VALID',      'Mandate validity',      '{}'),
  ('UPSELL_AUTHORITY',   'Upsell agent limits',   '{"max_discount_bps": 1000}');

-- ---------------------------------------------------------------------------
-- Ledger — append only, hash chained
-- ---------------------------------------------------------------------------
create table ledger_events (
  seq          bigint primary key,
  -- ISO-8601 UTC with millisecond precision. Stored as text because this exact
  -- string is hashed: a timestamptz re-rendered by a different client with
  -- different precision would not reproduce the digest. ISO-8601 UTC also
  -- sorts lexicographically in chronological order, so we lose nothing.
  ts_iso       text        not null,
  occurred_at  timestamptz not null,   -- same instant, for humans and queries
  run_id       text        not null,
  actor        text        not null,
  action       text        not null,
  payload_hash text        not null,
  payload      jsonb       not null default '{}'::jsonb,
  reason_code  text,
  prev_hash    text        not null,
  hash         text        not null unique
);

create index ledger_run_idx on ledger_events(run_id, seq);

-- Append-only, enforced by the database rather than by good intentions.
-- The service role bypasses RLS but NOT these triggers.
create or replace function ledger_is_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'ledger_events is append-only (attempted % on seq %)',
    tg_op, coalesce(old.seq, new.seq);
end;
$$;

create trigger ledger_no_update before update on ledger_events
  for each row execute function ledger_is_immutable();
create trigger ledger_no_delete before delete on ledger_events
  for each row execute function ledger_is_immutable();

-- ---------------------------------------------------------------------------
-- append_ledger_event() — the ONLY way to write to the ledger
--
-- Takes a transaction-scoped advisory lock so that two concurrent appends
-- cannot both read the same head and fork the chain. Without this lock the
-- chain is not a chain; it is a hopeful suggestion.
--
-- The chain input string below MUST stay byte-identical to chainInput() in
-- src/lib/ledger.ts. tests/ledger.test.mjs asserts they agree.
-- ---------------------------------------------------------------------------
create or replace function append_ledger_event(
  p_run_id       text,
  p_actor        text,
  p_action       text,
  p_payload      jsonb,
  p_payload_hash text,
  p_reason_code  text default null
) returns ledger_events
language plpgsql as $$
declare
  v_seq       bigint;
  v_prev_hash text;
  v_now       timestamptz;
  v_ts_iso    text;
  v_input     text;
  v_hash      text;
  v_row       ledger_events;
begin
  -- 8-byte key; any constant works, it just has to be the same one everywhere.
  perform pg_advisory_xact_lock(hashtext('razai_ledger'));

  select seq, hash into v_seq, v_prev_hash
    from ledger_events order by seq desc limit 1;

  if v_seq is null then
    v_seq       := 1;
    v_prev_hash := repeat('0', 64);
  else
    v_seq := v_seq + 1;
  end if;

  v_now    := clock_timestamp();
  v_ts_iso := to_char(v_now at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');

  v_input :=
    v_seq::text        || '|' ||
    v_ts_iso           || '|' ||
    p_run_id           || '|' ||
    p_actor            || '|' ||
    p_action           || '|' ||
    p_payload_hash     || '|' ||
    coalesce(p_reason_code, '') || '|' ||
    v_prev_hash;

  v_hash := encode(digest(v_input, 'sha256'), 'hex');

  insert into ledger_events
    (seq, ts_iso, occurred_at, run_id, actor, action,
     payload_hash, payload, reason_code, prev_hash, hash)
  values
    (v_seq, v_ts_iso, v_now, p_run_id, p_actor, p_action,
     p_payload_hash, coalesce(p_payload, '{}'::jsonb), p_reason_code,
     v_prev_hash, v_hash)
  returning * into v_row;

  return v_row;
end;
$$;
