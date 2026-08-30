/** POST — let the merchant's upsell agent propose one pairing item. */
import { NextResponse } from "next/server";
import { upsell } from "@/lib/checkout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    return NextResponse.json({ ok: true, ...(await upsell(id)) });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "upsell_failed" },
      { status: 400 },
    );
  }
}
