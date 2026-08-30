/**
 * The language model — and the fence around it.
 *
 * This is the only file in the project that talks to an LLM, and it is
 * deliberately small. The model does ONE job: turn a sentence a person typed
 * into a structured proposal. It does not price anything, sign anything, call
 * Razorpay, or decide whether a purchase is allowed. Those are the four things
 * that move money, and all four are deterministic code elsewhere in this repo.
 *
 * The shape of the trust boundary:
 *
 *   sentence → [ model ] → JSON proposal → [ validate ] → [ human confirms ] → agent
 *
 * Everything the model returns is treated as untrusted input. Product ids that
 * do not exist are dropped. Caps are clamped to the published policy. Intervals
 * are clamped to a sane range. A hallucinating model cannot cost you money — the
 * worst it can do is propose something the validator rejects or the policy
 * engine refuses.
 *
 * No key configured? `planShoppingRuleBased` below does the same job with plain
 * string matching. It is genuinely worse at understanding a sentence and
 * genuinely incapable of inventing a product, and the UI says which one ran.
 */

import { PRODUCTS, findProduct, publicProduct } from "./catalog";
import { POLICY } from "./policy";
import { rupees } from "./money";

const GROQ_BASE = "https://api.groq.com/openai/v1";
const GROQ_URL = `${GROQ_BASE}/chat/completions`;

/**
 * Model selection, in preference order.
 *
 * Hosted models get retired. `llama-3.3-70b-versatile` was the right answer
 * when this file was written and was shut down on 16 August 2026, which turned
 * every assistant request into a 404 and silently demoted the whole feature to
 * keyword matching. Hardcoding one model id is a bug with a delay on it.
 *
 * So: this list is a preference, not a promise, and `resolveModel()` below asks
 * the API which of them the key can actually reach. Setting GROQ_MODEL in the
 * environment overrides all of it.
 */
const PREFERRED_MODELS = [
  "openai/gpt-oss-120b",
  "qwen/qwen3.6-27b",
  "openai/gpt-oss-20b",
  "llama-3.3-70b-versatile",
];

/** Cached for the life of the process; re-resolved when a model 404s. */
let resolvedModel: string | null = null;

async function listAvailableModels(): Promise<string[]> {
  const res = await fetch(`${GROQ_BASE}/models`, {
    headers: { authorization: `Bearer ${process.env.GROQ_API_KEY}` },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Groq /models ${res.status}`);
  const body = (await res.json()) as { data?: { id?: string }[] };
  return (body.data ?? []).map((m) => String(m.id ?? "")).filter(Boolean);
}

async function resolveModel(): Promise<string> {
  const pinned = process.env.GROQ_MODEL?.trim();
  if (pinned) return pinned;
  if (resolvedModel) return resolvedModel;

  try {
    const available = await listAvailableModels();
    const chosen =
      PREFERRED_MODELS.find((m) => available.includes(m)) ??
      // Nothing preferred is available: take any text model, skipping the
      // audio and safety ones, which cannot answer a chat completion.
      available.find(
        (id) => !/whisper|tts|guard|safeguard|orpheus|embed/i.test(id),
      );
    if (!chosen) throw new Error("this key has access to no usable chat model");
    resolvedModel = chosen;
    if (chosen !== PREFERRED_MODELS[0]) {
      console.log(`[llm] using ${chosen} (first preference unavailable)`);
    }
    return chosen;
  } catch {
    // If discovery itself fails, try the first preference and let the chat
    // call report the real error.
    return PREFERRED_MODELS[0];
  }
}

export type PlannerKind = "model" | "rule-based";

export interface ShoppingPlan {
  items: { product_id: string; qty: number }[];
  interval_seconds: number;
  per_run_cap_paise: number;
  total_cap_paise: number;
  allow_upsell: boolean;
  /** One or two sentences addressed to the shopper. */
  reply: string;
}

export interface PlanResult {
  plan: ShoppingPlan;
  planner: PlannerKind;
  /** Everything the validator had to change or drop. Shown to the human. */
  warnings: string[];
  /** Present when the model was tried and failed; the rule-based plan is used. */
  modelError?: string;
}

export function modelConfigured(): boolean {
  return Boolean(process.env.GROQ_API_KEY);
}

/** Which model actually answered, once one has. Shown in the UI. */
export function activeModel(): string | null {
  return process.env.GROQ_MODEL?.trim() || resolvedModel;
}

// ---------------------------------------------------------------------------
// The prompt
// ---------------------------------------------------------------------------

function systemPrompt(): string {
  const catalog = PRODUCTS.map((p) => {
    const pub = publicProduct(p);
    return `- ${pub.id} | ${pub.title} | ${pub.category} | ${pub.price_display}`;
  }).join("\n");

  return `You help a shopper set up a recurring order at Tapri Coffee Roasters.

CATALOG (these ids are the ONLY ones that exist — never invent one):
${catalog}

LIMITS PUBLISHED BY THE SHOP — you cannot change these, only respect them:
- most an agent may spend in one payment: ${rupees(POLICY.MAX_TXN_AMOUNT.limit_paise)}
- anything above ${rupees(POLICY.STEP_UP_REQUIRED.threshold_paise)} pauses and waits for the human
- allowed categories: ${POLICY.CATEGORY_ALLOWLIST.allowed.join(", ")}
- at most ${POLICY.DAILY_VELOCITY.max_count} payments a day

Reply with ONLY a JSON object, no prose around it:
{
  "items": [{"product_id": "<id from the catalog>", "qty": <1-20>}],
  "interval_seconds": <30 | 120 | 604800 | 2592000>,
  "per_run_cap_paise": <integer paise>,
  "total_cap_paise": <integer paise>,
  "allow_upsell": <true|false>,
  "reply": "<one or two sentences to the shopper, plain English, no jargon>"
}

Rules for you:
- Amounts are INTEGER PAISE. Rs 1,200 is 120000.
- "weekly" is 604800, "monthly" is 2592000. If they want to watch it work now, 30.
- If they name a budget, use it for per_run_cap_paise. Set total_cap_paise to about
  four runs' worth unless they say otherwise.
- If they ask for something not in the catalog, pick the closest real item and say so
  in "reply". Never invent a product_id.
- If they ask for something the shop will refuse — a gift card, or something over the
  per-payment limit — STILL PUT IT IN "items". Say plainly in "reply" that the shop's
  rules will refuse it and why. Do not pretend it will work, and do not quietly leave
  it out: the shopper asked for it, and watching the refusal happen is the point.
- "items" must never be empty. If you genuinely cannot match anything, put the single
  closest catalog item in it and explain the mismatch in "reply".`;
}

// ---------------------------------------------------------------------------
// The model call
// ---------------------------------------------------------------------------

async function callModel(message: string, retriedAfter404 = false): Promise<ShoppingPlan> {
  const model = await resolveModel();

  const res = await fetch(GROQ_URL, {
    method: "POST",
    headers: {
      authorization: `Bearer ${process.env.GROQ_API_KEY}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model,
      // Low but not zero: this is extraction, not creative writing.
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: systemPrompt() },
        { role: "user", content: message.slice(0, 800) },
      ],
    }),
    // A shopper should not wait forever for a suggestion. If the model is slow,
    // the rule-based planner answers instead.
    signal: AbortSignal.timeout(12000),
  });

  if (!res.ok) {
    const body = await res.text();

    // The model we picked has been retired since we resolved it. Forget it,
    // ask the API what exists now, and try once more. Only once — a retry loop
    // against a broken key would just be a slower failure.
    if (res.status === 404 && !retriedAfter404) {
      console.warn(`[llm] ${model} is gone; re-resolving from the API`);
      resolvedModel = null;
      return callModel(message, true);
    }

    throw new Error(`Groq ${res.status} on ${model}: ${body.slice(0, 140)}`);
  }

  const body = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const content = body.choices?.[0]?.message?.content;
  if (!content) throw new Error("the model returned no content");

  return JSON.parse(content) as ShoppingPlan;
}

// ---------------------------------------------------------------------------
// The validator — the part that actually protects anything
// ---------------------------------------------------------------------------

const ALLOWED_INTERVALS = [30, 120, 604800, 2592000];

export function validatePlan(raw: Partial<ShoppingPlan>): {
  plan: ShoppingPlan;
  warnings: string[];
} {
  const warnings: string[] = [];

  // 1 · Items. Anything not in the server's catalog is dropped, not corrected.
  const items = (Array.isArray(raw.items) ? raw.items : [])
    .map((i) => ({
      product_id: String(i?.product_id ?? ""),
      qty: Math.min(20, Math.max(1, Math.floor(Number(i?.qty) || 1))),
    }))
    .filter((i) => {
      if (findProduct(i.product_id)) return true;
      warnings.push(`Dropped "${i.product_id}" — no such product in the catalog.`);
      return false;
    });

  // 2 · Interval, snapped to one the UI actually offers.
  let interval = Number(raw.interval_seconds);
  if (!ALLOWED_INTERVALS.includes(interval)) {
    const nearest = ALLOWED_INTERVALS.reduce((best, v) =>
      Math.abs(v - interval) < Math.abs(best - interval) ? v : best,
    );
    if (Number.isFinite(interval)) {
      warnings.push(`Interval snapped from ${interval}s to ${nearest}s.`);
    }
    interval = Number.isFinite(interval) ? nearest : 604800;
  }

  // 3 · Caps. Clamped to the published policy. The model does not get to raise
  //     a ceiling by asking for a bigger number.
  let perRun = Math.floor(Number(raw.per_run_cap_paise) || 200000);
  if (perRun > POLICY.MAX_TXN_AMOUNT.limit_paise) {
    warnings.push(
      `Per-run limit lowered to ${rupees(POLICY.MAX_TXN_AMOUNT.limit_paise)} — the shop does not allow more in one payment.`,
    );
    perRun = POLICY.MAX_TXN_AMOUNT.limit_paise;
  }
  perRun = Math.max(10000, perRun);

  let total = Math.floor(Number(raw.total_cap_paise) || perRun * 4);
  if (total < perRun) {
    warnings.push("Total budget raised to cover at least one run.");
    total = perRun;
  }
  total = Math.min(total, 10_000_000);

  const basket = items.reduce((sum, i) => {
    const p = findProduct(i.product_id)!;
    return sum + p.price_paise * i.qty;
  }, 0);
  if (basket > perRun) {
    warnings.push(
      `This basket is ${rupees(basket)}, over the ${rupees(perRun)} per-run limit — every run would be refused for MAX_TXN_AMOUNT.`,
    );
  }

  return {
    plan: {
      items,
      interval_seconds: interval,
      per_run_cap_paise: perRun,
      total_cap_paise: total,
      allow_upsell: Boolean(raw.allow_upsell),
      reply: String(raw.reply ?? "").slice(0, 400) || "Here is what I would set up.",
    },
    warnings,
  };
}

// ---------------------------------------------------------------------------
// The fallback planner — no model, no API key, no network
// ---------------------------------------------------------------------------

export function planShoppingRuleBased(message: string): ShoppingPlan {
  const text = message.toLowerCase();

  // Budget. Two different figures can appear in one sentence — "under ₹1,200 a
  // time, stop after ₹5,000" — and treating them as the same number is how the
  // first version set a total of ₹10,000 when the shopper said ₹5,000.
  const perRunMatch = text.match(
    /(?:under|below|max|upto|up to|within|less than)\s*(?:₹|rs\.?|inr)?\s*([\d,]{2,7})/,
  );
  const totalMatch = text.match(
    /(?:stop after|total|altogether|in all|budget of)\s*(?:₹|rs\.?|inr)?\s*([\d,]{2,7})/,
  );
  const totalMatchBefore = text.match(
    /(?:₹|rs\.?|inr)?\s*([\d,]{2,7})\s*(?:total|altogether|in all)/,
  );
  const anyMoney = text.match(/(?:₹|rs\.?|inr)\s*([\d,]{2,7})/);

  const toPaise = (m: RegExpMatchArray | null) =>
    m ? Number(m[1].replace(/,/g, "")) * 100 : null;

  const perRunPaise = toPaise(perRunMatch) ?? toPaise(anyMoney) ?? 200000;
  const totalPaise =
    toPaise(totalMatch) ?? toPaise(totalMatchBefore) ?? Math.min(perRunPaise * 4, 1_000_000);

  const interval = /(30\s*sec|now|watch|demo)/.test(text)
    ? 30
    : /month/.test(text)
      ? 2592000
      : /(2\s*min|two\s*min)/.test(text)
        ? 120
        : 604800;

  // Match products by words in their title, description and category.
  const scored = PRODUCTS.map((p) => {
    const hay = `${p.title} ${p.description} ${p.category}`.toLowerCase();
    const score = hay
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 3 && text.includes(w)).length;
    return { p, score };
  })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);

  // Only keep matches as strong as the best one. Without this, "reorder the
  // Coorg blend" also picked up the filter papers, whose description happens to
  // contain the word "reorder" — a keyword matcher taking a distant second
  // place and presenting it as a choice.
  const best = scored[0]?.score ?? 0;
  const chosen = (scored.length > 0 ? scored.filter((s) => s.score === best) : [{ p: PRODUCTS[0], score: 0 }])
    .slice(0, 2)
    .map((s) => ({ product_id: s.p.id, qty: 1 }));

  return {
    items: chosen,
    interval_seconds: interval,
    per_run_cap_paise: Math.min(perRunPaise, POLICY.MAX_TXN_AMOUNT.limit_paise),
    total_cap_paise: Math.min(totalPaise, 10_000_000),
    allow_upsell: !/no\s*(extra|add-?on|upsell)/.test(text),
    reply:
      scored.length > 0
        ? "Matched what you wrote against the catalog by keyword. No model key is set, so this is plain string matching — check the items before you confirm."
        : "Nothing in your message matched the catalog, so this is the house coffee. No model key is set, so I am matching by keyword only.",
  };
}

// ---------------------------------------------------------------------------

export async function planShopping(message: string): Promise<PlanResult> {
  if (!modelConfigured()) {
    const { plan, warnings } = validatePlan(planShoppingRuleBased(message));
    return { plan, planner: "rule-based", warnings };
  }

  try {
    const raw = await callModel(message);
    const { plan, warnings } = validatePlan(raw);

    // An empty basket is NOT a failed model call, and treating it as one was a
    // bug: asked for a gift card, the model declined to propose anything and
    // said why — a perfectly good answer — and this code threw it away and
    // showed keyword matching instead, which then proposed the gift card
    // anyway. The model's words were more useful than the fallback's basket.
    //
    // So: a model that answered has answered. If it proposed nothing, the UI
    // shows its reply with nothing to confirm. Only a real failure — network,
    // HTTP, unparseable JSON — falls back.
    if (plan.items.length === 0) {
      warnings.push(
        "The assistant did not propose anything to buy. Read what it said, then either rephrase or set it up by hand below.",
      );
    }
    return { plan, planner: "model", warnings };
  } catch (err) {
    const { plan, warnings } = validatePlan(planShoppingRuleBased(message));
    return {
      plan,
      planner: "rule-based",
      warnings,
      modelError: err instanceof Error ? err.message : "the model call failed",
    };
  }
}

// `explainRefusal` lives in src/lib/explain.ts so client components can import
// it without pulling this file's model client into the browser bundle.
export { explainRefusal } from "./explain";
