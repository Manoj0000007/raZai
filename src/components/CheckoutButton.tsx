"use client";

/**
 * Checkout.
 *
 * Sends product ids and quantities — never prices. The server prices the
 * basket, creates the order, and tells us which gateway it used:
 *
 *   razorpay-test  open Razorpay Checkout here, then hand the signature back
 *                  to the server to verify. The browser never decides that a
 *                  payment succeeded; it only relays what Razorpay signed.
 *   simulated      no credentials configured, so go to a page that says so in
 *                  as many words and lets you take either branch by hand.
 */

import Script from "next/script";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useCart } from "@/lib/cart-store";

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
  }
}

export function CheckoutButton({ disabled }: { disabled?: boolean }) {
  const { lines, clear } = useCart();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function begin() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/shop/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ items: lines }),
      });
      const data = await res.json();
      if (!data.ok) {
        setError(data.error ?? "Checkout could not be started.");
        setBusy(false);
        return;
      }

      if (data.mode === "simulated") {
        clear();
        router.push(`/checkout/pay/${data.order.id}`);
        return;
      }

      if (!window.Razorpay) {
        setError("Razorpay Checkout did not load. Check your connection and try again.");
        setBusy(false);
        return;
      }

      const rzp = new window.Razorpay({
        key: data.key_id,
        order_id: data.order.razorpay_order_id,
        amount: data.order.amount_paise,
        currency: "INR",
        name: "Tapri Coffee Roasters",
        description: `Order ${data.order.id}`,
        handler: async (response: Record<string, string>) => {
          await fetch("/api/shop/confirm", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ order_id: data.order.id, ...response }),
          });
          clear();
          router.push(`/checkout/success/${data.order.id}`);
        },
        modal: {
          // Closing the sheet is a real outcome, not a non-event. Record it,
          // then send the shopper somewhere that explains what happened.
          ondismiss: async () => {
            await fetch("/api/shop/fail", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                order_id: data.order.id,
                reason: "Payment sheet closed before the payment completed.",
              }),
            });
            router.push(`/checkout/success/${data.order.id}`);
          },
        },
        theme: { color: "#0b0b0b" },
      });
      rzp.open();
      setBusy(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setBusy(false);
    }
  }

  return (
    <>
      <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="lazyOnload" />
      <button className="btn w-full" onClick={begin} disabled={disabled || busy || lines.length === 0}>
        {busy ? "Starting checkout…" : "Checkout"}
      </button>
      {error && (
        <p className="mt-3 border border-deny-line bg-deny-bg px-3 py-2 text-[12px] leading-relaxed text-deny">
          {error}
        </p>
      )}
    </>
  );
}
