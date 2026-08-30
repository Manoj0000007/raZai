/**
 * POST — turn a sentence into a proposed standing order.
 *
 * Note what this endpoint does NOT do: create anything. It returns a proposal,
 * the human looks at it, and a separate call to /api/agent/standing-order acts
 * on it. That separation is the consent step. A model that can go straight from
 * a sentence to a recurring charge has no moment where a person could say no.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { modelConfigured, planShopping, activeModel } from "@/lib/llm";
import { findProduct } from "@/lib/catalog";
import { rupees } from "@/lib/money";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({ message: z.string().min(2).max(800) });

export async function POST(request: Request) {
  const parsed = Body.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "invalid_body" }, { status: 400 });
  }

  const result = await planShopping(parsed.data.message);

  return NextResponse.json({
    ok: true,
    planner: result.planner,
    model_configured: modelConfigured(),
    model_error: result.modelError ?? null,
    model: activeModel(),
    warnings: result.warnings,
    plan: result.plan,
    // Resolved here so the browser never has to trust the model's idea of a
    // title or a price. These come from the server's catalog.
    resolved_items: result.plan.items.map((i) => {
      const p = findProduct(i.product_id)!;
      return {
        product_id: p.id,
        title: p.title,
        qty: i.qty,
        unit_price_paise: p.price_paise,
        line_total_paise: p.price_paise * i.qty,
        price_display: rupees(p.price_paise * i.qty),
      };
    }),
  });
}
