/**
 * Product page.
 *
 * Server-rendered from the same catalog the agent feed reads, so a human and
 * an AI buyer can never be looking at two different prices. `notFound()` on an
 * unknown SKU rather than a blank page — an agent that guesses an id should
 * get a 404, not a page that looks like it worked.
 */

import Link from "next/link";
import { notFound } from "next/navigation";
import { findProduct, PRODUCTS } from "@/lib/catalog";
import { POLICY } from "@/lib/policy";
import { rupees } from "@/lib/money";
import { ProductArt } from "@/components/ProductArt";
import { AddToCart } from "@/components/AddToCart";

export function generateStaticParams() {
  return PRODUCTS.map((p) => ({ id: p.id }));
}

export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const product = findProduct(id);
  if (!product) notFound();

  const agentBuyable = POLICY.CATEGORY_ALLOWLIST.allowed.includes(product.category);
  const overCap = product.price_paise > POLICY.MAX_TXN_AMOUNT.limit_paise;
  const needsApproval =
    !overCap && product.price_paise > POLICY.STEP_UP_REQUIRED.threshold_paise;

  const pairs = (product.pairs_with ?? [])
    .map((pid) => findProduct(pid))
    .filter((p): p is NonNullable<typeof p> => Boolean(p));

  return (
    <main className="mx-auto max-w-6xl px-6 py-10">
      <Link href="/" className="machine text-[12px] text-faint hover:text-ink">
        ← Back to the shop
      </Link>

      <div className="mt-8 grid gap-12 md:grid-cols-2">
        <div className="flex items-center justify-center border border-line bg-raise py-16">
          <ProductArt productId={product.id} title={product.title} size={260} />
        </div>

        <div>
          <div className="machine text-[10.5px] uppercase tracking-[0.12em] text-faint">
            {product.category}
          </div>
          <h1 className="mt-3 text-3xl font-bold leading-tight tracking-tight">{product.title}</h1>
          <p className="mt-4 text-[15px] leading-relaxed text-muted">{product.description}</p>

          <div className="machine mt-7 text-3xl">{rupees(product.price_paise)}</div>
          <div className="mt-1 text-[12px] text-faint">Inclusive of all taxes.</div>

          <div className="mt-7 max-w-xs">
            <AddToCart productId={product.id} inStock={product.in_stock} full />
          </div>

          {/* What the fence says about THIS item, on the item's own page. */}
          <div className="mt-9 border border-line">
            <div className="machine border-b border-line px-4 py-3 text-[10.5px] uppercase tracking-[0.1em] text-faint">
              If an agent buys this
            </div>
            <ul className="divide-y divide-line text-[13px]">
              {!agentBuyable && (
                <li className="bg-deny-bg px-4 py-3 text-deny">
                  <span className="machine text-[11px]">CATEGORY_ALLOWLIST</span>
                  <div className="mt-1 leading-relaxed">
                    Refused. &ldquo;{product.category}&rdquo; is not a category any mandate
                    here covers, so an agent cannot buy this at any price. You can.
                  </div>
                </li>
              )}
              {agentBuyable && overCap && (
                <li className="bg-deny-bg px-4 py-3 text-deny">
                  <span className="machine text-[11px]">MAX_TXN_AMOUNT</span>
                  <div className="mt-1 leading-relaxed">
                    Refused. {rupees(product.price_paise)} is over the{" "}
                    {rupees(POLICY.MAX_TXN_AMOUNT.limit_paise)} per-transaction ceiling —
                    the policy engine stops it before any payment is attempted.
                  </div>
                </li>
              )}
              {agentBuyable && needsApproval && (
                <li className="bg-warn-bg px-4 py-3 text-warn">
                  <span className="machine text-[11px]">STEP_UP_REQUIRED</span>
                  <div className="mt-1 leading-relaxed">
                    Held for you. Above {rupees(POLICY.STEP_UP_REQUIRED.threshold_paise)} the
                    agent may prepare the charge but not release it.
                  </div>
                </li>
              )}
              {agentBuyable && !overCap && !needsApproval && (
                <li className="bg-ok-bg px-4 py-3 text-ok">
                  <span className="machine text-[11px]">ALLOW</span>
                  <div className="mt-1 leading-relaxed">
                    Within every limit. An agent holding a valid mandate can buy this on
                    your behalf, and the purchase lands in the ledger either way.
                  </div>
                </li>
              )}
            </ul>
          </div>
        </div>
      </div>

      {pairs.length > 0 && (
        <section className="mt-16 border-t border-line pt-10">
          <h2 className="text-lg font-bold tracking-tight">Goes with</h2>
          <p className="mt-1 text-[13px] text-muted">
            The same list the merchant&rsquo;s upsell agent is allowed to choose from — it
            cannot invent a suggestion outside it.
          </p>
          <div className="mt-6 grid gap-px border border-line bg-line sm:grid-cols-2 lg:grid-cols-3">
            {pairs.map((p) => (
              <article key={p.id} className="flex items-center gap-4 bg-surface p-5">
                <ProductArt productId={p.id} title={p.title} size={64} />
                <div className="flex-1">
                  <Link href={`/product/${p.id}`} className="text-[14px] font-medium hover:underline">
                    {p.title}
                  </Link>
                  <div className="machine mt-1 text-[13px] text-muted">
                    {rupees(p.price_paise)}
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
