/**
 * POST — create a standing order. GET — list them, with their runs.
 *
 * This POST is the only thing a human does. Everything after it happens on a
 * timer, server-side, with nobody watching.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { createStandingOrder } from "@/lib/agent";
import { ensureScheduler } from "@/lib/scheduler";
import { listStandingOrders, BACKEND } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  label: z.string().max(80).optional(),
  items: z
    .array(z.object({ product_id: z.string().min(1), qty: z.number().int().positive().max(20) }))
    .min(1)
    .max(10),
  per_run_cap_paise: z.number().int().positive().max(1_000_000),
  total_cap_paise: z.number().int().positive().max(10_000_000),
  interval_seconds: z.number().int().min(20).max(60 * 60 * 24 * 30),
  allow_upsell: z.boolean(),
  start_now: z.boolean(),
});

export async function GET() {
  ensureScheduler();
  return NextResponse.json({
    ok: true,
    backend: BACKEND,
    standing_orders: listStandingOrders(),
    now: new Date().toISOString(),
  });
}

export async function POST(request: Request) {
  const parsed = Body.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "invalid_body", detail: parsed.error.issues },
      { status: 400 },
    );
  }

  const b = parsed.data;
  if (b.per_run_cap_paise > b.total_cap_paise) {
    return NextResponse.json(
      { ok: false, error: "the per-run limit cannot be larger than the total budget" },
      { status: 400 },
    );
  }

  try {
    const so = await createStandingOrder({
      label: b.label,
      items: b.items,
      perRunCapPaise: b.per_run_cap_paise,
      totalCapPaise: b.total_cap_paise,
      intervalSeconds: b.interval_seconds,
      allowUpsell: b.allow_upsell,
      startNow: b.start_now,
    });
    // Only start the timer once something exists for it to run.
    ensureScheduler();
    return NextResponse.json({ ok: true, standing_order: so });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "could not create" },
      { status: 400 },
    );
  }
}
