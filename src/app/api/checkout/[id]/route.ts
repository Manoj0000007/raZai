/** GET — read one checkout session. */
import { NextResponse } from "next/server";
import { getCart, getMandate } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const cart = getCart(id);
  if (!cart) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  const mandate = cart.mandate_id ? getMandate(cart.mandate_id) : null;
  return NextResponse.json({ ok: true, cart, mandate });
}
