"use client";

/**
 * The cart.
 *
 * Everything here is display arithmetic. The number that actually gets charged
 * is recomputed on the server from the server's own catalog at checkout — see
 * `priceItems()` in src/lib/checkout.ts. Two totals that agree is the normal
 * case; if they ever disagree the server's wins, and PRICE_DRIFT is what
 * catches it.
 *
 * Checkout is real: it posts ids and quantities to /api/shop/checkout, which
 * prices them server-side and creates the order.
 */

import Link from "next/link";
import { useCart } from "@/lib/cart-store";
import { findProduct } from "@/lib/catalog";
import { POLICY } from "@/lib/policy";
import { rupees } from "@/lib/money";
import { ProductArt } from "@/components/ProductArt";
import { CheckoutButton } from "@/components/CheckoutButton";

export default function CartPage() {
  const { lines, setQty, remove, clear, subtotalPaise, ready, count } = useCart();

  if (!ready) {
    return (
      <main className="mx-auto max-w-4xl px-6 py-20">
        <div className="machine text-[13px] text-faint">Loading your cart…</div>
      </main>
    );
  }

  if (lines.length === 0) {
    return (
      <main className="mx-auto max-w-4xl px-6 py-24 text-center">
        <h1 className="text-3xl font-bold tracking-tight">Your cart is empty</h1>
        <p className="mx-auto mt-3 max-w-sm text-[14px] leading-relaxed text-muted">
          Nothing picked up yet. The coffee is over there.
        </p>
        <Link href="/" className="btn mt-8 inline-flex">
          Back to the shop
        </Link>
      </main>
    );
  }

  const overCap = subtotalPaise > POLICY.MAX_TXN_AMOUNT.limit_paise;
  const needsApproval =
    !overCap && subtotalPaise > POLICY.STEP_UP_REQUIRED.threshold_paise;
  const bannedLine = lines.find((l) => {
    const p = findProduct(l.product_id);
    return p && !POLICY.CATEGORY_ALLOWLIST.allowed.includes(p.category);
  });

  return (
    <main className="mx-auto max-w-5xl px-6 py-12">
      <div className="flex items-baseline justify-between gap-4">
        <h1 className="text-3xl font-bold tracking-tight">Your cart</h1>
        <button onClick={clear} className="machine text-[12px] text-faint hover:text-ink">
          Clear cart
        </button>
      </div>

      <div className="mt-10 grid gap-10 lg:grid-cols-[1.6fr_1fr] lg:items-start">
        {/* --- lines --------------------------------------------------- */}
        <div className="divide-y divide-line border-y border-line">
          {lines.map((line) => {
            const p = findProduct(line.product_id);
            if (!p) return null;
            return (
              <div key={line.product_id} className="flex items-center gap-5 py-5">
                <Link href={`/product/${p.id}`} className="shrink-0">
                  <ProductArt productId={p.id} title={p.title} size={72} />
                </Link>

                <div className="min-w-0 flex-1">
                  <Link href={`/product/${p.id}`} className="text-[15px] font-medium hover:underline">
                    {p.title}
                  </Link>
                  <div className="machine mt-1 text-[12.5px] text-faint">
                    {rupees(p.price_paise)} each · {p.category}
                  </div>
                  <button
                    onClick={() => remove(p.id)}
                    className="machine mt-2 text-[11.5px] text-faint underline hover:text-ink"
                  >
                    Remove
                  </button>
                </div>

                <div className="machine flex items-center border border-line">
                  <button
                    onClick={() => setQty(p.id, line.qty - 1)}
                    aria-label={`Decrease quantity of ${p.title}`}
                    className="px-3 py-2 text-[14px] hover:bg-raise"
                  >
                    −
                  </button>
                  <span className="min-w-[36px] text-center text-[13px]">{line.qty}</span>
                  <button
                    onClick={() => setQty(p.id, line.qty + 1)}
                    disabled={line.qty >= 20}
                    aria-label={`Increase quantity of ${p.title}`}
                    className="px-3 py-2 text-[14px] hover:bg-raise disabled:opacity-30"
                  >
                    +
                  </button>
                </div>

                <div className="machine w-24 shrink-0 text-right text-[15px]">
                  {rupees(p.price_paise * line.qty)}
                </div>
              </div>
            );
          })}
        </div>

        {/* --- summary -------------------------------------------------- */}
        <aside className="border border-line">
          <div className="machine border-b border-line px-5 py-3 text-[10.5px] uppercase tracking-[0.1em] text-faint">
            Summary
          </div>

          <div className="space-y-3 px-5 py-5 text-[14px]">
            <div className="flex justify-between">
              <span className="text-muted">
                Subtotal · {count} item{count === 1 ? "" : "s"}
              </span>
              <span className="machine">{rupees(subtotalPaise)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Delivery</span>
              <span className="machine text-faint">Free</span>
            </div>
            <div className="flex justify-between border-t border-line pt-3 text-[16px]">
              <span className="font-medium">Total</span>
              <span className="machine font-medium">{rupees(subtotalPaise)}</span>
            </div>
          </div>

          {/* The same policy engine, told in advance rather than after a refusal. */}
          <div className="border-t border-line px-5 py-4 text-[12.5px] leading-relaxed">
            {bannedLine ? (
              <p className="text-deny">
                <span className="machine text-[11px]">CATEGORY_ALLOWLIST</span>
                <br />
                This cart has an item no agent mandate covers. You can buy it yourself;
                an agent could not.
              </p>
            ) : overCap ? (
              <p className="text-deny">
                <span className="machine text-[11px]">MAX_TXN_AMOUNT</span>
                <br />
                {rupees(subtotalPaise)} is over the{" "}
                {rupees(POLICY.MAX_TXN_AMOUNT.limit_paise)} ceiling an agent may spend in one
                payment. Yours to buy; not an agent&rsquo;s.
              </p>
            ) : needsApproval ? (
              <p className="text-warn">
                <span className="machine text-[11px]">STEP_UP_REQUIRED</span>
                <br />
                An agent buying this cart would stop here and wait for you to approve it.
              </p>
            ) : (
              <p className="text-ok">
                <span className="machine text-[11px]">WITHIN LIMITS</span>
                <br />
                An agent holding a valid mandate could buy this cart on your behalf.
              </p>
            )}
          </div>

          <div className="border-t border-line p-5">
            <CheckoutButton />
            <p className="mt-3 text-[11.5px] leading-relaxed text-faint">
              The server re-prices this basket from its own catalog before charging
              anything. Your browser sends what you picked, never what it costs.
            </p>
            <Link href="/" className="btn btn-quiet mt-3 w-full">
              Keep shopping
            </Link>
          </div>
        </aside>
      </div>
    </main>
  );
}
