/**
 * POST/GET — run every standing order that is due, once.
 *
 * WHY THIS EXISTS
 * ---------------
 * src/lib/scheduler.ts holds a setInterval in the server process. That works on
 * a long-lived server and does not work on Vercel at all: a serverless function
 * exists for the length of one request, so an interval registered inside one is
 * killed the moment the response is sent. Deployed without this endpoint, the
 * agent would simply never run, and the whole demo would be a form.
 *
 * So the timer becomes something external that pokes this endpoint:
 *
 *   local dev      the in-process interval (still the primary path)
 *   deployed       Vercel Cron (vercel.json), plus the console polling while
 *                  someone is watching, which is when a demo needs it
 *
 * Being called twice at once is safe: runOnce() takes a per-standing-order
 * in-flight lock, so a cron tick and a browser tick arriving together cannot
 * double-buy. That lock is per-process, though — see the honest limits in
 * scheduler.ts. A real deployment needs a queue with a lease per job.
 */

import { NextResponse } from "next/server";
import { dueStandingOrders } from "@/lib/store";
import { runOnce } from "@/lib/agent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function tick() {
  const due = dueStandingOrders();
  const ran: { id: string; outcome: string; reason_code: string | null }[] = [];

  for (const so of due) {
    const run = await runOnce(so.id);
    if (run) {
      ran.push({ id: so.id, outcome: run.outcome, reason_code: run.reason_code });
    }
  }

  return NextResponse.json({ ok: true, due: due.length, ran });
}

export async function POST() {
  return tick();
}

/**
 * Vercel Cron calls GET. It sends an Authorization header derived from
 * CRON_SECRET when that variable is set; we check it when it is, and stay open
 * when it is not, because this endpoint cannot do anything a user could not do
 * by pressing "Run one now" in the console.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const auth = request.headers.get("authorization");
    if (auth !== `Bearer ${secret}`) {
      return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
    }
  }
  return tick();
}
