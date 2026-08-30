/**
 * The outcome page — receipt or refusal, from the same template.
 *
 * A shop that shows a triumphant receipt on success and a dead end on failure
 * teaches its user nothing. This page shows the same four things either way:
 * what was ordered, what the gateway said, how the payment was confirmed, and
 * every ledger row for the run. The only difference is the word at the top.
 */

import Link from "next/link";
import { notFound } from "next/navigation";
import { getCart, getOrder, readLedger } from "@/lib/store";
import { rupees } from "@/lib/money";
import { ProductArt } from "@/components/ProductArt";

export const dynamic = "force-dynamic";

export default async function OutcomePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const order = getOrder(id);
  if (!order) notFound();

  const cart = getCart(order.cart_id);
  const events = readLedger(order.run_id);
  const paid = order.status === "paid";
  const failed = order.status === "failed";

  return (
    <main className="mx-auto max-w-3xl px-6 py-14">
      <div
        className={`border px-5 py-4 ${
          paid
            ? "border-ok-line bg-ok-bg text-ok"
            : failed
              ? "border-deny-line bg-deny-bg text-deny"
              : "border-warn-line bg-warn-bg text-warn"
        }`}
      >
        <div className="machine text-[10.5px] uppercase tracking-[0.12em]">
          {paid ? "Payment captured" : failed ? "Payment failed" : "Awaiting payment"}
        </div>
        <h1 className="mt-2 text-2xl font-bold tracking-tight">
          {paid
            ? "Thank you — your coffee is on its way."
            : failed
              ? "That payment did not go through."
              : "This order is still waiting for a payment."}
        </h1>
        {failed && order.failure_reason && (
          <p className="mt-2 text-[13.5px] leading-relaxed">{order.failure_reason}</p>
        )}
        {failed && (
          <p className="mt-2 text-[13.5px] leading-relaxed">
            Nothing was charged. Your cart is still yours — try again whenever you like.
          </p>
        )}
      </div>

      {/* --- what was ordered ------------------------------------------- */}
      <section className="mt-10">
        <h2 className="machine text-[10.5px] uppercase tracking-[0.12em] text-faint">
          What you ordered
        </h2>
        <div className="mt-4 divide-y divide-line border-y border-line">
          {cart?.items.map((item) => (
            <div key={item.product_id} className="flex items-center gap-4 py-4">
              <ProductArt productId={item.product_id} title={item.title} size={52} />
              <div className="flex-1">
                <div className="text-[14.5px]">{item.title}</div>
                <div className="machine text-[12px] text-faint">
                  {rupees(item.unit_price_paise)} × {item.qty}
                </div>
              </div>
              <div className="machine text-[14px]">{rupees(item.line_total_paise)}</div>
            </div>
          ))}
          <div className="flex justify-between py-4 text-[16px]">
            <span className="font-medium">Total</span>
            <span className="machine font-medium">{rupees(order.amount_paise)}</span>
          </div>
        </div>
      </section>

      {/* --- the receipt details ---------------------------------------- */}
      <section className="mt-10 border border-line">
        <h2 className="machine border-b border-line px-5 py-3 text-[10.5px] uppercase tracking-[0.12em] text-faint">
          Receipt
        </h2>
        <dl className="machine divide-y divide-line text-[12.5px]">
          {[
            ["Order", order.id],
            ["Gateway", order.gateway_mode === "simulated" ? "simulated (no credentials configured)" : "Razorpay test mode"],
            ["Gateway order", order.razorpay_order_id ?? "—"],
            ["Payment", order.razorpay_payment_id ?? "—"],
            ["Idempotency key", order.idempotency_key],
            ["Status", order.status],
          ].map(([k, v]) => (
            <div key={k} className="flex justify-between gap-6 px-5 py-3">
              <dt className="text-faint">{k}</dt>
              <dd className="break-all text-right">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="border-t border-line px-5 py-4 text-[11.5px] leading-relaxed text-faint">
          The idempotency key is derived from this cart. If the same checkout is submitted
          twice — a double click, a retry after a dropped connection — that key returns this
          order instead of creating a second one. It is the reason you cannot be charged twice.
        </p>
      </section>

      {/* --- the audit trail --------------------------------------------- */}
      <section className="mt-10">
        <h2 className="machine text-[10.5px] uppercase tracking-[0.12em] text-faint">
          Everything that was recorded · run {order.run_id}
        </h2>
        <ol className="mt-4 divide-y divide-line border-y border-line">
          {events.map((e) => (
            <li key={e.seq} className="flex items-baseline gap-4 py-3">
              <span className="machine text-[11px] text-faint">
                {String(e.seq).padStart(3, "0")}
              </span>
              <span className="flex-1">
                <span className="machine text-[13px]">{e.action}</span>
                <span className="machine ml-2 text-[11px] text-faint">{e.actor}</span>
                {e.reason_code && (
                  <span className="machine ml-2 text-[11px] text-deny">{e.reason_code}</span>
                )}
              </span>
              <span className="machine text-[10.5px] text-faint">{e.hash.slice(0, 10)}…</span>
            </li>
          ))}
        </ol>
        <p className="mt-3 text-[11.5px] leading-relaxed text-faint">
          Each row is sealed with the fingerprint of the row before it. Editing any one of
          them breaks every row after it — run{" "}
          <span className="machine">npm run verify-chain</span> to check for yourself.
        </p>
      </section>

      <div className="mt-10 flex flex-wrap gap-3">
        <Link href="/" className="btn">
          Back to the shop
        </Link>
        <Link href="/console" className="btn btn-quiet">
          See how an agent does this
        </Link>
      </div>
    </main>
  );
}
