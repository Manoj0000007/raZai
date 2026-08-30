/**
 * The policy engine — the fence.
 *
 * Every money action goes through `evaluate()` before anything irreversible
 * happens. It returns one of three verdicts and, always, the list of checks it
 * ran with a machine-readable reason code for each. "Denied" with no reason is
 * useless to an agent (it cannot adapt) and useless to a human (they cannot
 * tell a bug from a bound working correctly).
 *
 *   allow    proceed
 *   step_up  a human must approve this specific action before it proceeds
 *   deny     refuse, with the code of the first rule that failed
 *
 * The rules are DATA, not branches scattered through the checkout handler.
 * That is what makes the fence inspectable — the UI renders this same list,
 * so what a reviewer sees on screen is the thing that actually ran.
 */

import type { CartItem } from "./store";
import { findProduct } from "./catalog";

export interface PolicyConfig {
  MAX_TXN_AMOUNT: { limit_paise: number };
  DAILY_VELOCITY: { max_count: number; max_value_paise: number };
  CATEGORY_ALLOWLIST: { allowed: string[] };
  STEP_UP_REQUIRED: { threshold_paise: number };
  PRICE_DRIFT: { tolerance_paise: number };
  UPSELL_AUTHORITY: { max_discount_bps: number };
}

/** Defaults mirror policy_rules in 001_init.sql and the published discovery doc. */
export const POLICY: PolicyConfig = {
  MAX_TXN_AMOUNT: { limit_paise: 200000 },
  DAILY_VELOCITY: { max_count: 5, max_value_paise: 500000 },
  CATEGORY_ALLOWLIST: { allowed: ["consumables", "accessories"] },
  STEP_UP_REQUIRED: { threshold_paise: 150000 },
  PRICE_DRIFT: { tolerance_paise: 0 },
  UPSELL_AUTHORITY: { max_discount_bps: 1000 },
};

export type Verdict = "allow" | "deny" | "step_up";

export interface Check {
  code: string;
  label: string;
  verdict: Verdict;
  detail: string;
}

export interface PolicyInput {
  items: CartItem[];
  totalPaise: number;
  /** The total fixed at the moment the cart mandate was signed. */
  signedTotalPaise: number | null;
  mandateValid: boolean;
  mandateError?: string;
  mandateCapPaise: number;
  mandateSpentPaise: number;
  mandateExpiresAt: string;
  /** Paid orders so far today: count and value. */
  todayCount: number;
  todayValuePaise: number;
  /** Set once a human has clicked Approve for this exact cart. */
  humanApproved: boolean;
}

export interface PolicyResult {
  verdict: Verdict;
  /** Code of the first non-allow check. Null when everything passed. */
  reasonCode: string | null;
  reason: string;
  checks: Check[];
}

const rupees = (paise: number) => `Rs ${(paise / 100).toFixed(2)}`;

export function evaluate(input: PolicyInput): PolicyResult {
  const checks: Check[] = [];

  // 1 · The mandate itself. Everything below is meaningless if this fails.
  checks.push(
    input.mandateValid
      ? {
          code: "MANDATE_VALID",
          label: "Mandate signature & expiry",
          verdict: "allow",
          detail: `ES256 signature verified, valid until ${input.mandateExpiresAt}`,
        }
      : {
          code: "MANDATE_VALID",
          label: "Mandate signature & expiry",
          verdict: "deny",
          detail: input.mandateError ?? "mandate did not verify",
        },
  );

  // 2 · Category allowlist. Checked per line so the message can name the item.
  const banned = input.items.find((i) => {
    const p = findProduct(i.product_id);
    return !p || !POLICY.CATEGORY_ALLOWLIST.allowed.includes(p.category);
  });
  checks.push(
    banned
      ? {
          code: "CATEGORY_ALLOWLIST",
          label: "Allowed categories",
          verdict: "deny",
          detail: `"${banned.title}" is in category "${
            findProduct(banned.product_id)?.category ?? "unknown"
          }", which this mandate does not cover`,
        }
      : {
          code: "CATEGORY_ALLOWLIST",
          label: "Allowed categories",
          verdict: "allow",
          detail: `all items in ${POLICY.CATEGORY_ALLOWLIST.allowed.join(", ")}`,
        },
  );

  // 3 · Per-transaction ceiling.
  checks.push(
    input.totalPaise > POLICY.MAX_TXN_AMOUNT.limit_paise
      ? {
          code: "MAX_TXN_AMOUNT",
          label: "Max per transaction",
          verdict: "deny",
          detail: `${rupees(input.totalPaise)} exceeds the ${rupees(
            POLICY.MAX_TXN_AMOUNT.limit_paise,
          )} per-transaction limit`,
        }
      : {
          code: "MAX_TXN_AMOUNT",
          label: "Max per transaction",
          verdict: "allow",
          detail: `${rupees(input.totalPaise)} of ${rupees(POLICY.MAX_TXN_AMOUNT.limit_paise)}`,
        },
  );

  // 4 · The cart may never exceed what is left on its parent intent mandate.
  const remaining = input.mandateCapPaise - input.mandateSpentPaise;
  checks.push(
    input.totalPaise > remaining
      ? {
          code: "MANDATE_CAP",
          label: "Within delegated cap",
          verdict: "deny",
          detail: `${rupees(input.totalPaise)} exceeds ${rupees(remaining)} remaining on the intent mandate`,
        }
      : {
          code: "MANDATE_CAP",
          label: "Within delegated cap",
          verdict: "allow",
          detail: `${rupees(input.totalPaise)} of ${rupees(remaining)} remaining`,
        },
  );

  // 5 · Daily velocity. Two separate bounds; a burst of small charges is as
  //     much of a signal as one large one.
  const overCount = input.todayCount + 1 > POLICY.DAILY_VELOCITY.max_count;
  const overValue =
    input.todayValuePaise + input.totalPaise > POLICY.DAILY_VELOCITY.max_value_paise;
  checks.push(
    overCount || overValue
      ? {
          code: "DAILY_VELOCITY",
          label: "Daily velocity",
          verdict: "deny",
          detail: overCount
            ? `this would be payment ${input.todayCount + 1} today; the limit is ${POLICY.DAILY_VELOCITY.max_count}`
            : `today's total would reach ${rupees(
                input.todayValuePaise + input.totalPaise,
              )}; the limit is ${rupees(POLICY.DAILY_VELOCITY.max_value_paise)}`,
        }
      : {
          code: "DAILY_VELOCITY",
          label: "Daily velocity",
          verdict: "allow",
          detail: `payment ${input.todayCount + 1} of ${POLICY.DAILY_VELOCITY.max_count} today, ${rupees(
            input.todayValuePaise + input.totalPaise,
          )} of ${rupees(POLICY.DAILY_VELOCITY.max_value_paise)}`,
        },
  );

  // 6 · Price drift. The cart mandate froze a total; if the recomputed total
  //     differs at all, the price moved after the human authorised it.
  const drift =
    input.signedTotalPaise === null ? 0 : Math.abs(input.totalPaise - input.signedTotalPaise);
  checks.push(
    drift > POLICY.PRICE_DRIFT.tolerance_paise
      ? {
          code: "PRICE_DRIFT",
          label: "Price drift guard",
          verdict: "deny",
          detail: `total is ${rupees(input.totalPaise)} but the mandate was signed for ${rupees(
            input.signedTotalPaise ?? 0,
          )}`,
        }
      : {
          code: "PRICE_DRIFT",
          label: "Price drift guard",
          verdict: "allow",
          detail:
            input.signedTotalPaise === null
              ? "no signed total yet"
              : `matches the signed total exactly (${rupees(input.totalPaise)})`,
        },
  );

  // 7 · Step-up. Not a denial: an escalation. Above the threshold the agent
  //     may prepare the charge but a human has to press the button.
  const needsStepUp = input.totalPaise > POLICY.STEP_UP_REQUIRED.threshold_paise;
  checks.push(
    needsStepUp && !input.humanApproved
      ? {
          code: "STEP_UP_REQUIRED",
          label: "Human approval above threshold",
          verdict: "step_up",
          detail: `${rupees(input.totalPaise)} is above the ${rupees(
            POLICY.STEP_UP_REQUIRED.threshold_paise,
          )} threshold — a human must approve this charge`,
        }
      : {
          code: "STEP_UP_REQUIRED",
          label: "Human approval above threshold",
          verdict: "allow",
          detail: needsStepUp
            ? "above threshold, and a human approved this exact cart"
            : `below the ${rupees(POLICY.STEP_UP_REQUIRED.threshold_paise)} threshold`,
        },
  );

  // A deny anywhere beats a step_up anywhere; report the FIRST failure so the
  // reason code names a cause rather than a symptom.
  const denied = checks.find((c) => c.verdict === "deny");
  if (denied) {
    return { verdict: "deny", reasonCode: denied.code, reason: denied.detail, checks };
  }
  const stepUp = checks.find((c) => c.verdict === "step_up");
  if (stepUp) {
    return { verdict: "step_up", reasonCode: stepUp.code, reason: stepUp.detail, checks };
  }
  return {
    verdict: "allow",
    reasonCode: null,
    reason: `all ${checks.length} checks passed`,
    checks,
  };
}
