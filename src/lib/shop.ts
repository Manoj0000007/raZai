/**
 * Human checkout.
 *
 * The shopper's path to a payment, deliberately kept separate from the agent's
 * path in src/lib/checkout.ts. They share the catalog, the gateway, the order
 * table and the ledger — but a human buying for themselves needs no mandate and
 * passes no policy engine, because there is no delegation to bound. Merging the
 * two would mean either humans inheriting an agent's cap or agents inheriting a
 * human's freedom, and both are wrong.
 *
 * What they DO share: the server prices the basket, the same idempotency rule,
 * and every step is written to the same ledger. One shop, one record.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { findProduct } from "./catalog";
import { createOrder, gatewayMode, type GatewayMode } from "./gateway";
import { newId } from "./mandate";
import {
  appendEvent,
  findOrderByIdempotencyKey,
  getCart,
  getOrder,
  putCart,
  putOrder,
  type CartItem,
  type CartRecord,
  type OrderRecord,
} from "./store";

export interface ItemRequest {
  product_id: string;
  qty: number;
}

/**
 * Price a basket from the SERVER's catalog.
 *
 * The browser sends product ids and quantities and nothing else. It never
 * sends a price, because a price a browser can send is a price a browser can
 * change. This is the same function the agent path uses, for the same reason.
 */
export function priceBasket(requested: ItemRequest[]): {
  items: CartItem[];
  totalPaise: number;
  rejected: string[];
} {
  const items: CartItem[] = [];
  const rejected: string[] = [];

  for (const req of requested) {
    const product = findProduct(req.product_id);
    if (!product || !product.in_stock) {
      rejected.push(req.product_id);
      continue;
    }
    const qty = Math.min(20, Math.max(1, Math.floor(req.qty || 1)));
    items.push({
      product_id: product.id,
      title: product.title,
      qty,
      unit_price_paise: product.price_paise,
      line_total_paise: product.price_paise * qty,
    });
  }

  return {
    items,
    totalPaise: items.reduce((sum, i) => sum + i.line_total_paise, 0),
    rejected,
  };
}

export interface ShopCheckoutResult {
  order: OrderRecord;
  cart: CartRecord;
  mode: GatewayMode;
  /** Publishable key. Safe in the browser; the secret never leaves the server. */
  keyId: string | null;
  note: string;
  rejected: string[];
}

export async function startCheckout(items: ItemRequest[]): Promise<ShopCheckoutResult> {
  const { items: priced, totalPaise, rejected } = priceBasket(items);
  if (priced.length === 0) throw new Error("nothing in the cart is buyable");

  const runId = `run_shop_${newId("cart").slice(5)}`;
  const now = new Date().toISOString();

  const cart: CartRecord = {
    id: newId("cart"),
    run_id: runId,
    status: "open",
    items: priced,
    total_paise: totalPaise,
    // A human cart is not signed. It is not delegated to anyone, so there is
    // nothing to bound and nothing to freeze against later drift.
    signed_total_paise: null,
    mandate_id: null,
    created_at: now,
    updated_at: now,
  };
  await putCart(cart);

  await appendEvent({
    runId,
    actor: "human",
    action: "cart.created",
    payload: {
      cart_id: cart.id,
      items: priced.map((i) => ({ product_id: i.product_id, qty: i.qty })),
      total_paise: totalPaise,
      rejected_skus: rejected,
    },
  });

  // One cart, one charge. A double-click on Checkout reuses this key and gets
  // the same gateway order back rather than opening a second payment.
  const idempotencyKey = `idem_${cart.id}`;
  const existing = findOrderByIdempotencyKey(idempotencyKey);
  if (existing) {
    return {
      order: existing,
      cart,
      mode: existing.gateway_mode,
      keyId: process.env.RAZORPAY_KEY_ID ?? null,
      note: "Reused the existing order for this cart.",
      rejected,
    };
  }

  const gateway = await createOrder({
    amountPaise: totalPaise,
    idempotencyKey,
    notes: { run_id: runId, cart_id: cart.id, buyer: "human" },
  });

  const order: OrderRecord = {
    id: newId("ord"),
    run_id: runId,
    cart_id: cart.id,
    // Created, not paid. Only a verified signature or a verified webhook may
    // move it to paid — never the browser saying the payment went through.
    status: "created",
    amount_paise: totalPaise,
    razorpay_order_id: gateway.razorpay_order_id,
    razorpay_payment_id: null,
    idempotency_key: idempotencyKey,
    gateway_mode: gateway.mode,
    failure_reason: null,
    created_at: new Date().toISOString(),
  };
  await putOrder(order);

  await appendEvent({
    runId,
    actor: "razorpay",
    action: "order.created",
    payload: {
      order_id: order.id,
      amount_paise: totalPaise,
      razorpay_order_id: order.razorpay_order_id,
      gateway_mode: gateway.mode,
      note: gateway.note,
    },
  });

  return {
    order,
    cart,
    mode: gateway.mode,
    keyId: gatewayMode() === "razorpay-test" ? (process.env.RAZORPAY_KEY_ID ?? null) : null,
    note: gateway.note,
    rejected,
  };
}

/**
 * Verify a payment handed back by Razorpay Checkout.
 *
 * Razorpay signs `order_id|payment_id` with the API key secret. The browser
 * relays that signature; we recompute it server-side. Skipping this check is
 * how a demo gets marked paid by anyone who can open dev tools and call the
 * success handler themselves.
 */
export function paymentSignatureValid(args: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  signature: string;
}): boolean {
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!secret) return false;

  const expected = createHmac("sha256", secret)
    .update(`${args.razorpayOrderId}|${args.razorpayPaymentId}`, "utf8")
    .digest("hex");

  if (expected.length !== args.signature.length) return false;
  try {
    return timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(args.signature, "hex"));
  } catch {
    return false;
  }
}

export async function markPaid(args: {
  orderId: string;
  razorpayPaymentId: string;
  via: "checkout_signature" | "webhook" | "simulated";
}): Promise<OrderRecord> {
  const order = getOrder(args.orderId);
  if (!order) throw new Error("unknown order");

  // Idempotent by construction: a webhook arriving after the browser already
  // confirmed must not append a second capture or change the payment id.
  if (order.status === "paid") {
    await appendEvent({
      runId: order.run_id,
      actor: "system",
      action: "payment.duplicate_confirmation",
      reasonCode: "ALREADY_PAID",
      payload: { order_id: order.id, via: args.via },
    });
    return order;
  }

  const paid: OrderRecord = {
    ...order,
    status: "paid",
    razorpay_payment_id: args.razorpayPaymentId,
  };
  await putOrder(paid);

  const cart = getCart(order.cart_id);
  if (cart) await putCart({ ...cart, status: "paid", updated_at: new Date().toISOString() });

  await appendEvent({
    runId: order.run_id,
    actor: "razorpay",
    action: "payment.captured",
    payload: {
      order_id: paid.id,
      amount_paise: paid.amount_paise,
      razorpay_payment_id: args.razorpayPaymentId,
      confirmed_via: args.via,
    },
  });

  return paid;
}

export async function markFailed(orderId: string, reason: string): Promise<OrderRecord> {
  const order = getOrder(orderId);
  if (!order) throw new Error("unknown order");

  const failed: OrderRecord = { ...order, status: "failed", failure_reason: reason };
  await putOrder(failed);

  // A failure is a money action too. It goes in the ledger with a reason code,
  // because "nothing happened" and "we tried and it did not work" are different
  // facts and only one of them needs following up.
  await appendEvent({
    runId: order.run_id,
    actor: "razorpay",
    action: "payment.failed",
    reasonCode: "GATEWAY_DECLINED",
    payload: { order_id: order.id, amount_paise: order.amount_paise, reason },
  });

  return failed;
}
