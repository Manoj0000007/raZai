/** The machine-readable storefront. What an AI buyer reads after discovery. */
import { NextResponse } from "next/server";
import { PRODUCTS, publicProduct } from "@/lib/catalog";
import { merchant } from "@/lib/config";
import { POLICY } from "@/lib/policy";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json(
    {
      merchant: { id: merchant.id, name: merchant.name, currency: merchant.currency },
      updated_at: new Date().toISOString(),
      // Published so an agent can filter before it builds a cart it cannot pay
      // for. Two of the products below are deliberately outside these bounds.
      buying_limits: {
        max_transaction_paise: POLICY.MAX_TXN_AMOUNT.limit_paise,
        allowed_categories: POLICY.CATEGORY_ALLOWLIST.allowed,
        step_up_required_above_paise: POLICY.STEP_UP_REQUIRED.threshold_paise,
      },
      products: PRODUCTS.map(publicProduct),
    },
    { headers: { "cache-control": "public, max-age=30" } },
  );
}
