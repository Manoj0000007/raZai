"use client";

/**
 * The shopper's cart — browser side.
 *
 * This is the HUMAN cart: what someone has picked up while browsing, before
 * any money or any agent is involved. It deliberately holds only product ids
 * and quantities. Prices shown from it are for display; the authoritative
 * total is always recomputed on the server at checkout, from the server's own
 * catalog. A cart that carried its own prices would be a cart a browser could
 * edit.
 *
 * Persisted to localStorage so a refresh does not lose the basket. Every read
 * and write is wrapped, because storage throws in private windows and in
 * browsers configured to block site data, and a shop that white-screens over a
 * saved cart is worse than a shop that forgets one.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { findProduct } from "./catalog";

const STORAGE_KEY = "razai.cart.v1";

export interface CartLine {
  product_id: string;
  qty: number;
}

interface CartApi {
  lines: CartLine[];
  count: number;
  subtotalPaise: number;
  add: (productId: string, qty?: number) => void;
  setQty: (productId: string, qty: number) => void;
  remove: (productId: string) => void;
  clear: () => void;
  /** False until the browser has hydrated, so server and client agree. */
  ready: boolean;
}

const CartContext = createContext<CartApi | null>(null);

function read(): CartLine[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((l) => l && typeof l.product_id === "string" && Number.isFinite(l.qty))
      .map((l) => ({ product_id: l.product_id, qty: Math.max(1, Math.floor(l.qty)) }))
      // A product removed from the catalog must not haunt someone's cart.
      .filter((l) => findProduct(l.product_id));
  } catch {
    return [];
  }
}

function write(lines: CartLine[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(lines));
  } catch {
    // Storage unavailable. The cart still works for this page view.
  }
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [lines, setLines] = useState<CartLine[]>([]);
  const [ready, setReady] = useState(false);

  // Hydrate after mount, never during render: the server has no localStorage,
  // and rendering different HTML on each side is a hydration mismatch.
  useEffect(() => {
    setLines(read());
    setReady(true);
  }, []);

  const commit = useCallback((next: CartLine[]) => {
    setLines(next);
    write(next);
  }, []);

  const api = useMemo<CartApi>(() => {
    const subtotalPaise = lines.reduce((sum, l) => {
      const p = findProduct(l.product_id);
      return sum + (p ? p.price_paise * l.qty : 0);
    }, 0);

    return {
      lines,
      ready,
      count: lines.reduce((n, l) => n + l.qty, 0),
      subtotalPaise,
      add: (productId, qty = 1) => {
        const existing = lines.find((l) => l.product_id === productId);
        commit(
          existing
            ? lines.map((l) =>
                l.product_id === productId ? { ...l, qty: Math.min(20, l.qty + qty) } : l,
              )
            : [...lines, { product_id: productId, qty: Math.min(20, Math.max(1, qty)) }],
        );
      },
      setQty: (productId, qty) => {
        if (qty <= 0) return commit(lines.filter((l) => l.product_id !== productId));
        commit(
          lines.map((l) =>
            l.product_id === productId ? { ...l, qty: Math.min(20, Math.floor(qty)) } : l,
          ),
        );
      },
      remove: (productId) => commit(lines.filter((l) => l.product_id !== productId)),
      clear: () => commit([]),
    };
  }, [lines, ready, commit]);

  return <CartContext.Provider value={api}>{children}</CartContext.Provider>;
}

export function useCart(): CartApi {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used inside <CartProvider>");
  return ctx;
}
