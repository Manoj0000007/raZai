/**
 * GET — the audit trail, and its proof.
 *
 * `?verify=1` re-walks the chain and reports the first break: which sequence
 * number, and which of the three failure modes (row edited, row deleted, rows
 * reordered). The same computation `npm run verify-chain` runs, so the badge
 * in the UI and the command-line exit code cannot disagree.
 */
import { NextResponse } from "next/server";
import { BACKEND, readLedger, verifyLedger } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const runId = url.searchParams.get("run_id") ?? undefined;
  const rows = readLedger(runId);
  const verification = verifyLedger();

  return NextResponse.json({
    ok: true,
    backend: BACKEND,
    count: rows.length,
    verification,
    events: rows,
  });
}
