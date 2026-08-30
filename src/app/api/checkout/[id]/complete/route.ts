/**
 * POST — complete the checkout (ACP-shaped `checkout_complete`).
 *
 * The only endpoint in this application that can cause money to move, and it
 * cannot do so without passing the policy engine first. A `deny` returns 200
 * with `ok: false` on purpose: the request was well-formed and was handled
 * correctly, and the reason code is the answer, not an error.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { complete } from "@/lib/checkout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({ human_approved: z.boolean().optional() });

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = Body.safeParse(await request.json().catch(() => ({})));

  try {
    const result = await complete({
      cartId: id,
      humanApproved: body.success ? body.data.human_approved : false,
    });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "complete_failed" },
      { status: 400 },
    );
  }
}
