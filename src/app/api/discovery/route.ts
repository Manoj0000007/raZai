/**
 * The agent-readable discovery document.
 *
 * Served at /.well-known/agentic-commerce.json via a rewrite in next.config.ts.
 * (Next.js ignores app-router directories whose names begin with a dot, so a
 * folder literally named `.well-known` would never register as a route. The
 * rewrite is the supported way to do this.)
 *
 * This is the front door for an AI buyer: one fetch tells it what this merchant
 * sells, how to buy, in what currency, and — deliberately — what limits it is
 * operating under. Publishing the limits up front means a well-behaved agent
 * never has to discover them by being refused.
 *
 * Shape is ACP-inspired (the four checkout verbs OpenAI and Stripe standardised).
 * It is NOT a certified ACP implementation and the document says so, because
 * claiming compliance we have not tested would be the easiest thing in this
 * whole project for a reviewer to catch.
 */

import { NextResponse } from "next/server";
import { env, merchant } from "@/lib/config";

export const runtime = "nodejs";

export async function GET(): Promise<NextResponse> {
  const base = env.publicBaseUrl();

  return NextResponse.json(
    {
      spec: {
        name: "agentic-commerce-discovery",
        version: "0.1",
        inspired_by: ["ACP", "AP2"],
        conformance: "none-claimed",
      },
      merchant: {
        id: merchant.id,
        name: merchant.name,
        description: merchant.description,
        country: merchant.country,
        currency: merchant.currency,
        contact: merchant.contactEmail,
      },
      capabilities: {
        catalog: true,
        checkout: true,
        upsell: true,
        mandates: ["intent", "cart", "payment"],
        signature_algorithm: "ES256",
        audit: "hash-chained public ledger",
      },
      endpoints: {
        feed: `${base}/api/feed`,
        checkout_create: `${base}/api/checkout`,
        checkout_update: `${base}/api/checkout/{id}`,
        checkout_complete: `${base}/api/checkout/{id}/complete`,
        checkout_cancel: `${base}/api/checkout/{id}/cancel`,
        jwks: `${base}/.well-known/jwks.json`,
        ledger: `${base}/api/ledger`,
      },
      // Published on purpose. An agent that knows the ceiling does not waste a
      // round trip discovering it, and a human reading this sees the fence.
      limits: {
        max_transaction_paise: 200000,
        daily_max_count: 5,
        daily_max_value_paise: 500000,
        allowed_categories: ["consumables", "accessories"],
        step_up_required_above_paise: 150000,
        mandate_max_ttl_seconds: 1800,
      },
      environment: "razorpay-test-mode",
      disclaimer:
        "RaZAI is an independent student project. Not affiliated with, endorsed by, or connected to Razorpay.",
    },
    {
      status: 200,
      headers: {
        // Agents may poll this. Let them cache it briefly, but not for long —
        // the limits section is allowed to change when the merchant changes it.
        "cache-control": "public, max-age=60, s-maxage=60",
        "content-type": "application/json; charset=utf-8",
      },
    },
  );
}
