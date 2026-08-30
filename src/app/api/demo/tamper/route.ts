/**
 * POST — DEMO ONLY. Edit one historical ledger row in place.
 *
 * Postgres refuses this outright: `ledger_events` carries before-update and
 * before-delete triggers that raise, and the service role bypasses row-level
 * security but not triggers. This route only works against the local file
 * backend, which is the point — it exists so the failure can be SHOWN. Verify
 * the chain afterwards and the verifier names the exact row that broke and how.
 */
import { NextResponse } from "next/server";
import { tamperWithLedger, verifyLedger } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  const result = await tamperWithLedger();
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: "need at least two ledger rows to tamper with one" },
      { status: 400 },
    );
  }
  return NextResponse.json({
    ok: true,
    tampered_seq: result.seq,
    verification: verifyLedger(),
    note: `Row ${result.seq} was edited in place. Every row after it now fails verification, because each one is sealed with the fingerprint of the row before it.`,
  });
}
