/** GET — one order, its cart, and the ledger rows for its run. */
import { NextResponse } from "next/server";
import { getCart, getOrder, readLedger } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const order = getOrder(id);
  if (!order) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });

  return NextResponse.json({
    ok: true,
    order,
    cart: getCart(order.cart_id) ?? null,
    events: readLedger(order.run_id),
  });
}
