# RaZAI

**An agentic commerce control plane on Razorpay.**

An AI buyer can discover this merchant, negotiate a cart, and pay for it end to
end — and every rupee of that passes through a signed mandate, a policy gate
that can explain its verdict in a machine-readable reason code, and an
append-only ledger where each entry is sealed with the fingerprint of the one
before it.

> Every money action passes through **mandate verification → policy evaluation →
> idempotent execution → append-only ledger.**

---

## Why this exists

AI agents are about to start spending money on people's behalf. Two things break
immediately:

1. **Shops are unreadable to machines.** Websites are built for human eyes.
   An agent scraping a page buys the wrong size, or something out of stock.
2. **Nobody will hand an agent their card.** If an agent does spend, who proves
   what was authorised, for how much, and by whom?

RaZAI is the second half — the permission-and-receipts layer — with just enough
of the first half (a machine-readable storefront) to prove it end to end.

---

## Status

Day 1 of a 7-day build. The whole loop runs end to end with **no configuration
at all** — `npm install && npm run dev`, then walk the buttons top to bottom.
See `WALKTHROUGH.md` for what each one does.

| | |
|---|---|
| `/` | the storefront — a real shop a human can use |
| `/product/{sku}` | product page, with what the policy engine says about that item |
| `/cart` | cart with quantities and a live policy read-out |
| `/console` | the developer console: walk the agent flow button by button |
| `GET /.well-known/agentic-commerce.json` | the document an AI buyer reads first |
| `GET /.well-known/jwks.json` | public key, so anyone can verify a mandate offline |
| `GET /api/feed` | the machine-readable storefront |
| `POST /api/mandate/intent` | the human signs an intent mandate |
| `POST /api/checkout` | build a cart; server prices it and signs a cart mandate |
| `POST /api/checkout/{id}/upsell` | merchant agent proposes one bounded add-on |
| `POST /api/checkout/{id}/complete` | idempotency → policy → gateway → ledger |
| `POST /api/checkout/{id}/cancel` | revoke the cart mandate |
| `GET /api/ledger` | the audit trail plus a live chain verification |
| `POST /api/assistant/plan` | a sentence in, a validated standing-order proposal out |
| `POST /api/agent/standing-order` | create one; a server-side scheduler then runs it unattended |
| `POST /api/shop/checkout` | human checkout — server prices the basket, creates the order |
| `POST /api/shop/confirm` | verifies Razorpay's payment signature server-side |
| `POST /api/shop/fail` | records a payment that did not succeed |
| `POST /api/webhooks/razorpay` | raw-body HMAC verification, 401 on bad signature |
| `npm run smoke` | drives the whole walkthrough over HTTP — 28 assertions |
| `npm run verify-chain` | walks the chain and proves it is intact |
| `npm run test:ledger` | 11 tests covering tamper, delete, reorder and re-link |

Seven policy rules run on every completion: `MANDATE_VALID`,
`CATEGORY_ALLOWLIST`, `MAX_TXN_AMOUNT`, `MANDATE_CAP`, `DAILY_VELOCITY`,
`PRICE_DRIFT`, `STEP_UP_REQUIRED`.

Not built yet: an LLM-driven buyer agent (the current one is a deterministic
planner, and the README says so rather than calling it AI), campaign
orchestration, the Supabase-backed store behind the same interface.

## Setup

```bash
npm install
npm run dev                    # http://localhost:3000 — no config needed
```

That is the whole setup. State goes to a gitignored `.razai/` folder and the
mandate signing key is generated on first run.

To check it works, with the app running, in a second terminal:

```bash
npm run smoke                  # 22 assertions across the whole flow
npm run test:ledger            # 11 unit tests, no server needed
npm run verify-chain           # walks the chain, exit 0 intact / 1 broken
```

**Optional — real Razorpay test mode.** `cp .env.example .env.local`, fill in
`RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET`, and order creation becomes a real
test-mode API call instead of the simulated gateway. Every order reports which
one it used.

**Optional — Postgres instead of the local file.** Apply
`supabase/migrations/001_init.sql` **and `002_lock_everything_down.sql`** in the
Supabase SQL editor, then set `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY`.

002 is not optional. 001 leaves every table with row level security disabled,
which means the publishable key — public by design, shipped in browser code —
can read and write all of them, the ledger included. 002 enables RLS with no
policies, so nothing is readable by an unauthenticated client, and the app
reaches the data through the service role key, which bypasses RLS.

Check your own project with:

```sql
select tablename, rowsecurity from pg_tables where schemaname = 'public';
```

Every row must say `true`.

**Razorpay webhook.** Dashboard → Settings → Webhooks → add
`https://<your-deploy>/api/webhooks/razorpay`, set a secret, and put that secret
in `RAZORPAY_WEBHOOK_SECRET`. It is *not* the same value as your API key secret.

---

## Verifying the audit trail yourself

```bash
npm run verify-chain             # whole ledger
npm run verify-chain -- run_abc  # one run
```

Exits 0 when intact and 1 when broken, naming the sequence number of the first
break and which of the three failure modes it is: a row edited, a row deleted,
or rows reordered. It is a real command with a real exit code, not a badge in a
UI that could be saying anything.

---

## Threat model

| Attack | Mitigation |
|---|---|
| Forged webhook | HMAC-SHA256 over the raw body, `timingSafeEqual` comparison, 401 otherwise |
| Replayed webhook | Idempotency key derived from the cart mandate; a repeat is a no-op |
| Double charge on retry | Same idempotency key on every retry of a given cart |
| Price drift between quote and charge | Cart mandate fixes the total; a changed total fails `PRICE_DRIFT` |
| Over-delegation to the agent | Cart mandate can never exceed its parent intent mandate's cap |
| Quiet edit of history | Hash chain; editing row *n* breaks every row after it |
| Prompt injection via product data | The feed is server-authored; no model writes catalog rows |

## Deliberately not built

No live credentials — the app refuses to start unless the Razorpay key begins
with `rzp_test_`. No real UPI mandate (not available to a test merchant). No
custom cryptography — signing is ES256 via `jose`, hashing is SHA-256. No PCI
surface; card data never touches this application.

---

*RaZAI is an independent student project. Not affiliated with, endorsed by, or
connected to Razorpay.*
