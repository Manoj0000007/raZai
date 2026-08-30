/**
 * POST — confirm a payment.
 *
 * In test mode the browser relays Razorpay's signature and we recompute it
 * here. An unverified confirmation is refused: the browser is not a source of
 * truth about whether money moved.
 *
 * In simulated mode there is no signature to check, so the response says
 * `confirmed_via: "simulated"` and the ledger records it that way. The demo
 * never claims a verification it did not perform.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { markPaid, paymentSignatureValid } from "@/lib/shop";
import { getOrder } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  order_id: z.string().min(3),
  razorpay_order_id: z.string().optional(),
  razorpay_payment_id: z.string().optional(),
  razorpay_signature: z.string().optional(),
});

export async function POST(request: Request) {
  const parsed = Body.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "invalid_body" }, { status: 400 });
  }
  const body = parsed.data;

  const order = getOrder(body.order_id);
  if (!order) return NextResponse.json({ ok: false, error: "unknown_order" }, { status: 404 });

  if (order.gateway_mode === "simulated") {
    const paid = await markPaid({
      orderId: order.id,
      razorpayPaymentId: order.razorpay_payment_id ?? `pay_sim_${order.id.slice(4)}`,
      via: "simulated",
    });
    return NextResponse.json({ ok: true, confirmed_via: "simulated", order: paid });
  }

  if (!body.razorpay_order_id || !body.razorpay_payment_id || !body.razorpay_signature) {
    return NextResponse.json(
      { ok: false, error: "missing_signature_fields" },
      { status: 400 },
    );
  }

  const valid = paymentSignatureValid({
    razorpayOrderId: body.razorpay_order_id,
    razorpayPaymentId: body.razorpay_payment_id,
    signature: body.razorpay_signature,
  });

  if (!valid) {
    // Not written to the ledger, for the same reason a forged webhook is not:
    // an unauthenticated caller must not be able to append to this merchant's
    // record of its own money.
    console.warn("[shop/confirm] rejected: bad payment signature for", order.id);
    return NextResponse.json({ ok: false, error: "invalid_signature" }, { status: 401 });
  }

  const paid = await markPaid({
    orderId: order.id,
    razorpayPaymentId: body.razorpay_payment_id,
    via: "checkout_signature",
  });
  return NextResponse.json({ ok: true, confirmed_via: "checkout_signature", order: paid });
}
