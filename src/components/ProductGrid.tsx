"use client";

/**
 * The shop grid, with filtering.
 *
 * A client component only because the filter is client state. The products
 * themselves are passed in from the server component that rendered the page,
 * so prices still arrive already fixed — the browser filters what it was given
 * and cannot change what anything costs.
 *
 * Each card carries the agent-permission badge. That is the feature: on every
 * product, at a glance, whether a machine could buy this for you.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { CATEGORIES, type Product } from "@/lib/catalog";
import { POLICY } from "@/lib/policy";
import { rupees } from "@/lib/money";
import { ProductArt } from "@/components/ProductArt";
import { AddToCart } from "@/components/AddToCart";

type Sort = "default" | "price-asc" | "price-desc";

export function ProductGrid({ products }: { products: Product[] }) {
  const [category, setCategory] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [agentOnly, setAgentOnly] = useState(false);
  const [sort, setSort] = useState<Sort>("default");

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = products.filter((p) => {
      if (category !== "all" && p.category !== category) return false;
      if (
        agentOnly &&
        (!POLICY.CATEGORY_ALLOWLIST.allowed.includes(p.category) ||
          p.price_paise > POLICY.MAX_TXN_AMOUNT.limit_paise)
      ) {
        return false;
      }
      if (!q) return true;
      return `${p.title} ${p.description} ${p.category}`.toLowerCase().includes(q);
    });

    if (sort === "price-asc") return [...list].sort((a, b) => a.price_paise - b.price_paise);
    if (sort === "price-desc") return [...list].sort((a, b) => b.price_paise - a.price_paise);
    return list;
  }, [products, category, query, agentOnly, sort]);

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: products.length };
    for (const p of products) map[p.category] = (map[p.category] ?? 0) + 1;
    return map;
  }, [products]);

  return (
    <>
      {/* --- controls --------------------------------------------------- */}
      <div className="mt-8 flex flex-wrap items-center gap-3">
        <div className="machine flex flex-wrap border-l border-t border-line">
          {[{ id: "all", label: "Everything" }, ...CATEGORIES].map((c) => (
            <button
              key={c.id}
              onClick={() => setCategory(c.id)}
              className={`border-b border-r border-line px-4 py-2.5 text-[12px] ${
                category === c.id ? "bg-ink text-white" : "bg-surface text-muted hover:bg-raise"
              }`}
            >
              {c.label}
              <span className="ml-2 opacity-60">{counts[c.id] ?? 0}</span>
            </button>
          ))}
        </div>

        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search the shop"
          aria-label="Search products"
          className="machine min-w-[180px] flex-1 border border-line px-4 py-2.5 text-[12.5px] outline-none focus:border-ink"
        />

        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as Sort)}
          aria-label="Sort products"
          className="machine border border-line bg-surface px-3 py-2.5 text-[12px]"
        >
          <option value="default">Sort · featured</option>
          <option value="price-asc">Price · low to high</option>
          <option value="price-desc">Price · high to low</option>
        </select>

        <label className="machine flex cursor-pointer items-center gap-2 border border-line px-3 py-2.5 text-[12px]">
          <input
            type="checkbox"
            className="accent-black"
            checked={agentOnly}
            onChange={(e) => setAgentOnly(e.target.checked)}
          />
          Agent can buy
        </label>
      </div>

      <p className="machine mt-3 text-[11.5px] text-faint">
        showing {shown.length} of {products.length}
      </p>

      {/* --- grid ------------------------------------------------------- */}
      {shown.length === 0 ? (
        <p className="mt-10 border border-line bg-raise px-6 py-10 text-center text-[13.5px] text-muted">
          Nothing matches that. Try a different word, or clear the filters.
        </p>
      ) : (
        <div className="mt-6 grid border-l border-t border-line sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((p) => {
            const categoryOk = POLICY.CATEGORY_ALLOWLIST.allowed.includes(p.category);
            const overCap = p.price_paise > POLICY.MAX_TXN_AMOUNT.limit_paise;
            const needsApproval =
              !overCap && p.price_paise > POLICY.STEP_UP_REQUIRED.threshold_paise;

            return (
              <article
                key={p.id}
                className="flex flex-col border-b border-r border-line bg-surface p-6"
              >
                <Link href={`/product/${p.id}`} className="flex justify-center py-4">
                  <ProductArt productId={p.id} title={p.title} size={112} />
                </Link>

                <div className="mt-2 flex-1">
                  <Link href={`/product/${p.id}`}>
                    <h3 className="text-[15px] font-medium leading-snug hover:underline">
                      {p.title}
                    </h3>
                  </Link>
                  <p className="mt-2 text-[12.5px] leading-relaxed text-muted">{p.description}</p>
                </div>

                <div className="machine mt-4 flex flex-wrap gap-2 text-[10px] uppercase tracking-[0.08em]">
                  <span className="border border-line px-2 py-1 text-faint">{p.category}</span>
                  {!p.in_stock ? (
                    <span className="border border-line bg-raise px-2 py-1 text-faint">
                      out of stock
                    </span>
                  ) : !categoryOk ? (
                    <span className="border border-deny-line bg-deny-bg px-2 py-1 text-deny">
                      humans only
                    </span>
                  ) : overCap ? (
                    <span className="border border-deny-line bg-deny-bg px-2 py-1 text-deny">
                      over agent cap
                    </span>
                  ) : needsApproval ? (
                    <span className="border border-warn-line bg-warn-bg px-2 py-1 text-warn">
                      needs your approval
                    </span>
                  ) : (
                    <span className="border border-ok-line bg-ok-bg px-2 py-1 text-ok">
                      agent-buyable
                    </span>
                  )}
                </div>

                <div className="mt-5 flex items-center justify-between gap-3 border-t border-line pt-4">
                  <span className="machine text-[16px]">{rupees(p.price_paise)}</span>
                  <AddToCart productId={p.id} inStock={p.in_stock} />
                </div>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
