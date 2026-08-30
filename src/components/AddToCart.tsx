"use client";

/**
 * Add to cart, with a confirmation that does not steal the page.
 *
 * The label changes to "Added" for a moment rather than opening a modal or
 * redirecting. Someone buying three bags of coffee should be able to buy three
 * bags of coffee without being interrupted twice.
 */

import { useEffect, useState } from "react";
import { useCart } from "@/lib/cart-store";

export function AddToCart({
  productId,
  inStock,
  full,
}: {
  productId: string;
  inStock: boolean;
  full?: boolean;
}) {
  const { add } = useCart();
  const [added, setAdded] = useState(false);

  useEffect(() => {
    if (!added) return;
    const t = setTimeout(() => setAdded(false), 1400);
    return () => clearTimeout(t);
  }, [added]);

  if (!inStock) {
    return (
      <button className={`btn btn-quiet ${full ? "w-full" : ""}`} disabled>
        Out of stock
      </button>
    );
  }

  return (
    <button
      className={`btn ${full ? "w-full" : "btn-small"}`}
      onClick={() => {
        add(productId, 1);
        setAdded(true);
      }}
    >
      {added ? "Added ✓" : "Add to cart"}
    </button>
  );
}
