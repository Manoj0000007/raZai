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

Day 0 of a 7-day build. Working today:

| | |
|---|---|
| `GET /.well-known/agentic-commerce.json` | the document an AI buyer reads first |
| `POST /api/webhooks/razorpay` | raw-body HMAC verification, 401 on bad signature |
| `append_ledger_event()` | race-safe, hash-chained ledger append |
| `npm run verify-chain` | walks the chain and proves it is intact |
| `npm run test:ledger` | 11 tests covering tamper, delete, reorder and re-link |

Not built yet: catalog, cart, mandate signing, policy engine, the agents, the UI.

---

## Setup

```bash
npm install
cp .env.example .env.local     # fill it in; never commit it
npm run test:ledger            # passes with no database
npm run dev
```

Then apply `supabase/migrations/001_init.sql` in the Supabase SQL editor.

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
