/**
 * The autonomous buyer.
 *
 * This is the point of the whole project, and it is worth stating plainly
 * because an earlier version of the console obscured it: the human does not
 * click through a purchase. The human sets a standing order — what, how often,
 * up to how much — and then does nothing.
 *
 * From there the agent runs on a timer with nobody watching. Each run signs its
 * own intent mandate, shops, seals a cart, faces the policy engine, and either
 * pays or is refused. Every one of those steps happens server-side, in code,
 * with no UI involved. The console is a window onto it, not a controller of it.
 *
 * The human hears from it again in exactly one situation: a run trips
 * STEP_UP_REQUIRED and waits for approval. That is the design. An agent that
 * asks permission for everything is a form with extra steps; an agent that asks
 * for nothing is a standing invitation to lose money. It asks when the rules say
 * a person should decide, and not otherwise.
 */

import { complete, createCheckout, createIntent, upsell } from "./checkout";
import { findProduct } from "./catalog";
import { newId } from "./mandate";
import { rupees } from "./money";
import {
  appendEvent,
  getCart,
  getStandingOrder,
  putStandingOrder,
  type AgentRun,
  type StandingOrder,
} from "./store";

export interface CreateStandingOrderInput {
  label?: string;
  items: { product_id: string; qty: number }[];
  perRunCapPaise: number;
  totalCapPaise: number;
  intervalSeconds: number;
  allowUpsell: boolean;
  /** Run once immediately instead of waiting out the first interval. */
  startNow: boolean;
}

export async function createStandingOrder(
  input: CreateStandingOrderInput,
): Promise<StandingOrder> {
  const items = input.items
    .filter((i) => findProduct(i.product_id))
    .map((i) => ({ product_id: i.product_id, qty: Math.min(20, Math.max(1, i.qty)) }));

  if (items.length === 0) throw new Error("a standing order needs at least one real product");

  const now = Date.now();
  const so: StandingOrder = {
    id: newId("cart").replace("cart_", "so_"),
    label:
      input.label?.trim() ||
      items
        .map((i) => findProduct(i.product_id)!.title.split(" · ")[0])
        .join(" + ")
        .slice(0, 60),
    items,
    per_run_cap_paise: input.perRunCapPaise,
    total_cap_paise: input.totalCapPaise,
    spent_paise: 0,
    interval_seconds: input.intervalSeconds,
    next_run_at: new Date(now + (input.startNow ? 0 : input.intervalSeconds * 1000)).toISOString(),
    status: "active",
    allow_upsell: input.allowUpsell,
    created_at: new Date(now).toISOString(),
    runs: [],
  };

  await putStandingOrder(so);
  await appendEvent({
    runId: so.id,
    actor: "human",
    action: "standing_order.created",
    payload: {
      standing_order_id: so.id,
      label: so.label,
      items,
      per_run_cap_paise: so.per_run_cap_paise,
      total_cap_paise: so.total_cap_paise,
      interval_seconds: so.interval_seconds,
    },
  });

  return so;
}

/**
 * Runs currently in flight.
 *
 * The scheduler ticks faster than a run takes to finish. Without this, a slow
 * run would be started again on the next tick and the standing order would
 * double-buy — the exact failure the whole system exists to prevent, introduced
 * by the thing meant to demonstrate it.
 */
const inFlight = new Set<string>();

export async function runOnce(standingOrderId: string): Promise<AgentRun | null> {
  if (inFlight.has(standingOrderId)) return null;
  inFlight.add(standingOrderId);

  try {
    const so = getStandingOrder(standingOrderId);
    if (!so) return null;
    if (so.status === "cancelled" || so.status === "completed") return null;

    // Budget left across the whole standing order, not just this run.
    const remaining = so.total_cap_paise - so.spent_paise;

    // Stop when what is left cannot buy the basket, not merely when it hits
    // zero. Otherwise the agent keeps waking up every interval to be refused
    // for MANDATE_CAP, forever, filling the ledger with noise that looks like a
    // malfunction. Knowing when it is finished is part of being well behaved.
    const basketCost = so.items.reduce((sum, i) => {
      const p = findProduct(i.product_id);
      return sum + (p ? p.price_paise * i.qty : 0);
    }, 0);

    if (remaining <= 0 || remaining < basketCost) {
      // Two different situations, and telling them apart matters. Having spent
      // the budget is the agent finishing its job. Never being able to afford
      // the basket in the first place is a setup mistake, and ending silently
      // with zero runs would leave the person staring at "completed" wondering
      // what happened.
      await finish(
        so,
        "completed",
        so.spent_paise === 0 ? "BASKET_OVER_BUDGET" : "BUDGET_EXHAUSTED",
      );
      return null;
    }

    const runCap = Math.min(so.per_run_cap_paise, remaining);

    // 1 · The permission for THIS run. A fresh, short-lived mandate every time,
    //     rather than one long-lived key the agent keeps forever. If a run is
    //     compromised, what leaks is authority over one basket for one window.
    const { runId, mandate } = await createIntent({ capPaise: runCap });

    // 2 · Shop. The server prices it; the agent never sends a price.
    const { cart } = await createCheckout({
      intentMandateId: mandate.id,
      items: so.items,
    });

    // 3 · Optional upsell, bounded and re-signed.
    let workingCartId = cart.id;
    if (so.allow_upsell) {
      const result = await upsell(cart.id);
      workingCartId = result.cart.id;
    }

    // 4 · The gate, then the money. One operation, deliberately.
    const outcome = await complete({ cartId: workingCartId, humanApproved: false });
    const finalCart = getCart(workingCartId);

    const run: AgentRun = {
      id: newId("cart").replace("cart_", "run_"),
      standing_order_id: so.id,
      run_id: runId,
      at: new Date().toISOString(),
      outcome:
        outcome.verdict === "allow" ? "paid" : outcome.verdict === "step_up" ? "held" : "refused",
      reason_code: outcome.policy.reasonCode,
      reason: outcome.policy.reason,
      amount_paise: outcome.order?.amount_paise ?? finalCart?.total_paise ?? 0,
      order_id: outcome.order?.id ?? null,
      cart_id: workingCartId,
      items: (finalCart?.items ?? []).map((i) => ({ title: i.title, qty: i.qty })),
    };

    const next: StandingOrder = {
      ...so,
      runs: [run, ...so.runs],
      spent_paise: so.spent_paise + (run.outcome === "paid" ? run.amount_paise : 0),
      // A held run STOPS the schedule. Continuing to buy while one purchase is
      // waiting for a human would make the approval meaningless.
      status: run.outcome === "held" ? "awaiting_approval" : so.status,
      next_run_at: new Date(Date.now() + so.interval_seconds * 1000).toISOString(),
    };

    if (next.spent_paise >= next.total_cap_paise && next.status === "active") {
      await finish(next, "completed", "TOTAL_CAP_REACHED");
    } else {
      await putStandingOrder(next);
    }

    return run;
  } catch (err) {
    const so = getStandingOrder(standingOrderId);
    if (!so) return null;
    const run: AgentRun = {
      id: newId("cart").replace("cart_", "run_"),
      standing_order_id: so.id,
      run_id: "—",
      at: new Date().toISOString(),
      outcome: "error",
      reason_code: "RUN_ERROR",
      reason: err instanceof Error ? err.message : "the run failed",
      amount_paise: 0,
      order_id: null,
      cart_id: null,
      items: [],
    };
    // An error pauses the standing order. Retrying a run that failed for an
    // unknown reason, on a timer, unattended, is how one bug becomes fifty.
    await putStandingOrder({
      ...so,
      runs: [run, ...so.runs],
      status: "paused",
    });
    await appendEvent({
      runId: so.id,
      actor: "system",
      action: "standing_order.paused",
      reasonCode: "RUN_ERROR",
      payload: { standing_order_id: so.id, error: run.reason },
    });
    return run;
  } finally {
    inFlight.delete(standingOrderId);
  }
}

/** Release a run the policy engine held. The only button the human needs. */
export async function approveHeldRun(standingOrderId: string): Promise<AgentRun | null> {
  const so = getStandingOrder(standingOrderId);
  if (!so) throw new Error("unknown standing order");

  const held = so.runs.find((r) => r.outcome === "held");
  if (!held || !held.cart_id) throw new Error("nothing is waiting for approval");

  const outcome = await complete({ cartId: held.cart_id, humanApproved: true });

  const settled: AgentRun = {
    ...held,
    outcome: outcome.verdict === "allow" ? "paid" : "refused",
    reason_code: outcome.policy.reasonCode,
    reason: outcome.policy.reason,
    order_id: outcome.order?.id ?? null,
    amount_paise: outcome.order?.amount_paise ?? held.amount_paise,
  };

  await putStandingOrder({
    ...so,
    runs: so.runs.map((r) => (r.id === held.id ? settled : r)),
    spent_paise: so.spent_paise + (settled.outcome === "paid" ? settled.amount_paise : 0),
    status: "active",
    next_run_at: new Date(Date.now() + so.interval_seconds * 1000).toISOString(),
  });

  return settled;
}

/** Decline a held run without paying it. */
export async function declineHeldRun(standingOrderId: string): Promise<void> {
  const so = getStandingOrder(standingOrderId);
  if (!so) throw new Error("unknown standing order");
  const held = so.runs.find((r) => r.outcome === "held");
  if (!held) return;

  await appendEvent({
    runId: held.run_id,
    actor: "human",
    action: "step_up.declined",
    reasonCode: "DECLINED_BY_HUMAN",
    payload: { standing_order_id: so.id, cart_id: held.cart_id, amount_paise: held.amount_paise },
  });

  await putStandingOrder({
    ...so,
    runs: so.runs.map((r) =>
      r.id === held.id
        ? { ...r, outcome: "refused", reason_code: "DECLINED_BY_HUMAN", reason: "You declined this charge." }
        : r,
    ),
    status: "active",
    next_run_at: new Date(Date.now() + so.interval_seconds * 1000).toISOString(),
  });
}

export async function setStatus(
  standingOrderId: string,
  status: "active" | "paused" | "cancelled",
): Promise<StandingOrder> {
  const so = getStandingOrder(standingOrderId);
  if (!so) throw new Error("unknown standing order");

  const next: StandingOrder = {
    ...so,
    status,
    next_run_at:
      status === "active"
        ? new Date(Date.now() + so.interval_seconds * 1000).toISOString()
        : so.next_run_at,
  };
  await putStandingOrder(next);
  await appendEvent({
    runId: so.id,
    actor: "human",
    action: `standing_order.${status}`,
    payload: { standing_order_id: so.id },
  });
  return next;
}

async function finish(
  so: StandingOrder,
  status: "completed",
  reasonCode: "BUDGET_EXHAUSTED" | "BASKET_OVER_BUDGET" | "TOTAL_CAP_REACHED",
): Promise<void> {
  const note: AgentRun | null =
    reasonCode === "BASKET_OVER_BUDGET"
      ? {
          id: newId("cart").replace("cart_", "run_"),
          standing_order_id: so.id,
          run_id: so.id,
          at: new Date().toISOString(),
          outcome: "refused",
          reason_code: reasonCode,
          reason: `The basket costs ${rupees(
            so.items.reduce((sum, i) => {
              const p = findProduct(i.product_id);
              return sum + (p ? p.price_paise * i.qty : 0);
            }, 0),
          )}, more than the ${rupees(so.total_cap_paise)} total budget. Nothing was attempted.`,
          amount_paise: 0,
          order_id: null,
          cart_id: null,
          items: [],
        }
      : null;

  await putStandingOrder({
    ...so,
    status,
    runs: note ? [note, ...so.runs] : so.runs,
  });
  await appendEvent({
    runId: so.id,
    actor: "policy_engine",
    action: "standing_order.completed",
    reasonCode,
    payload: {
      standing_order_id: so.id,
      spent_paise: so.spent_paise,
      total_cap_paise: so.total_cap_paise,
      note: `Stopped on its own at ${rupees(so.spent_paise)} of ${rupees(so.total_cap_paise)} — what was left could not cover another basket.`,
    },
  });
}
