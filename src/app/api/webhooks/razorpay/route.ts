/**
 * Razorpay webhook receiver.
 *
 * This endpoint is public on the internet. Anyone can POST to it. The only
 * thing separating a real Razorpay event from a forged one is the signature,
 * so the order of operations here is not stylistic — it is the security model:
 *
 *   1. read the RAW body as text            (never req.json() first)
 *   2. verify HMAC-SHA256 over those bytes
 *   3. only then parse and act
 *
 * Reason for step 1: the signature is computed over the exact bytes Razorpay
 * sent. Parsing to an object and re-serialising changes whitespace and key
 * order, and the digest no longer matches. This is the single most common way
 * webhook verification is broken in production.
 *
 * We compare with timingSafeEqual rather than `===` so the comparison takes the
 * same time regardless of how many leading characters happen to match.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { env } from "@/lib/config";
import { appendEvent, findOrderByRazorpayOrderId } from "@/lib/store";
import { markPaid } from "@/lib/shop";

// Force the Node runtime: node:crypto is not available on the Edge runtime.
export const runtime = "nodejs";
// Never cache a webhook.
export const dynamic = "force-dynamic";

function signaturesMatch(expectedHex: string, receivedHex: string): boolean {
  // timingSafeEqual throws on length mismatch, so guard first. Length is not
  // secret — both are always 64 hex characters for SHA-256.
  if (expectedHex.length !== receivedHex.length) return false;
  try {
    return timingSafeEqual(
      Buffer.from(expectedHex, "hex"),
      Buffer.from(receivedHex, "hex"),
    );
  } catch {
    return false;
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  const rawBody = await request.text();
  const received = request.headers.get("x-razorpay-signature");

  if (!received) {
    return NextResponse.json(
      { ok: false, error: "missing_signature" },
      { status: 401 },
    );
  }

  let expected: string;
  try {
    expected = createHmac("sha256", env.razorpayWebhookSecret())
      .update(rawBody, "utf8")
      .digest("hex");
  } catch (err) {
    // A missing webhook secret is a configuration failure, not an auth failure.
    // Returning 500 here (not 401) keeps the two causes distinguishable in logs.
    console.error("[webhook] configuration error:", err);
    return NextResponse.json(
      { ok: false, error: "server_misconfigured" },
      { status: 500 },
    );
  }

  if (!signaturesMatch(expected, received)) {
    // Deliberately NOT written to the ledger. The ledger is the record of this
    // merchant's money actions; an unauthenticated stranger must not be able to
    // append to it at will. Rejections go to application logs instead.
    console.warn("[webhook] rejected: signature mismatch");
    return NextResponse.json(
      { ok: false, error: "invalid_signature" },
      { status: 401 },
    );
  }

  let event: { event?: string; payload?: unknown };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json(
      { ok: false, error: "invalid_json" },
      { status: 400 },
    );
  }

  // Attribute the event to a run if we can. Razorpay names its own order id;
  // we look up ours. An event we cannot attribute is still recorded — an
  // unattributable receipt beats no receipt — but it is marked as such rather
  // than quietly filed under a run it does not belong to.
  const rzpOrderId = extractRazorpayOrderId(event);
  const matched = rzpOrderId ? findOrderByRazorpayOrderId(rzpOrderId) : undefined;

  try {
    await appendEvent({
      runId: matched?.run_id ?? "unattributed",
      actor: "razorpay",
      action: `webhook.${event.event ?? "unknown"}`,
      payload: event,
    });

    // A capture confirmed by a signed webhook is the strongest evidence we get
    // that money moved: it comes from Razorpay's servers, not from a browser.
    if (matched && event.event === "payment.captured") {
      await markPaid({
        orderId: matched.id,
        razorpayPaymentId: extractPaymentId(event) ?? "unknown",
        via: "webhook",
      });
    }
  } catch (err) {
    // Return 500 so Razorpay retries. Returning 200 on a failed write would
    // mean silently losing an event we are meant to be the record of.
    console.error("[webhook] ledger append failed:", err);
    return NextResponse.json(
      { ok: false, error: "ledger_unavailable" },
      { status: 500 },
    );
  }

  return NextResponse.json({ ok: true }, { status: 200 });
}

/**
 * Razorpay nests the entity a few levels down and the shape differs by event.
 * Read it defensively: a webhook whose shape surprises us must not throw.
 */
function extractRazorpayOrderId(event: unknown): string | null {
  const entity = (event as { payload?: { payment?: { entity?: { order_id?: string } } } })
    ?.payload?.payment?.entity;
  return typeof entity?.order_id === "string" ? entity.order_id : null;
}

function extractPaymentId(event: unknown): string | null {
  const entity = (event as { payload?: { payment?: { entity?: { id?: string } } } })
    ?.payload?.payment?.entity;
  return typeof entity?.id === "string" ? entity.id : null;
}

/** A GET here is almost always someone checking the URL in a browser. */
export async function GET(): Promise<NextResponse> {
  return NextResponse.json(
    { ok: true, note: "RaZAI Razorpay webhook endpoint. POST only." },
    { status: 200 },
  );
}
