"use client";

/**
 * Site header.
 *
 * The cart count is rendered only once the browser has hydrated (`ready`),
 * because the server cannot know what is in localStorage and rendering a
 * guess would flash the wrong number.
 */

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCart } from "@/lib/cart-store";

const NAV = [
  { href: "/", label: "Shop" },
  { href: "/console", label: "Agent console" },
  { href: "/console/manual", label: "Manual" },
];

export function Header() {
  const { count, ready } = useCart();
  const pathname = usePathname();

  return (
    <header className="border-b border-line">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-6 px-6 py-4">
        <Link href="/" className="flex items-baseline gap-3">
          <span className="text-xl font-bold tracking-tight">RaZAI</span>
          <span className="machine hidden text-[10.5px] uppercase tracking-[0.14em] text-faint sm:inline">
            Tapri Coffee Roasters
          </span>
        </Link>

        <nav className="flex items-center gap-6">
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`text-[13.5px] ${
                pathname === item.href ? "text-ink" : "text-muted hover:text-ink"
              }`}
            >
              {item.label}
            </Link>
          ))}
          <Link
            href="/cart"
            className="machine flex items-center gap-2 border border-line-strong px-3 py-2 text-[12.5px]"
          >
            Cart
            <span className="min-w-[18px] bg-ink px-1.5 text-center text-[11px] text-white">
              {ready ? count : 0}
            </span>
          </Link>
        </nav>
      </div>
    </header>
  );
}
