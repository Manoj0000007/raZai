/**
 * Reason codes, rendered for people.
 *
 * Deliberately hand-written and deliberately NOT a model call. These strings are
 * load-bearing — they are how a person understands why their money did not move
 * — and a model that phrases one badly, or invents a limit that does not exist,
 * would be worse than showing the raw code. The codes stay in the ledger and the
 * API; this is only the rendering layer on top of them.
 *
 * Its own file rather than part of llm.ts so client components can import it
 * without pulling the model client, its prompt, and its fetch code into the
 * browser bundle.
 *
 * Every sentence here follows the same shape: what happened, why, and what the
 * person can do about it. "Denied" on its own tells someone nothing and makes a
 * working bound look identical to a bug.
 */

import { POLICY } from "./policy";
import { rupees } from "./money";

export function explainRefusal(reasonCode: string | null, detail = ""): string {
  switch (reasonCode) {
    case "MAX_TXN_AMOUNT":
      return `That basket is over the ${rupees(
        POLICY.MAX_TXN_AMOUNT.limit_paise,
      )} this shop lets an agent spend in one payment. Drop something from it, or buy it yourself.`;

    case "CATEGORY_ALLOWLIST":
      return "One of those items is in a category no agent mandate covers — a gift card or a machine, for instance. You can buy it yourself; an agent cannot, at any price.";

    case "MANDATE_CAP":
      return "That costs more than this standing order has left in its budget. Raise the total, or let it stop here.";

    case "DAILY_VELOCITY":
      return `That would be more than ${POLICY.DAILY_VELOCITY.max_count} payments today. It will try again tomorrow.`;

    case "STEP_UP_REQUIRED":
      return `This one is above ${rupees(
        POLICY.STEP_UP_REQUIRED.threshold_paise,
      )}, so it is waiting for you. Nothing was sent to the gateway and nothing else will be bought until you answer.`;

    case "PRICE_DRIFT":
      return "The price changed between the basket being signed and being paid for, so the payment was stopped. Nothing was charged.";

    case "MANDATE_VALID":
      return "The permission for that purchase is no longer usable — it was cancelled, already spent, or has expired.";

    case "DECLINED_BY_HUMAN":
      return "You declined this one. Nothing was charged, and the schedule carries on.";

    case "GATEWAY_DECLINED":
      return "The payment did not go through at the gateway. Nothing was charged — it is safe to try again.";

    case "BASKET_OVER_BUDGET":
      return "That basket costs more than the whole budget you gave this standing order, so nothing was attempted. Raise the total, or pick cheaper items.";

    case "BUDGET_EXHAUSTED":
    case "TOTAL_CAP_REACHED":
      return "This standing order has spent its budget and stopped itself. It will not ask for more.";

    case "ALREADY_CHARGED":
    case "ALREADY_PAID":
      return "This was already paid for. The repeat returned the original order instead of charging again.";

    case "NO_HEADROOM":
      return "The shop had an add-on to suggest but it would not have fit inside your limit, so it suggested nothing.";

    case "RUN_ERROR":
      return `Something went wrong during this run, so the standing order paused itself rather than retrying blindly. ${detail}`.trim();

    default:
      return detail || "The shop's rules stopped this one.";
  }
}
