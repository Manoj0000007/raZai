/**
 * The storefront.
 *
 * A server component: the catalog is read on the server and rendered as HTML,
 * so prices arrive already fixed and there is no moment where a browser holds
 * a price it could edit. Only the cart button is a client component.
 *
 * The strip at the bottom is not decoration. Publishing the limits an agent
 * operates under, on the same page a human shops on, is the product: the fence
 * is not a hidden backend detail, it is the thing being sold.
 */

import Link from "next/link";
import { PRODUCTS } from "@/lib/catalog";
import { POLICY } from "@/lib/policy";
import { rupeesShort } from "@/lib/money";
import { ProductArt } from "@/components/ProductArt";
import { ProductGrid } from "@/components/ProductGrid";

export default function Storefront() {
  const allowed = POLICY.CATEGORY_ALLOWLIST.allowed;

  return (
    <main>
      {/* --- hero ------------------------------------------------------- */}
      <section className="border-b border-line">
        <div className="mx-auto grid max-w-6xl gap-10 px-6 py-16 md:grid-cols-[1.4fr_1fr] md:items-end">
          <div>
            <div className="machine text-[11px] uppercase tracking-[0.14em] text-faint">
              Bengaluru · roasted weekly
            </div>
            <h1 className="mt-4 text-5xl font-bold leading-[1.05] tracking-tight md:text-6xl">
              Small-batch
              <br />
              Indian coffee.
            </h1>
            <p className="mt-5 max-w-md text-[15px] leading-relaxed text-muted">
              Buy it yourself, or let an AI agent buy it for you — under a signed
              permission slip you set, with every rupee it spends written to a
              ledger you can check.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <a href="#shop" className="btn">
                Shop the roast
              </a>
              <Link href="/console" className="btn btn-quiet">
                See how the agent buys
              </Link>
            </div>
          </div>

          <div className="hidden justify-end md:flex">
            <ProductArt productId="sku_beans_ethiopia_250" size={220} />
          </div>
        </div>
      </section>

      {/* --- products --------------------------------------------------- */}
      <section id="shop" className="mx-auto max-w-6xl px-6 py-14">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-2xl font-bold tracking-tight">Everything we sell</h2>
          <span className="machine text-[11.5px] text-faint">{PRODUCTS.length} items</span>
        </div>

        <ProductGrid products={PRODUCTS} />

      </section>

      {/* --- the fence, published ---------------------------------------- */}
      <section className="border-y border-line bg-raise">
        <div className="mx-auto max-w-6xl px-6 py-12">
          <h2 className="text-xl font-bold tracking-tight">What an agent may spend here</h2>
          <p className="mt-2 max-w-2xl text-[13.5px] leading-relaxed text-muted">
            These limits are served to any AI buyer at{" "}
            <a className="machine underline" href="/.well-known/agentic-commerce.json">
              /.well-known/agentic-commerce.json
            </a>{" "}
            before it shops. An agent that knows the ceiling never has to discover
            it by being refused — and you can see the same fence it does.
          </p>

          <dl className="machine mt-8 grid gap-px border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                k: "Per transaction",
                v: rupeesShort(POLICY.MAX_TXN_AMOUNT.limit_paise),
                n: "hard ceiling on one payment",
              },
              {
                k: "Human approval above",
                v: rupeesShort(POLICY.STEP_UP_REQUIRED.threshold_paise),
                n: "the agent prepares, you release",
              },
              {
                k: "Per day",
                v: `${POLICY.DAILY_VELOCITY.max_count} payments`,
                n: `and at most ${rupeesShort(POLICY.DAILY_VELOCITY.max_value_paise)}`,
              },
              {
                k: "Categories",
                v: `${allowed.length} allowed`,
                n: allowed.join(", "),
              },
            ].map((s) => (
              <div key={s.k} className="bg-surface p-5">
                <dt className="text-[10.5px] uppercase tracking-[0.1em] text-faint">{s.k}</dt>
                <dd className="mt-2 text-[19px] text-ink">{s.v}</dd>
                <dd className="mt-1 text-[11.5px] leading-relaxed text-faint">{s.n}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
    </main>
  );
}
