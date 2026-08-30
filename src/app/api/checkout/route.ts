/** POST — create a checkout session (ACP-shaped `checkout_create`). */
import { NextResponse } from "next/server";
import { z } from "zod";
import { createCheckout } from "@/lib/checkout";
import { BACKEND } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  intent_mandate_id: z.string().min(3),
  items: z
    .array(z.object({ product_id: z.string().min(1), qty: z.number().int().positive().max(20) }))
    .min(1),
});

export async function POST(request: Request) {
  const parsed = Body.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "invalid_body", detail: parsed.error.issues },
      { status: 400 },
    );
  }

  try {
    const { cart, error } = await createCheckout({
      intentMandateId: parsed.data.intent_mandate_id,
      items: parsed.data.items,
    });
    return NextResponse.json({ ok: true, backend: BACKEND, cart, warning: error });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "checkout_failed" },
      { status: 400 },
    );
  }
}
