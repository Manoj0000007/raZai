/** POST — a human starts checkout. Prices the basket and creates the order. */
import { NextResponse } from "next/server";
import { z } from "zod";
import { startCheckout } from "@/lib/shop";
import { assertTestMode } from "@/lib/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  items: z
    .array(z.object({ product_id: z.string().min(1), qty: z.number().int().positive().max(20) }))
    .min(1)
    .max(20),
});

export async function POST(request: Request) {
  const parsed = Body.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "invalid_body" }, { status: 400 });
  }

  // Refuse to proceed on a live key. Cheap, and it makes the safety property
  // structural instead of a promise in a README.
  if (process.env.RAZORPAY_KEY_ID) {
    try {
      assertTestMode();
    } catch (err) {
      return NextResponse.json(
        { ok: false, error: err instanceof Error ? err.message : "live_key_refused" },
        { status: 500 },
      );
    }
  }

  try {
    const result = await startCheckout(parsed.data.items);
    return NextResponse.json({
      ok: true,
      mode: result.mode,
      key_id: result.keyId,
      note: result.note,
      rejected: result.rejected,
      order: {
        id: result.order.id,
        amount_paise: result.order.amount_paise,
        razorpay_order_id: result.order.razorpay_order_id,
        status: result.order.status,
      },
      cart: { id: result.cart.id, items: result.cart.items, total_paise: result.cart.total_paise },
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "checkout_failed" },
      { status: 400 },
    );
  }
}
