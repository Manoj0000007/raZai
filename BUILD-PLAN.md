# Build plan — one function at a time

Deadline: 5 September 2026. Today: 29 August. Seven days.

Rule for every step below: it is finished when it works in the browser and
`npm run smoke` still passes. We do not start the next one until then.

---

## Where we are now

Built and working: the **control plane** — mandates (ES256), the policy engine
(7 rules), the hash-chained ledger, the machine-readable feed and discovery
document, webhook signature verification.

Missing: the **website**. What exists today is a developer console with eleven
buttons. It proves the engine runs; it is not a shop, and no customer would
ever see it.

So the plan is: build the real shop on top of the engine that already works.

---

## Step 1 · The storefront — DONE (29 Aug)

A real coffee shop at `/`. Product grid, product page, add to cart, cart
drawer, quantity changes. Black and white, no colour.

No AI yet, no mandates yet — just a shop a human can use. Everything after
this hangs off it, which is why it is first.

**Done when:** you can browse, add three things to a cart, change a quantity,
and see the right total. ✔

Shipped: `/` storefront with hero, product grid and the published agent limits;
`/product/[id]` with line art, pairings and what the fence says about that exact
item; `/cart` with quantities, removal and a live policy read-out; a header with
a live cart count; `/console` (the old eleven-button page, moved off the front
door). Line art is inline SVG — no stock photos of a shop that does not exist.

One judgement call: each product carries a badge saying whether an *agent* could
buy it — `agent-buyable`, `needs your approval`, `over agent cap`, `humans only`.
Colour appears only there and in the cart's policy read-out. Everything else is
black on white.

## Step 2 · Real Razorpay test payment — DONE (29 Aug)

Replace the simulated gateway with a real test-mode call: create the order via
the Orders API, open Razorpay Checkout on the page, receive the capture on the
webhook we already verify, and mark the order paid from that webhook rather
than from the browser saying so.

Also fixes the two live bugs in `.env.example`: `RAZORPAY_WEBHOOK_SECRET` is
currently a URL, and the Supabase key in there is the anon key, not the service
role key.

**Done when:** a real test card (4111 1111 1111 1111) moves an order to `paid`,
and the ledger shows the webhook event. ✔

Shipped: `POST /api/shop/checkout` (server prices the basket, creates the order),
`POST /api/shop/confirm` (recomputes Razorpay's `order_id|payment_id` signature —
the browser never decides that money moved), `POST /api/shop/fail`, the Razorpay
Checkout sheet on the cart page, a simulated payment sheet with a working decline
branch for when no credentials are set, and one outcome page that shows the same
four things whether the payment succeeded or failed.

The webhook now writes to the local store instead of Supabase — it was raising a
500 on every delivery — and attributes each event to a run by looking up our order
from Razorpay's `order_id`.

Also rebuilt the console as five locked stages instead of eleven loose buttons,
because a reader who cannot tell what happens next is not being shown a system,
only its controls.

## Step 2.5 · Make it actually autonomous — DONE (29 Aug)

Not in the original plan. It should have been.

The console made you click through every step, which meant the project had no
visible autonomy at all. Now: one form (what, how often, per-run limit, total
budget), one button, and then a server-side scheduler runs it unattended. Close
the tab and it keeps buying inside its limits.

The human is asked again only when a run trips `STEP_UP_REQUIRED`. A held run
stops the schedule until it is answered.

`/console` is the product. `/console/manual` is the old step-by-step page, kept
as a debugging tool and labelled as one.

## Step 3 · The AI shopping assistant — DONE (30 Aug)

A chat panel on the storefront. You type "I want light-roast coffee under
₹1,200, add whatever filter papers fit" and it does it.

This is the only place a language model runs. It gets four tools and nothing
else:

| tool | what it can do |
|---|---|
| `search_catalog` | read the public feed — never sees `cost_paise` |
| `propose_cart` | build a basket; the **server** prices it |
| `request_upsell` | ask the merchant agent for one pairing item |
| `request_payment` | ask to pay — which runs the policy engine |

The model can propose. It cannot price, sign, or charge. Every one of those is
deterministic code that already exists. That separation is the whole pitch: an
LLM in the loop, never in the money path.

**Done when:** a typed sentence produces a signed cart, and a sentence asking
for the ₹3,499 grinder produces a refusal the assistant explains in plain
English using the reason code. ✔

Built differently from the plan, and better: the sentence produces a **standing
order**, not a one-off cart. "Coffee and filter papers every week under ₹1,200"
sets up the recurring thing, which is what the agent actually is.

The model does one job — sentence to structured proposal — and everything it
returns is treated as untrusted input:

| the model may | the model may not |
|---|---|
| suggest which catalog items fit | invent a product id (dropped by the validator) |
| suggest a cadence | set a price (the server prices every basket) |
| suggest caps | raise a cap above the published policy (clamped) |
| write the sentence explaining itself | sign a mandate, call Razorpay, or approve anything |

And it does not run at all until a human presses **Confirm and start the
agent**. A model that goes straight from a sentence to a recurring charge has no
moment where a person could say no.

Refusal explanations are deliberately NOT model-generated — see decision 022.

**Not verified here:** the live Groq call. This sandbox blocks `api.groq.com`, so
the model path is written and its failure paths are tested, but the happy path
is only exercisable on a machine with network access to Groq.

That first real run immediately found something: the hardcoded model id had been
retired two weeks earlier. Model selection is now discovered from the API — see
decision 026.

## Step 4 · The consent screen — DONE (30 Aug)

The moment the human actually authorises the agent. A modal: "Let the assistant
spend up to ₹____ on coffee and accessories for the next 30 minutes." Approve
signs the intent mandate; Cancel signs nothing.

Plus the step-up screen for anything over ₹1,500 — same idea, one charge, one
approval.

**Done when:** the assistant cannot do anything at all before you approve, and
a ₹1,697 cart stops and waits for you. ✔

Two consent moments, both real:
- **Before anything starts** — the assistant's proposal card. It shows the exact
  basket, the cadence and both limits, plus every change the validator made to
  what the model proposed. Nothing runs until "Confirm and start the agent".
- **Mid-flight** — a run above ₹1,500 holds, and the whole standing order stops
  until you approve or decline. Approving covers that one run.

## Step 5 · Refusals a customer can read — DONE (30 Aug)

`src/lib/explain.ts` maps every reason code to a sentence saying what happened,
why, and what you can do about it. The run feed and the held-run banner now lead
with the sentence and keep the code beside it in small type, so the audit trail
stays machine-readable while the screen stays human-readable.

Deliberately hand-written, not model-generated — see decision 022.

## Step 5 · Refusals a customer can read

### Original note

Right now a refusal is `MAX_TXN_AMOUNT`. A customer needs "That grinder is
₹3,499 and you approved ₹2,000 — want to raise the limit, or shall I find
something cheaper?"

Reason codes stay in the ledger and the API. The human sentence is a rendering
layer on top of them, so the audit trail stays machine-readable.

**Done when:** every one of the seven rules has a customer-facing sentence, and
none of them says "denied".

## Step 6 · The merchant dashboard

`/merchant` — orders, mandates and their status, the policy rules as editable
fields (change the ₹2,000 cap and watch the next checkout obey it), the live
ledger with the verify button, and the tamper demo.

The eleven-button console becomes this page's "developer" tab instead of the
front door.

**Done when:** you can lower the cap in the UI, and the next payment is refused
because of the change.

## Step 7 · Move storage to Supabase

The local JSON file becomes the Postgres schema that is already written
(`supabase/migrations/001_init.sql`). Same interface, so nothing above changes.

**Done when:** `npm run verify-chain` reports `(supabase)` and the chain is
intact across a server restart.

## Step 8 · Deploy and submit

Vercel, environment variables, the webhook pointed at the live URL, the
discovery document serving the real domain. Then the README, a two-minute
screen recording, and the submission.

**Done when:** a judge can open the URL and buy something with the assistant
without you touching anything.

---

## Order, and why

1 → 2 first because a shop that cannot take money is not a shop, and the AI has
nothing to be careful *about* until real money moves.

3 → 4 → 5 next because that is the actual submission: an AI buyer, a fence, and
a refusal that explains itself.

6 → 7 → 8 last because they are polish, migration and shipping. If the week runs
short, 7 is the one to drop — the local backend already announces itself
honestly in every response, and no judge will penalise a demo that says what it
is.
