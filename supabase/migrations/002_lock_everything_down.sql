-- RaZAI — migration 002
-- Row level security, and the deliberate absence of policies.
--
-- WHY THIS EXISTS
-- ---------------
-- 001 created the tables and stopped there. In Postgres, a table with RLS
-- disabled is readable and writable by any role that can reach it — and with
-- Supabase that includes the publishable (anon) key, which is public by design
-- and ships in browser code. So without this file, publishing the key means
-- publishing the ledger.
--
-- That is not hypothetical here: this project's publishable key was one push
-- away from a public GitHub repository. The key leaking was recoverable. The
-- tables having no lock on them at all was the actual defect.
--
-- WHAT THIS DOES
-- --------------
-- Enables RLS on every table and creates NO policies. In Postgres, RLS with no
-- policy means "deny everything" — the anon and authenticated roles can read
-- nothing and write nothing.
--
-- The app is unaffected. It connects with the SERVICE ROLE key, which bypasses
-- RLS by design. That is why the service role key must never reach a browser or
-- a git repository, and why src/lib/config.ts marks it server-side only.
--
-- Note what the service role does NOT bypass: the append-only triggers from 001.
-- Those raise on any UPDATE or DELETE of ledger_events regardless of role. RLS
-- decides who may reach the table; the triggers decide what may be done to it,
-- and nobody is exempt from the second one.

alter table products      enable row level security;
alter table mandates      enable row level security;
alter table carts         enable row level security;
alter table orders        enable row level security;
alter table policy_rules  enable row level security;
alter table ledger_events enable row level security;

-- Belt and braces: FORCE applies RLS even to the table's owner, so a future
-- migration that happens to run as the owner cannot quietly read around it.
alter table mandates      force row level security;
alter table carts         force row level security;
alter table orders        force row level security;
alter table ledger_events force row level security;

-- Deliberately no `create policy` statements.
--
-- If a public read of the catalog is ever wanted, it goes here and it is one
-- table only:
--
--   create policy "catalog is public" on products
--     for select to anon using (true);
--
-- Nothing else on this list should ever be readable by an unauthenticated
-- client. A ledger anyone can read is a ledger that leaks what a merchant
-- bought, when, and for how much.
