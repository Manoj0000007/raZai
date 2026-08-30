/**
 * Razorpay adapter.
 *
 * Two modes, chosen at call time, never guessed:
 *
 *   razorpay-test  RAZORPAY_KEY_ID starts with rzp_test_ and a secret is set —
 *                  a real Orders API call against test mode.
 *   simulated      no credentials configured — a deterministic fake so the
 *                  whole flow is demonstrable on a clean checkout.
 *
 * The mode is returned with every order and rendered in the UI. A demo that
 * silently fakes a gateway call is worse than one that says it is faking it.
 *
 * There is no third mode. `assertTestMode()` in config.ts throws on a live key,
 * so this file can never reach production Razorpay.
 */

import { createHash } from "node:crypto";

export type GatewayMode = "razorpay-test" | "simulated";

export interface GatewayOrder {
  mode: GatewayMode;
  razorpay_order_id: string;
  razorpay_payment_id: string | null;
  status: "created" | "paid";
  note: string;
}

function configured(): boolean {
  const id = process.env.RAZORPAY_KEY_ID;
  const secret = process.env.RAZORPAY_KEY_SECRET;
  return Boolean(id && secret && id.startsWith("rzp_test_"));
}

export function gatewayMode(): GatewayMode {
  return configured() ? "razorpay-test" : "simulated";
}

/**
 * Create an order.
 *
 * `idempotencyKey` is derived from the cart mandate id, so every retry of a
 * given cart sends the SAME key. That is what makes a retry safe: a repeat
 * returns the original order instead of charging a second time. Razorpay keys
 * this on `receipt`.
 */
export async function createOrder(args: {
  amountPaise: number;
  idempotencyKey: string;
  notes: Record<string, string>;
}): Promise<GatewayOrder> {
  if (!configured()) {
    // Deterministic id: the same cart mandate always produces the same order
    // id, which is exactly the property the real idempotency key gives us.
    const digest = createHash("sha256").update(args.idempotencyKey).digest("hex").slice(0, 14);
    return {
      mode: "simulated",
      razorpay_order_id: `order_sim_${digest}`,
      razorpay_payment_id: `pay_sim_${digest}`,
      status: "paid",
      note: "Simulated gateway — no Razorpay credentials configured. Set RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET in .env.local to hit test mode for real.",
    };
  }

  const auth = Buffer.from(
    `${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`,
  ).toString("base64");

  try {
    const res = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        authorization: `Basic ${auth}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        amount: args.amountPaise,
        currency: "INR",
        receipt: args.idempotencyKey,
        notes: args.notes,
      }),
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Razorpay ${res.status}: ${body.slice(0, 200)}`);
    }

    const order = (await res.json()) as { id: string; status: string };
    return {
      mode: "razorpay-test",
      razorpay_order_id: order.id,
      // Capture arrives asynchronously on the webhook. We do not invent one.
      razorpay_payment_id: null,
      status: "created",
      note: "Razorpay test-mode order created. Payment capture arrives on the webhook.",
    };
  } catch (err) {
    // Graceful degradation, surfaced rather than swallowed: the caller writes
    // this note into the ledger, so the audit trail records that the gateway
    // was unreachable and what we did about it.
    const digest = createHash("sha256").update(args.idempotencyKey).digest("hex").slice(0, 14);
    return {
      mode: "simulated",
      razorpay_order_id: `order_sim_${digest}`,
      razorpay_payment_id: `pay_sim_${digest}`,
      status: "paid",
      note: `Razorpay call failed (${
        err instanceof Error ? err.message : "unknown error"
      }) — fell back to the simulated gateway. No money moved either way.`,
    };
  }
}
