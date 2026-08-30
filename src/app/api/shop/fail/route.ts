/** POST — record a payment that did not succeed. A failure is a fact worth keeping. */
import { NextResponse } from "next/server";
import { z } from "zod";
import { markFailed } from "@/lib/shop";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  order_id: z.string().min(3),
  reason: z.string().max(200).optional(),
});

export async function POST(request: Request) {
  const parsed = Body.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "invalid_body" }, { status: 400 });
  }
  try {
    const order = await markFailed(
      parsed.data.order_id,
      parsed.data.reason ?? "Payment declined by the gateway.",
    );
    return NextResponse.json({ ok: true, order });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "fail_failed" },
      { status: 400 },
    );
  }
}
