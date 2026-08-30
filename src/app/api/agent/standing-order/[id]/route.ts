/**
 * POST — act on one standing order.
 *
 * Five actions, and only two of them are ones a human would normally use:
 * approve and decline. `run_now` exists so a demo does not have to wait out an
 * interval, and pause/resume/cancel are the controls anyone would expect over
 * something spending their money on a timer.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { approveHeldRun, declineHeldRun, runOnce, setStatus } from "@/lib/agent";
import { ensureScheduler } from "@/lib/scheduler";
import { getStandingOrder } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  action: z.enum(["approve", "decline", "pause", "resume", "cancel", "run_now"]),
});

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const parsed = Body.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "invalid_action" }, { status: 400 });
  }

  ensureScheduler();

  try {
    switch (parsed.data.action) {
      case "approve":
        await approveHeldRun(id);
        break;
      case "decline":
        await declineHeldRun(id);
        break;
      case "pause":
        await setStatus(id, "paused");
        break;
      case "resume":
        await setStatus(id, "active");
        break;
      case "cancel":
        await setStatus(id, "cancelled");
        break;
      case "run_now":
        await runOnce(id);
        break;
    }
    return NextResponse.json({ ok: true, standing_order: getStandingOrder(id) ?? null });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "action failed" },
      { status: 400 },
    );
  }
}
