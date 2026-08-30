/** POST — the human signs an intent mandate. Every run starts here. */
import { NextResponse } from "next/server";
import { z } from "zod";
import { createIntent } from "@/lib/checkout";
import { BACKEND } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  cap_paise: z.number().int().positive().max(10_000_00),
  categories: z.array(z.string()).optional(),
});

export async function POST(request: Request) {
  const parsed = Body.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "invalid_body", detail: parsed.error.issues },
      { status: 400 },
    );
  }

  const { runId, mandate } = await createIntent({
    capPaise: parsed.data.cap_paise,
    categories: parsed.data.categories,
  });

  return NextResponse.json({
    ok: true,
    backend: BACKEND,
    run_id: runId,
    mandate: {
      id: mandate.id,
      kind: mandate.kind,
      cap_paise: mandate.cap_paise,
      expires_at: mandate.expires_at,
      // The signed document itself, so it can be verified against the JWKS.
      jws: mandate.jws,
    },
  });
}
