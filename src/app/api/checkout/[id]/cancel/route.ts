/** POST — cancel the checkout and revoke its cart mandate. */
import { NextResponse } from "next/server";
import { cancel } from "@/lib/checkout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    return NextResponse.json({ ok: true, cart: await cancel(id) });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "cancel_failed" },
      { status: 400 },
    );
  }
}
