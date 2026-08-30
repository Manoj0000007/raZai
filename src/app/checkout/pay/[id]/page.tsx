"use client";

/**
 * The simulated payment sheet.
 *
 * Shown only when no Razorpay credentials are configured. It is labelled as a
 * simulation in three places, because a fake payment screen that looks real is
 * the exact thing this project argues against.
 *
 * It offers both branches deliberately. "One failure handled gracefully" is a
 * property you have to be able to demonstrate on demand, not one you hope a
 * live gateway gives you at the right moment.
 */

import { use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { rupees } from "@/lib/money";

interface OrderView {
  id: string;
  amount_paise: number;
  status: string;
  gateway_mode: string;
  razorpay_order_id: string | null;
}

export default function SimulatedPayPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const [order, setOrder] = useState<OrderView | null>(null);
  const [busy, setBusy] = useState<"pay" | "fail" | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    fetch(`/api/shop/order/${id}`)
      .then((r) => r.json())
      .then((d) => (d.ok ? setOrder(d.order) : setMissing(true)))
      .catch(() => setMissing(true));
  }, [id]);

  async function settle(outcome: "pay" | "fail") {
    setBusy(outcome);
    await fetch(outcome === "pay" ? "/api/shop/confirm" : "/api/shop/fail", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        outcome === "pay"
          ? { order_id: id }
          : { order_id: id, reason: "Simulated decline — insufficient funds." },
      ),
    });
    router.push(`/checkout/success/${id}`);
  }

  if (missing) {
    return (
      <main className="mx-auto max-w-lg px-6 py-24 text-center">
        <h1 className="text-2xl font-bold tracking-tight">Order not found</h1>
        <Link href="/" className="btn mt-6 inline-flex">
          Back to the shop
        </Link>
      </main>
    );
  }

  if (!order) {
    return (
      <main className="mx-auto max-w-lg px-6 py-24">
        <div className="machine text-[13px] text-faint">Loading order…</div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-lg px-6 py-16">
      <div className="border border-warn-line bg-warn-bg px-4 py-3 text-[12.5px] leading-relaxed text-warn">
        <strong>Simulated payment.</strong> No Razorpay credentials are configured, so
        nothing is being sent to a gateway and no money exists in this transaction. Add
        <span className="machine"> RAZORPAY_KEY_ID</span> and
        <span className="machine"> RAZORPAY_KEY_SECRET</span> to
        <span className="machine"> .env.local</span> and this becomes the real test-mode
        sheet.
      </div>

      <div className="mt-6 border border-line">
        <div className="machine border-b border-line px-5 py-3 text-[10.5px] uppercase tracking-[0.1em] text-faint">
          Payment · simulated
        </div>

        <div className="px-5 py-6">
          <div className="text-[12.5px] text-muted">Amount due</div>
          <div className="machine mt-1 text-4xl">{rupees(order.amount_paise)}</div>

          <dl className="machine mt-6 space-y-1.5 text-[11.5px] text-faint">
            <div className="flex justify-between gap-4">
              <dt>Order</dt>
              <dd className="text-ink">{order.id}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt>Gateway reference</dt>
              <dd className="text-ink">{order.razorpay_order_id}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt>Status</dt>
              <dd className="text-ink">{order.status}</dd>
            </div>
          </dl>
        </div>

        <div className="space-y-3 border-t border-line p-5">
          <button className="btn w-full" disabled={busy !== null} onClick={() => settle("pay")}>
            {busy === "pay" ? "Paying…" : `Pay ${rupees(order.amount_paise)}`}
          </button>
          <button
            className="btn btn-quiet w-full"
            disabled={busy !== null}
            onClick={() => settle("fail")}
          >
            {busy === "fail" ? "Declining…" : "Decline this payment"}
          </button>
          <p className="text-[11.5px] leading-relaxed text-faint">
            Both outcomes are written to the ledger. A declined payment is a fact worth
            keeping — &ldquo;nothing happened&rdquo; and &ldquo;we tried and it did not
            work&rdquo; are different things, and only one of them needs chasing.
          </p>
        </div>
      </div>
    </main>
  );
}
