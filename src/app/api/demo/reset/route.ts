/** POST — DEMO ONLY. Wipe local state so the walkthrough can start clean. */
import { NextResponse } from "next/server";
import { resetAll } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  await resetAll();
  return NextResponse.json({ ok: true, note: "Local state cleared. The signing key is kept." });
}
