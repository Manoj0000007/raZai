# The three-minute walkthrough

```bash
npm install
npm run dev          # http://localhost:3000
```

No database, no keys, no setup. State goes to a gitignored `.razai/` folder, the
mandate signing key is generated on first run, and the gateway is simulated
until Razorpay credentials are present. Every API response says which backend
and which gateway it used, so nothing here is dressed up as more than it is.

Optional, in `.env.local`: `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` for real
test-mode payments, and `GROQ_API_KEY` for the assistant. Both degrade honestly.

---

## What to show, in order

### 1 · The shop (`/`)

Twenty products. Look at the badge on each one:

| badge | meaning |
|---|---|
| **agent-buyable** | an agent with a valid mandate can buy this |
| **needs your approval** | over ₹1,500 — the agent prepares it, you release it |
| **over agent cap** | over ₹2,000 — refused before Razorpay is ever called |
| **humans only** | a category no mandate covers, at any price |

Then hit the **"Agent can buy"** toggle. The shop filters down to what a machine
could actually purchase for you. That toggle is the product in one control.

The strip at the bottom is the same document served to any AI buyer at
`/.well-known/agentic-commerce.json`. An agent that knows the ceiling never has
to discover it by being refused.

### 2 · Buy something yourself (`/cart` → Checkout)

Ordinary shopping. Worth noticing: your browser sends product ids and
quantities, never prices — the server re-prices every basket from its own
catalog. And Razorpay's success handler does not mark the order paid; the
signature goes back to the server, which recomputes it first.

The receipt shows the idempotency key and every ledger row for the run.

### 3 · Let the agent buy instead (`/console`) ← the actual point

Type what you want:

> *"Light roast coffee and filter papers every week, under ₹1,200 a time"*

You get a **proposal** — exact basket, cadence, both limits, and every change
the validator made to what the model suggested. Nothing runs until you press
**Confirm and start the agent**.

Then close the tab. A scheduler on the server takes over: each run signs a fresh
30-minute mandate, shops, faces seven policy rules, and pays or is refused. With
nobody watching.

**Try to break it.** Set up a standing order for the ₹5,000 gift card, or the
₹3,499 grinder. Every run is refused, unattended, with a reason code and a
sentence saying what you can do about it.

**The one time it needs you.** Pick a basket over ₹1,500. The run holds, the
whole standing order stops, and it waits. Approving covers that run only.

### 4 · The receipts

The ledger panel fills in as it works — the purchases *and* the refusals. Then:

```bash
npm run verify-chain     # exit 0 intact, exit 1 broken
```

Each row is sealed with the fingerprint of the row before it. Edit one and every
row after it fails. `/console/manual` has a button that does exactly that, so you
can watch it break — Postgres refuses the same edit outright.

---

## Every check the gate runs

| code | what it stops |
|---|---|
| `MANDATE_VALID` | an expired, cancelled or already-spent permission |
| `CATEGORY_ALLOWLIST` | a category no mandate covers |
| `MAX_TXN_AMOUNT` | more than ₹2,000 in one payment |
| `MANDATE_CAP` | more than the delegated budget has left |
| `DAILY_VELOCITY` | more than 5 payments or ₹5,000 in a day |
| `PRICE_DRIFT` | a price that changed after the basket was signed |
| `STEP_UP_REQUIRED` | escalates rather than refuses — a person decides |

---

## The invariant

Every path through the app is the same four steps in the same order:

```
mandate verification → policy evaluation → idempotent execution → append-only ledger
```

Nothing skips a step, and **every branch — including every refusal — writes
exactly one ledger row.** A refusal that leaves no trace is indistinguishable
from a request that never happened.

---

## What is real and what is simulated

| | |
|---|---|
| Mandate signing & verification | Real ES256 via `jose`; public key at `/.well-known/jwks.json` |
| Policy engine | Real — seven rules on every completion |
| Hash-chained ledger | Real SHA-256; same chain input as the Postgres function |
| Webhook signature check | Real HMAC over the raw body, `timingSafeEqual` |
| Autonomous scheduling | Real — a server-side timer, no browser involved |
| The assistant | Real model call when `GROQ_API_KEY` is set; keyword matching otherwise, and it says which |
| Razorpay orders | Real test-mode API call when credentials are set; a labelled simulation otherwise |
| Storage | Local JSON file; Postgres schema written and ready (`supabase/migrations/001_init.sql`) |

## Check it yourself

```bash
npm run smoke          # 28 assertions across the whole flow, needs the app running
npm run test:ledger    # 11 unit tests, no server needed
npm run verify-chain   # walks the chain
```
