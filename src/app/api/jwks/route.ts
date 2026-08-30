/**
 * Public keys for mandate verification.
 *
 * Served at /.well-known/jwks.json via the rewrite in next.config.ts. Anyone
 * holding a mandate JWS can verify it here without any access to our database
 * — which is what makes "every money action is authorised" checkable by a
 * third party rather than a claim we make about ourselves.
 */
import { NextResponse } from "next/server";
import { publicJwks } from "@/lib/mandate";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json(await publicJwks(), {
    headers: { "cache-control": "public, max-age=300" },
  });
}
