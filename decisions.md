# Decisions

Every non-obvious choice, why it was made, and what was rejected. Written as we
go, not reconstructed afterwards — this file is both the design record and the
interview prep.

---

## 001 · Money is stored as integer paise, never a float

**Decision.** All amounts are `bigint` columns named `*_paise`.

**Why.** Binary floating point cannot represent 0.1 exactly. `0.1 + 0.2 !== 0.3`
in every IEEE-754 language, JavaScript included. In a payment system a rounding
error is not an inconvenience, it is a defect that shows up as a one-paisa
mismatch during reconciliation and takes a day to find.

**Rejected.** `numeric(12,2)` — correct, but it round-trips through JavaScript as
a string or a lossy number, and every call site then has to remember which.
Integers in the smallest unit are what payment APIs themselves use, Razorpay
included.

---

## 002 · Payload hashes use canonical JSON, not `JSON.stringify`

**Decision.** `src/lib/canonical.ts` sorts object keys recursively before hashing.

**Why.** `{"a":1,"b":2}` and `{"b":2,"a":1}` are the same object but different
strings, so they produce different SHA-256 digests. Postgres does not preserve
`jsonb` key order. Without canonicalisation, a payload written on Monday would
fail verification on Tuesday and the ledger would report tampering that never
happened — the worst possible failure for an audit tool, because it destroys
trust in the true positives too.

**Also rejected on purpose.** The canonicaliser throws on `undefined`, `NaN`,
`Infinity` and `Date` rather than coercing them. Silent coercion is how hash
bugs get shipped.

---

## 003 · Ledger sequence and `prev_hash` are assigned inside Postgres

**Decision.** Writes go through `append_ledger_event()`, which takes
`pg_advisory_xact_lock` before reading the head.

**Why.** Read-then-write in application code has a race: two requests both read
"head is seq 5", both compute `prev_hash` from row 5, both insert seq 6. The
chain forks and every later verification fails. Node's single thread does not
save you — the await between the read and the write is exactly where the other
request runs. Only the database can serialise this.

**Rejected.** A `SERIAL` column plus an application-side hash (still racy);
a Redis lock (another service to run, and a lock outside the transaction that
does the write is not a lock).

---

## 004 · The hashed material is a fixed-order delimited string, not JSON

**Decision.** `seq|ts_iso|run_id|actor|action|payload_hash|reason_code|prev_hash`

**Why.** The string has to be built identically in two languages — plpgsql on
insert, TypeScript on verification. A flat string with a fixed field order has
no ordering ambiguity to get wrong. Canonical JSON is used one level down, for
the payload, where the input genuinely is a nested object.

**Guard.** `tests/ledger.test.ts` asserts the exact literal format, so changing
one side without the other fails a test rather than corrupting a chain.

---

## 005 · Timestamps in the chain are stored as text

**Decision.** `ledger_events` has both `occurred_at timestamptz` (for querying)
and `ts_iso text` (the value that gets hashed).

**Why.** A `timestamptz` re-rendered by a different client, driver or timezone
setting can produce a different string — different precision, different offset
notation — and the digest would not reproduce. Hashing the exact stored text
removes the entire class of bug. ISO-8601 UTC also sorts lexicographically in
chronological order, so nothing is lost.

---

## 006 · The webhook verifies the raw body, before parsing

**Decision.** `await request.text()` → HMAC compare → only then `JSON.parse`.

**Why.** Razorpay signs the exact bytes it sent. Parsing to an object and
re-serialising changes whitespace and key order, so the recomputed digest no
longer matches. This is the most common way webhook verification is silently
broken. Comparison uses `timingSafeEqual`, not `===`.

**Consequence, chosen deliberately.** A request with a bad signature is NOT
written to the ledger. The ledger is this merchant's record of its own money
actions; letting an unauthenticated stranger append to it at will would make it
useless. Rejections go to application logs.

---

## 007 · `.well-known` is served through a rewrite

**Decision.** `next.config.ts` rewrites `/.well-known/agentic-commerce.json` to
`/api/discovery`.

**Why.** The Next.js app router ignores directories whose names begin with a
dot, so a folder named `.well-known` never registers as a route. A rewrite is
the supported route to a well-known URI.

---

## 008 · The discovery document claims no protocol conformance

**Decision.** `"conformance": "none-claimed"`, with `inspired_by: ["ACP", "AP2"]`.

**Why.** The four checkout verbs are ACP-shaped and the mandate chain is
AP2-shaped, and saying so shows the reading. Claiming compliance we have not
tested against a conformance suite is the single easiest thing in this project
for a reviewer to catch, and it would cast doubt on everything else in the repo.

---

## 009 · The app refuses to run on live Razorpay credentials

**Decision.** `assertTestMode()` throws unless `RAZORPAY_KEY_ID` starts with
`rzp_test_`.

**Why.** Cheap, and it makes the safety property structural instead of a promise
in a README.

---

## 010 · The demo runs on a local JSON file, and says so

**Decision.** `src/lib/store.ts` is a single JSON file under `.razai/`, and every
API response carries `backend: "local-file"`.

**Why.** A reviewer with five minutes should not have to create a Supabase
project to see the system work. `npm install && npm run dev` has to be the whole
setup or the project is judged on its README instead of its behaviour.

**Rejected.** Pretending the file store is the database. The Postgres backend is
strictly stronger — the advisory lock in `append_ledger_event()` serialises
across processes, while a promise queue in one Node process cannot — so the
weaker one announces itself in every response rather than being quietly
equivalent-looking.

---

## 011 · Idempotency is checked BEFORE policy, not after

**Decision.** `complete()` looks up the idempotency key first and returns the
original order without evaluating policy.

**Why.** Paying consumes the cart mandate. Evaluate policy first and a retry is
refused with `MANDATE_VALID` — a correct refusal of the wrong question. The
caller is not proposing a new charge, it is asking what happened to the old one.
Found by actually pressing the retry button twice; the ordering looked fine on
paper.

---

## 012 · The upsell re-signs the cart instead of amending it

**Decision.** `upsell()` clears `signed_total_paise`, then issues a brand new
cart mandate over the new basket.

**Why.** A signature covers a specific basket. Adding an item and keeping the
old signature would mean the human authorised one thing and paid for another —
which is precisely the agentic-commerce failure this project is about. The old
mandate is discarded rather than extended.

---

## 013 · Step-up is a third verdict, not a denial

**Decision.** The policy engine returns `allow | deny | step_up`.

**Why.** Collapsing "needs a human" into "denied" loses the distinction that
matters operationally: a denial is the agent doing something it may never do, a
step-up is the agent doing something it may do with supervision. They need
different UI, different metrics, and different reason codes. Nothing reaches the
gateway on a step-up.

---

## 014 · The browser never decides that a payment succeeded

**Decision.** Razorpay Checkout's success handler does not mark an order paid.
It relays `razorpay_order_id`, `razorpay_payment_id` and `razorpay_signature` to
`/api/shop/confirm`, which recomputes the HMAC over `order_id|payment_id` with
the API key secret and refuses on a mismatch.

**Why.** The success handler runs in the user's browser. Anyone can open dev
tools and call it with whatever arguments they like. A demo that trusts it is a
demo where a stranger can mark their own order paid.

**Consequence.** In simulated mode there is no signature to verify, so the
response says `confirmed_via: "simulated"` and the ledger records that. The app
never claims a verification it did not perform.

---

## 015 · Human checkout and agent checkout are separate code paths

**Decision.** `src/lib/shop.ts` (human) and `src/lib/checkout.ts` (agent) share
the catalog, the gateway, the order table and the ledger — but not the flow.

**Why.** A human buying for themselves has no mandate and passes no policy
engine, because there is no delegation to bound. Merging the two would mean
either humans inheriting an agent's spending cap or agents inheriting a human's
freedom. Both are wrong, and the second one is the bug this project exists to
prevent.

---

## 016 · A closed payment sheet is an outcome, not a non-event

**Decision.** Dismissing Razorpay Checkout, and the "decline" branch of the
simulated sheet, both POST to `/api/shop/fail`, which writes
`payment.failed / GATEWAY_DECLINED` to the ledger.

**Why.** "Nothing happened" and "we tried and it did not work" are different
facts, and only one of them needs following up. A ledger that records only
successes is a marketing document.

---

## 017 · The console is a sequence, not a control panel

**Decision.** Five stages, each locked until the previous one has happened, each
stating in one sentence what it does and showing its own result in place.

**Why.** The first version was eleven equal-weight buttons in a column. It was
accurate and unreadable: nothing told you where you were, what was next, or why
any button was there. If a reader cannot tell what happens next, the interface is
not explaining the system, it is only exposing it. The lock order is not
decorative — each stage genuinely cannot run without the one above it, so the
interface is now shaped like the constraint.

---

## 018 · The human sets a standing order and then does nothing

**Decision.** The console's only action is creating a standing order: what to
buy, how often, the per-run limit and the total budget. A `setInterval` in the
server process then runs it — signing a fresh mandate per run, shopping, facing
the policy engine, paying or being refused — with no browser involved.

**Why.** The two console designs before this one both required a click at every
step. That is not an agent, it is a checkout wizard with unusual labels, and the
project's whole claim — *bounded autonomy* — was invisible because there was no
autonomy on screen. Caught by the person building it, not by me, which is worth
recording.

**Consequence, and the actual product.** The human hears from the agent again in
exactly one situation: a run trips `STEP_UP_REQUIRED` and waits. An agent that
asks permission for everything is a form; an agent that asks for nothing is a
standing invitation to lose money. It asks when the rules say a person should
decide, and not otherwise. A held run also stops the schedule — continuing to buy
while one purchase waits for approval would make the approval meaningless.

---

## 019 · A fresh mandate per run, not one long-lived key

**Decision.** Every scheduled run calls `createIntent()` and gets its own
30-minute mandate, capped at the smaller of the per-run limit and the budget
remaining.

**Why.** The alternative is one standing permission the agent holds forever. If a
run is compromised, what leaks should be authority over one basket for one
window — not the standing order itself.

---

## 020 · The agent knows when it is finished

**Decision.** A run is not attempted when the remaining budget cannot cover the
basket; the standing order completes itself with `BUDGET_EXHAUSTED`.

**Why.** Stopping only at zero meant waking up every interval to be refused for
`MANDATE_CAP`, forever, filling the ledger with noise indistinguishable from a
malfunction. Found by watching it run for two minutes rather than by reading the
code.

---

## 021 · The model proposes; validated code disposes

**Decision.** `src/lib/llm.ts` is the only file that talks to an LLM. It returns
a JSON proposal, which `validatePlan()` then treats as untrusted input: product
ids that do not exist are dropped, caps are clamped to the published policy,
intervals are snapped to ones the UI offers, and every change is reported to the
human as a warning.

**Why.** This is the whole safety argument of the project applied to the model
itself. A hallucinating model cannot cost anyone money here — the worst it can
do is propose something the validator rejects or the policy engine refuses. The
four operations that move money (pricing, signing, gating, charging) are
deterministic code and the model touches none of them.

**Also.** The proposal is not acted on until a human confirms it. A model that
can go from a sentence straight to a recurring charge has no moment where a
person could say no.

---

## 022 · Refusal explanations are hand-written, not generated

**Decision.** `explainRefusal()` is a switch over reason codes returning fixed
sentences. No model call.

**Why.** These strings are load-bearing — they are how a person understands why
their money did not move. A model that phrases one badly, or invents a limit
that does not exist, would be worse than the raw reason code. The codes stay in
the ledger; this is only the rendering layer on top of them.

---

## 023 · No key is a supported state, and it is visible

**Decision.** With `GROQ_API_KEY` unset — or set but failing — the assistant
falls back to keyword matching, labels itself "keyword matching · no model key",
and prints the model error when there was one.

**Why.** A demo that silently degrades into string matching while presenting
itself as AI is precisely the kind of thing this project argues against. It also
means the repo runs for a reviewer who has no key, which matters four days
before a deadline.

---

## 024 · The catalog has things the agent may not buy

**Decision.** Twenty products across four categories, two of which
(`equipment`, `stored_value`) no mandate covers, plus two items priced above the
per-payment ceiling and two between the step-up threshold and that ceiling.

**Why.** A fence you have never seen refuse anything is indistinguishable from no
fence. The shop needs an espresso machine nobody's agent can buy, and a
gooseneck kettle at ₹1,999 that sits just under the ceiling, so all four badge
states — buyable, needs approval, over cap, humans only — appear on the real
storefront rather than in a description of it.

---

## 025 · A standing order that could never work says so

**Decision.** When the basket costs more than the entire budget, the standing
order completes immediately with `BASKET_OVER_BUDGET` and writes one run row
explaining it.

**Why.** The first version ended silently with zero runs and the status
"completed", which is indistinguishable from a bug. Having spent the budget and
never having been able to afford it are different facts and need different
words.

---

## 026 · The model id is discovered at runtime, not hardcoded

**Decision.** `resolveModel()` asks `GET /openai/v1/models` which models this API
key can actually reach, and picks the first from a preference list
(`openai/gpt-oss-120b`, `qwen/qwen3.6-27b`, `openai/gpt-oss-20b`). A 404 from a
chat call clears the cache and re-resolves once. `GROQ_MODEL` in the environment
overrides the whole mechanism.

**Why.** The first version hardcoded `llama-3.3-70b-versatile`, which Groq shut
down on 16 August 2026. Every assistant request returned 404 and the feature
silently fell back to keyword matching — working, labelled, but not what anyone
wanted. Hosted models are retired on a schedule; a hardcoded id is a bug with a
delay on it, and the delay is exactly as long as it takes for it to matter.

**Consequence.** The proposal card names the model that actually answered rather
than the one the code hoped for, so the next retirement shows up as a different
name on screen instead of a silent downgrade.

**What this cost.** Nothing, this time, because the fallback was already built
and already honest about itself. That is the argument for building the honest
fallback first.

---

## 027 · A model that proposes nothing has still answered

**Decision.** `planShopping()` falls back to the keyword planner only on a real
failure — network, HTTP status, unparseable JSON. A model that returns a valid
response with an empty basket keeps its answer.

**Why.** Asked to buy a ₹5,000 gift card, the model correctly declined to
propose it and explained that the shop's rules would refuse it. The code treated
an empty `items` array as a failed call, discarded that explanation, and fell
back to keyword matching — which then cheerfully proposed the gift card. The
fallback was worse than the thing it replaced, and the shopper was told "no
model key is set" when their key was working fine.

**Two fixes, because one was not enough.** The prompt now says never to return an
empty basket — an item the shop will refuse still belongs in the proposal,
because watching the refusal happen is the point. And the code no longer treats
an empty basket as an error, so if the model declines anyway, its words survive.

**The general shape of the mistake:** a fallback that triggers on a *valid but
unexpected* answer will keep replacing good output with worse output, and the
error message will point at the wrong thing.
