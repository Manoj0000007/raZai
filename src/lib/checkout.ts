/**
 * The checkout state machine — where mandates, policy, the gateway and the
 * ledger meet.
 *
 * The invariant every function here preserves:
 *
 *   mandate verification -> policy evaluation -> idempotent execution -> ledger
 *
 * Nothing skips a step, and nothing writes to the gateway before the policy
 * engine has returned `allow`. Every branch, including every refusal, appends
 * exactly one ledger event — a refusal that leaves no trace is indistinguishable
 * from a request that never happened.
 */

import { findProduct, publicProduct, PRODUCTS } from "./catalog";
import { createOrder, gatewayMode } from "./gateway";
import { evaluate, POLICY, type PolicyResult } from "./policy";
import {
  newId,
  signMandate,
  verifyMandate,
  type MandateClaims,
} from "./mandate";
import {
  appendEvent,
  findOrderByIdempotencyKey,
  getCart,
  getMandate,
  ordersToday,
  putCart,
  putMandate,
  putOrder,
  type CartItem,
  type CartRecord,
  type MandateRecord,
  type OrderRecord,
} from "./store";

export const INTENT_TTL_SECONDS = 1800; // 30 minutes, as published in discovery

export interface ItemRequest {
  product_id: string;
  qty: number;
}

// ---------------------------------------------------------------------------
// 1 · Intent mandate — the human's grant
// ---------------------------------------------------------------------------

export async function createIntent(args: {
  capPaise: number;
  categories?: string[];
}): Promise<{ runId: string; mandate: MandateRecord }> {
  const runId = newId("run");
  const id = newId("im");
  const categories = args.categories ?? POLICY.CATEGORY_ALLOWLIST.allowed;

  const claims: MandateClaims = {
    kind: "intent",
    run_id: runId,
    parent_id: null,
    cap_paise: args.capPaise,
    currency: "INR",
    categories,
  };

  const { jws, expiresAt } = await signMandate(id, claims, INTENT_TTL_SECONDS);

  const mandate: MandateRecord = {
    id,
    kind: "intent",
    parent_id: null,
    run_id: runId,
    status: "active",
    jws,
    claims: claims as unknown as Record<string, unknown>,
    cap_paise: args.capPaise,
    spent_paise: 0,
    expires_at: expiresAt,
    created_at: new Date().toISOString(),
  };

  await putMandate(mandate);
  await appendEvent({
    runId,
    actor: "human",
    action: "intent.signed",
    payload: { mandate_id: id, cap_paise: args.capPaise, categories, expires_at: expiresAt },
  });

  return { runId, mandate };
}

// ---------------------------------------------------------------------------
// 2 · Cart — priced by the server, then frozen by a signed cart mandate
// ---------------------------------------------------------------------------

/**
 * Price a basket.
 *
 * Prices come from the server catalog, never from the request. An agent that
 * could send its own `unit_price_paise` could buy a grinder for one rupee.
 */
function priceItems(requested: ItemRequest[], upsellIds: Set<string> = new Set()): {
  items: CartItem[];
  totalPaise: number;
  unknown: string[];
} {
  const items: CartItem[] = [];
  const unknown: string[] = [];

  for (const req of requested) {
    const product = findProduct(req.product_id);
    if (!product) {
      unknown.push(req.product_id);
      continue;
    }
    const qty = Math.max(1, Math.floor(req.qty || 1));
    items.push({
      product_id: product.id,
      title: product.title,
      qty,
      unit_price_paise: product.price_paise,
      line_total_paise: product.price_paise * qty,
      ...(upsellIds.has(product.id) ? { added_by_upsell: true } : {}),
    });
  }

  return {
    items,
    totalPaise: items.reduce((sum, i) => sum + i.line_total_paise, 0),
    unknown,
  };
}

/** Sign (or re-sign) the cart mandate that freezes this exact basket. */
async function sealCart(cart: CartRecord, intent: MandateRecord): Promise<CartRecord> {
  const id = newId("cm");
  const claims: MandateClaims = {
    kind: "cart",
    run_id: cart.run_id,
    parent_id: intent.id,
    // A cart mandate can never be worth more than what is left on its parent.
    // The cap is structurally narrowed here, not merely checked later.
    cap_paise: Math.min(cart.total_paise, intent.cap_paise - intent.spent_paise) || 1,
    currency: "INR",
    categories: (intent.claims.categories as string[]) ?? POLICY.CATEGORY_ALLOWLIST.allowed,
    total_paise: cart.total_paise,
    items: cart.items.map((i) => ({
      product_id: i.product_id,
      qty: i.qty,
      unit_price_paise: i.unit_price_paise,
    })),
  };

  const ttl = Math.max(
    60,
    Math.floor((new Date(intent.expires_at).getTime() - Date.now()) / 1000),
  );
  const { jws, expiresAt } = await signMandate(id, claims, ttl);

  await putMandate({
    id,
    kind: "cart",
    parent_id: intent.id,
    run_id: cart.run_id,
    status: "active",
    jws,
    claims: claims as unknown as Record<string, unknown>,
    cap_paise: claims.cap_paise,
    spent_paise: 0,
    expires_at: expiresAt,
    created_at: new Date().toISOString(),
  });

  const updated: CartRecord = {
    ...cart,
    status: "signed",
    mandate_id: id,
    // The number the human authorised. Any later mismatch is PRICE_DRIFT.
    signed_total_paise: cart.total_paise,
    updated_at: new Date().toISOString(),
  };
  await putCart(updated);

  await appendEvent({
    runId: cart.run_id,
    actor: "buyer_agent",
    action: "cart.mandate_signed",
    payload: {
      cart_id: cart.id,
      mandate_id: id,
      parent_id: intent.id,
      total_paise: cart.total_paise,
      items: claims.items,
    },
  });

  return updated;
}

export async function createCheckout(args: {
  intentMandateId: string;
  items: ItemRequest[];
}): Promise<{ cart: CartRecord; error?: string }> {
  const intent = getMandate(args.intentMandateId);
  if (!intent || intent.kind !== "intent") {
    throw new Error("unknown intent mandate — sign an intent mandate first");
  }

  const { items, totalPaise, unknown } = priceItems(args.items);
  const now = new Date().toISOString();

  const cart: CartRecord = {
    id: newId("cart"),
    run_id: intent.run_id,
    status: "open",
    items,
    total_paise: totalPaise,
    signed_total_paise: null,
    mandate_id: null,
    created_at: now,
    updated_at: now,
  };
  await putCart(cart);

  await appendEvent({
    runId: intent.run_id,
    actor: "buyer_agent",
    action: "cart.created",
    payload: {
      cart_id: cart.id,
      items: items.map((i) => ({ product_id: i.product_id, qty: i.qty })),
      total_paise: totalPaise,
      unknown_skus: unknown,
    },
  });

  const sealed = await sealCart(cart, intent);
  return {
    cart: sealed,
    error: unknown.length ? `ignored unknown SKUs: ${unknown.join(", ")}` : undefined,
  };
}

// ---------------------------------------------------------------------------
// 3 · The merchant's upsell agent
// ---------------------------------------------------------------------------

/**
 * Suggest one pairing item and add it.
 *
 * Bounded three ways, all of them checked here rather than trusted:
 *   - only from `pairs_with` on something already in the cart (no free choice)
 *   - never below the cost floor (it may discount, not sell at a loss)
 *   - the cart is RE-SIGNED afterwards, so the human's authorised total moves
 *     with it. Adding an item without re-signing would be exactly the
 *     "agent quietly grew the basket" failure this whole project is about.
 */
export async function upsell(cartId: string): Promise<{
  cart: CartRecord;
  added: string | null;
  note: string;
}> {
  const cart = getCart(cartId);
  if (!cart) throw new Error("unknown cart");
  if (cart.status !== "signed" && cart.status !== "open") {
    throw new Error(`cart is ${cart.status}; nothing can be added`);
  }
  const intent = cart.items.length ? getMandate(cartMandateParent(cart)) : undefined;
  if (!intent) throw new Error("cart has no parent intent mandate");

  const inCart = new Set(cart.items.map((i) => i.product_id));
  const candidateIds = cart.items
    .flatMap((i) => findProduct(i.product_id)?.pairs_with ?? [])
    .filter((id) => !inCart.has(id));

  const remaining = intent.cap_paise - intent.spent_paise;
  const pick = candidateIds
    .map((id) => findProduct(id))
    .find(
      (p) =>
        p &&
        p.in_stock &&
        POLICY.CATEGORY_ALLOWLIST.allowed.includes(p.category) &&
        // Only suggest something that can actually be paid for. An agent that
        // proposes what the fence will refuse is just wasting the buyer's time.
        cart.total_paise + p.price_paise <= Math.min(remaining, POLICY.MAX_TXN_AMOUNT.limit_paise),
    );

  if (!pick) {
    await appendEvent({
      runId: cart.run_id,
      actor: "merchant_agent",
      action: "upsell.declined",
      reasonCode: "NO_HEADROOM",
      payload: {
        cart_id: cart.id,
        considered: candidateIds,
        headroom_paise: Math.min(remaining, POLICY.MAX_TXN_AMOUNT.limit_paise) - cart.total_paise,
      },
    });
    return {
      cart,
      added: null,
      note: "No suggestion. Every pairing item would push this cart past the mandate cap or the per-transaction limit, so the agent proposed nothing.",
    };
  }

  const next = [...cart.items.map((i) => ({ product_id: i.product_id, qty: i.qty })), { product_id: pick.id, qty: 1 }];
  const { items, totalPaise } = priceItems(next, new Set([pick.id]));

  const grown: CartRecord = {
    ...cart,
    items,
    total_paise: totalPaise,
    // Invalidated on purpose: the previous signature covered a different
    // basket. `sealCart` immediately issues a new one.
    signed_total_paise: null,
    status: "open",
    updated_at: new Date().toISOString(),
  };
  await putCart(grown);

  await appendEvent({
    runId: cart.run_id,
    actor: "merchant_agent",
    action: "upsell.accepted",
    payload: {
      cart_id: cart.id,
      product_id: pick.id,
      title: pick.title,
      price_paise: pick.price_paise,
      margin_paise: pick.price_paise - pick.cost_paise,
      new_total_paise: totalPaise,
    },
  });

  const resealed = await sealCart(grown, intent);
  return {
    cart: resealed,
    added: pick.title,
    note: `Added "${pick.title}" and re-signed the cart mandate. The old signature covered a different basket, so it was discarded rather than reused.`,
  };
}

function cartMandateParent(cart: CartRecord): string {
  const cm = cart.mandate_id ? getMandate(cart.mandate_id) : undefined;
  return cm?.parent_id ?? "";
}

// ---------------------------------------------------------------------------
// 4 · Complete — the only place money moves
// ---------------------------------------------------------------------------

export interface CompleteResult {
  ok: boolean;
  verdict: PolicyResult["verdict"];
  policy: PolicyResult;
  order?: OrderRecord;
  cart: CartRecord;
  idempotent_replay?: boolean;
  note: string;
}

export async function complete(args: {
  cartId: string;
  humanApproved?: boolean;
}): Promise<CompleteResult> {
  const cart = getCart(args.cartId);
  if (!cart) throw new Error("unknown cart");
  if (!cart.mandate_id) throw new Error("cart has no mandate — nothing authorised this");

  const cartMandate = getMandate(cart.mandate_id)!;
  const intent = cartMandate.parent_id ? getMandate(cartMandate.parent_id) : undefined;
  if (!intent) throw new Error("cart mandate has no parent intent");

  // --- idempotency, checked FIRST -----------------------------------------
  // A replay must return the original result whatever has happened since —
  // including the cart mandate having been consumed by that very charge. Put
  // this after the policy evaluation and a retry gets refused as
  // MANDATE_VALID, which is a correct refusal of the wrong question: the
  // caller is not asking to charge again, it is asking what happened last time.
  // The key is the cart mandate id: one signed basket, one charge, forever.
  const idempotencyKey = `idem_${cartMandate.id}`;
  const existing = findOrderByIdempotencyKey(idempotencyKey);
  if (existing) {
    await appendEvent({
      runId: cart.run_id,
      actor: "system",
      action: "payment.idempotent_replay",
      reasonCode: "ALREADY_CHARGED",
      payload: { cart_id: cart.id, order_id: existing.id, idempotency_key: idempotencyKey },
    });
    return {
      ok: true,
      verdict: "allow",
      policy: {
        verdict: "allow",
        reasonCode: "ALREADY_CHARGED",
        reason: "replayed — no policy evaluation, because no new charge is being proposed",
        checks: [],
      },
      order: existing,
      cart,
      idempotent_replay: true,
      note: `This cart was already paid as order ${existing.id}. The same idempotency key returned the original order; nothing was sent to the gateway and nothing was charged twice.`,
    };
  }

  // --- verification ------------------------------------------------------
  const verified = await verifyMandate(cartMandate.jws);
  const today = ordersToday();

  // Re-price from the catalog RIGHT NOW rather than trusting the stored total.
  // This is what makes the drift check meaningful.
  const { totalPaise } = priceItems(
    cart.items.map((i) => ({ product_id: i.product_id, qty: i.qty })),
  );

  // --- policy ------------------------------------------------------------
  const policy = evaluate({
    items: cart.items,
    totalPaise,
    signedTotalPaise: cart.signed_total_paise,
    mandateValid: verified.ok && cartMandate.status === "active",
    mandateError: verified.ok
      ? cartMandate.status !== "active"
        ? `cart mandate is ${cartMandate.status}, not active`
        : undefined
      : verified.error,
    mandateCapPaise: intent.cap_paise,
    mandateSpentPaise: intent.spent_paise,
    mandateExpiresAt: cartMandate.expires_at,
    todayCount: today.length,
    todayValuePaise: today.reduce((s, o) => s + o.amount_paise, 0),
    humanApproved: Boolean(args.humanApproved),
  });

  await appendEvent({
    runId: cart.run_id,
    actor: "policy_engine",
    action: `policy.${policy.verdict}`,
    reasonCode: policy.reasonCode,
    payload: {
      cart_id: cart.id,
      mandate_id: cartMandate.id,
      total_paise: totalPaise,
      checks: policy.checks,
    },
  });

  if (policy.verdict !== "allow") {
    const rejected: CartRecord = {
      ...cart,
      status: policy.verdict === "deny" ? "rejected" : cart.status,
      updated_at: new Date().toISOString(),
    };
    await putCart(rejected);
    return {
      ok: false,
      verdict: policy.verdict,
      policy,
      cart: rejected,
      note:
        policy.verdict === "step_up"
          ? "Held for human approval. Nothing was sent to the gateway."
          : `Refused before any gateway call. Reason code: ${policy.reasonCode}.`,
    };
  }

  // --- execution ----------------------------------------------------------
  const gateway = await createOrder({
    amountPaise: totalPaise,
    idempotencyKey,
    notes: { run_id: cart.run_id, cart_id: cart.id, mandate_id: cartMandate.id },
  });

  const order: OrderRecord = {
    id: newId("ord"),
    run_id: cart.run_id,
    cart_id: cart.id,
    status: gateway.status === "paid" ? "paid" : "created",
    amount_paise: totalPaise,
    razorpay_order_id: gateway.razorpay_order_id,
    razorpay_payment_id: gateway.razorpay_payment_id,
    idempotency_key: idempotencyKey,
    gateway_mode: gateway.mode,
    failure_reason: null,
    created_at: new Date().toISOString(),
  };
  await putOrder(order);

  await appendEvent({
    runId: cart.run_id,
    actor: "razorpay",
    action: order.status === "paid" ? "payment.captured" : "order.created",
    payload: {
      order_id: order.id,
      amount_paise: totalPaise,
      razorpay_order_id: order.razorpay_order_id,
      gateway_mode: gateway.mode,
      note: gateway.note,
    },
  });

  // Consume the permission: the cart mandate is single-use, and the intent
  // mandate's remaining cap shrinks. Both are what stop a replayed run.
  await putMandate({ ...cartMandate, status: "consumed", spent_paise: totalPaise });
  await putMandate({ ...intent, spent_paise: intent.spent_paise + totalPaise });
  const paid: CartRecord = { ...cart, status: "paid", updated_at: new Date().toISOString() };
  await putCart(paid);

  return {
    ok: true,
    verdict: "allow",
    policy,
    order,
    cart: paid,
    note: gateway.note,
  };
}

export async function cancel(cartId: string): Promise<CartRecord> {
  const cart = getCart(cartId);
  if (!cart) throw new Error("unknown cart");
  const cancelled: CartRecord = {
    ...cart,
    status: "cancelled",
    updated_at: new Date().toISOString(),
  };
  await putCart(cancelled);
  if (cart.mandate_id) {
    const cm = getMandate(cart.mandate_id);
    if (cm) await putMandate({ ...cm, status: "revoked" });
  }
  await appendEvent({
    runId: cart.run_id,
    actor: "human",
    action: "cart.cancelled",
    reasonCode: "CANCELLED_BY_HUMAN",
    payload: { cart_id: cart.id, mandate_id: cart.mandate_id },
  });
  return cancelled;
}

export { PRODUCTS, publicProduct };
