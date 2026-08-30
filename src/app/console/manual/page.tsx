"use client";

/**
 * The manual walkthrough — a debugging tool, not the product.
 *
 * This is the agent flow with the automation taken out, so each step can be
 * triggered by hand and inspected. The real console (/console) sets up a
 * standing order and then does all of this on a timer with nobody watching;
 * this page exists for when you need to see one step in isolation.
 *
 * Laid out as a sequence rather than a wall of buttons. The original version
 * showed eleven equal-weight controls with no sense of where you were in the
 * flow, which is a fair description of the failure: if the reader cannot tell
 * what happens next, the interface is not explaining the system, it is just
 * exposing it.
 *
 * So: five stages, in the order money actually moves. Each one is locked until
 * the one before it has happened, states plainly what it does, and shows its
 * own result in place. The two experiments — making it fail, and breaking the
 * audit trail — live below the sequence, because they are not part of it.
 */

import { useCallback, useEffect, useState } from "react";
import { rupees } from "@/lib/money";

// ---------------------------------------------------------------------------

interface LedgerRow {
  seq: number;
  run_id: string;
  actor: string;
  action: string;
  reason_code: string | null;
  hash: string;
}

interface Check {
  code: string;
  label: string;
  verdict: "allow" | "deny" | "step_up";
  detail: string;
}

interface Cart {
  id: string;
  status: string;
  items: {
    product_id: string;
    title: string;
    qty: number;
    line_total_paise: number;
    added_by_upsell?: boolean;
  }[];
  total_paise: number;
  signed_total_paise: number | null;
  mandate_id: string | null;
}

interface Order {
  id: string;
  amount_paise: number;
  gateway_mode: string;
  razorpay_order_id: string | null;
}

type Verdict = "allow" | "deny" | "step_up";

async function call(path: string, body?: unknown) {
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return res.json();
}

// ---------------------------------------------------------------------------

export default function Console() {
  const [capPaise, setCapPaise] = useState(200000);
  const [runId, setRunId] = useState<string | null>(null);
  const [intentId, setIntentId] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);

  const [cart, setCart] = useState<Cart | null>(null);
  const [upsellNote, setUpsellNote] = useState<string | null>(null);

  const [checks, setChecks] = useState<Check[] | null>(null);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [reason, setReason] = useState<{ code: string | null; text: string } | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [replay, setReplay] = useState(false);
  const [payNote, setPayNote] = useState<string | null>(null);

  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [verification, setVerification] = useState<Record<string, unknown> | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const refreshLedger = useCallback(async () => {
    const data = await call("/api/ledger");
    setLedger(data.events ?? []);
    setVerification(data.verification ?? null);
  }, []);

  useEffect(() => {
    void refreshLedger();
  }, [refreshLedger]);

  const run = async (name: string, fn: () => Promise<void>) => {
    setBusy(name);
    setProblem(null);
    try {
      await fn();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      await refreshLedger();
      setBusy(null);
    }
  };

  function clearRun() {
    setCart(null);
    setChecks(null);
    setVerdict(null);
    setReason(null);
    setOrder(null);
    setReplay(false);
    setPayNote(null);
    setUpsellNote(null);
  }

  // --- stage actions -------------------------------------------------------

  const signIntent = () =>
    run("intent", async () => {
      const data = await call("/api/mandate/intent", { cap_paise: capPaise });
      if (!data.ok) return setProblem(data.error ?? "Could not sign the mandate.");
      setRunId(data.run_id);
      setIntentId(data.mandate.id);
      setExpiresAt(data.mandate.expires_at);
      clearRun();
    });

  const buildCart = (items: { product_id: string; qty: number }[], label: string) =>
    run(label, async () => {
      if (!intentId) return setProblem("No mandate yet — stage 1 first.");
      const data = await call("/api/checkout", { intent_mandate_id: intentId, items });
      if (!data.ok) return setProblem(data.error);
      clearRun();
      setCart(data.cart);
    });

  const doUpsell = () =>
    run("upsell", async () => {
      if (!cart) return;
      const data = await call(`/api/checkout/${cart.id}/upsell`, {});
      if (!data.ok) return setProblem(data.error);
      setCart(data.cart);
      setUpsellNote(data.note);
      setChecks(null);
      setVerdict(null);
    });

  const requestPayment = (humanApproved: boolean) =>
    run(humanApproved ? "approve" : "pay", async () => {
      if (!cart) return;
      const data = await call(`/api/checkout/${cart.id}/complete`, {
        human_approved: humanApproved,
      });
      if (data.cart) setCart(data.cart);
      setChecks(data.policy?.checks ?? []);
      setVerdict(data.verdict ?? null);
      setReason({ code: data.policy?.reasonCode ?? null, text: data.policy?.reason ?? "" });
      setOrder(data.order ?? null);
      setReplay(Boolean(data.idempotent_replay));
      setPayNote(data.note ?? null);
    });

  const cancelCart = () =>
    run("cancel", async () => {
      if (!cart) return;
      const data = await call(`/api/checkout/${cart.id}/cancel`, {});
      if (!data.ok) return setProblem(data.error);
      setCart(data.cart);
      setPayNote("Cart cancelled and its mandate revoked. Try paying now — it will refuse.");
    });

  const tamper = () =>
    run("tamper", async () => {
      const data = await call("/api/demo/tamper", {});
      if (!data.ok) return setProblem(data.error);
      setVerification(data.verification);
    });

  const reset = () =>
    run("reset", async () => {
      await call("/api/demo/reset", {});
      setRunId(null);
      setIntentId(null);
      setExpiresAt(null);
      clearRun();
    });

  // --- derived -------------------------------------------------------------

  const chainOk = verification?.ok !== false;
  const stage1Done = Boolean(intentId);
  const stage2Done = Boolean(cart);
  const stage3Done = Boolean(verdict);
  const paidNow = verdict === "allow" && Boolean(order);

  const PIPELINE = [
    { n: 1, label: "Permission", done: stage1Done },
    { n: 2, label: "Cart", done: stage2Done },
    { n: 3, label: "The gate", done: stage3Done },
    { n: 4, label: "Payment", done: paidNow },
    { n: 5, label: "Record", done: ledger.length > 0 },
  ];

  return (
    <main className="mx-auto max-w-6xl px-6 py-12">
      {/* --- header ---------------------------------------------------- */}
      <div className="machine text-[11px] uppercase tracking-[0.14em] text-faint">
        Manual walkthrough · a debugging tool, not the product
      </div>
      <h1 className="mt-3 text-3xl font-bold tracking-tight">Manual walkthrough</h1>
      <p className="mt-3 max-w-2xl text-[14.5px] leading-relaxed text-muted">
        Every step the agent takes on its own, exposed one at a time so you can inspect it.
        Each stage is locked until the one above it has happened, because in this system each
        one genuinely cannot run without the last. For the actual product — set it up once and
        walk away — go to the <a href="/console" className="underline">agent console</a>.
      </p>

      {/* --- pipeline --------------------------------------------------- */}
      <ol className="machine mt-8 grid border-l border-t border-line sm:grid-cols-5">
        {PIPELINE.map((s) => (
          <li
            key={s.n}
            className={`border-b border-r border-line px-4 py-3 ${
              s.done ? "bg-ink text-white" : "bg-surface text-faint"
            }`}
          >
            <div className="text-[10px] uppercase tracking-[0.1em] opacity-70">step {s.n}</div>
            <div className="mt-1 text-[13px]">{s.label}</div>
          </li>
        ))}
      </ol>

      {problem && (
        <p className="mt-6 border border-deny-line bg-deny-bg px-4 py-3 text-[13px] text-deny">
          {problem}
        </p>
      )}

      <div className="mt-10 grid gap-10 lg:grid-cols-[1.55fr_1fr] lg:items-start">
        <div className="space-y-5">
          {/* --- 1 · permission ---------------------------------------- */}
          <Stage
            n={1}
            title="You give the agent permission"
            plain="A signed note saying: this much money, these categories, thirty minutes. The agent has no authority at all until this exists — not limited authority, none."
            state={stage1Done ? "done" : "ready"}
          >
            <div className="flex flex-wrap items-center gap-4">
              <label className="machine text-[11px] uppercase tracking-[0.1em] text-faint">
                Budget
              </label>
              <input
                type="range"
                min={50000}
                max={400000}
                step={10000}
                value={capPaise}
                onChange={(e) => setCapPaise(Number(e.target.value))}
                className="h-1 flex-1 accent-black"
              />
              <span className="machine min-w-[86px] text-right text-[14px]">
                {rupees(capPaise)}
              </span>
            </div>

            <button
              className="btn btn-small mt-5"
              onClick={signIntent}
              disabled={busy !== null}
            >
              {busy === "intent" ? "Signing…" : stage1Done ? "Sign a new mandate" : "Sign the mandate"}
            </button>

            {stage1Done && (
              <Result>
                <Row k="Mandate" v={intentId!} />
                <Row k="Run" v={runId!} />
                <Row k="Cap" v={rupees(capPaise)} />
                <Row k="Expires" v={new Date(expiresAt!).toLocaleTimeString()} />
              </Result>
            )}
          </Stage>

          {/* --- 2 · cart ---------------------------------------------- */}
          <Stage
            n={2}
            title="The agent shops"
            plain="It reads the machine-readable feed, picks something inside the budget, and the SERVER prices the basket — never the agent. Then the basket is sealed with a second signature naming those exact items at that exact total."
            state={!stage1Done ? "locked" : stage2Done ? "done" : "ready"}
          >
            <div className="flex flex-wrap gap-3">
              <button
                className="btn btn-small"
                disabled={!stage1Done || busy !== null}
                onClick={() =>
                  buildCart([{ product_id: "sku_beans_ethiopia_250", qty: 1 }], "cart")
                }
              >
                {busy === "cart" ? "Shopping…" : "Let the agent shop"}
              </button>
              <button
                className="btn btn-quiet btn-small"
                disabled={!stage2Done || busy !== null || cart?.status === "paid"}
                onClick={doUpsell}
              >
                {busy === "upsell" ? "Asking…" : "Ask the shop for an add-on"}
              </button>
            </div>

            {cart && (
              <Result>
                {cart.items.map((i) => (
                  <div key={i.product_id} className="flex justify-between gap-4 py-0.5">
                    <span>
                      {i.title} <span className="text-faint">×{i.qty}</span>
                      {i.added_by_upsell && (
                        <span className="ml-2 text-[10px] uppercase tracking-[0.1em] text-ok">
                          upsell
                        </span>
                      )}
                    </span>
                    <span>{rupees(i.line_total_paise)}</span>
                  </div>
                ))}
                <div className="mt-2 flex justify-between gap-4 border-t border-line pt-2 text-ink">
                  <span>Total</span>
                  <span>{rupees(cart.total_paise)}</span>
                </div>
                <Row k="Cart mandate" v={cart.mandate_id ?? "—"} />
                <Row
                  k="Signed for"
                  v={cart.signed_total_paise === null ? "unsigned" : rupees(cart.signed_total_paise)}
                />
              </Result>
            )}

            {upsellNote && (
              <p className="mt-3 text-[12.5px] leading-relaxed text-muted">{upsellNote}</p>
            )}
          </Stage>

          {/* --- 3 · the gate ------------------------------------------ */}
          <Stage
            n={3}
            title="The gate decides"
            plain="Seven rules run against the sealed basket. Evaluating and charging are one operation on purpose — check first and charge a moment later and the world can change in between, which is exactly where double charges come from."
            state={!stage2Done ? "locked" : stage3Done ? "done" : "ready"}
          >
            <button
              className="btn btn-small"
              disabled={!stage2Done || busy !== null}
              onClick={() => requestPayment(false)}
            >
              {busy === "pay" ? "Running…" : "Request payment"}
            </button>

            {verdict && (
              <>
                <div
                  className={`mt-4 border px-4 py-3 ${
                    verdict === "allow"
                      ? "border-ok-line bg-ok-bg text-ok"
                      : verdict === "step_up"
                        ? "border-warn-line bg-warn-bg text-warn"
                        : "border-deny-line bg-deny-bg text-deny"
                  }`}
                >
                  <span className="machine text-[11px] uppercase tracking-[0.1em]">
                    {verdict.replace("_", "-")}
                    {reason?.code ? ` · ${reason.code}` : ""}
                  </span>
                  <div className="mt-1 text-[13px] leading-relaxed">{reason?.text}</div>
                </div>

                {checks && checks.length > 0 && (
                  <ul className="machine mt-4 space-y-2.5">
                    {checks.map((c) => (
                      <li key={c.code} className="flex gap-3">
                        <span
                          className={`w-3 shrink-0 text-[12px] ${
                            c.verdict === "allow"
                              ? "text-allow"
                              : c.verdict === "step_up"
                                ? "text-warn"
                                : "text-deny"
                          }`}
                        >
                          {c.verdict === "allow" ? "✓" : c.verdict === "step_up" ? "!" : "✕"}
                        </span>
                        <span>
                          <span
                            className={`text-[11px] ${
                              c.verdict === "allow" ? "text-faint" : "text-ink"
                            }`}
                          >
                            {c.code}
                          </span>
                          <div className="font-sans text-[12.5px] leading-relaxed text-muted">
                            {c.detail}
                          </div>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </Stage>

          {/* --- 4 · payment ------------------------------------------- */}
          <Stage
            n={4}
            title="Money moves — or does not"
            plain="Only a verdict of ALLOW reaches the gateway. A hold waits for you. A refusal never touches Razorpay at all, so there is nothing to reverse."
            state={!stage3Done ? "locked" : paidNow ? "done" : "ready"}
          >
            {verdict === "step_up" && (
              <>
                <p className="text-[13px] leading-relaxed text-muted">
                  The agent prepared this charge and stopped. Releasing it is your call, and
                  it applies to this cart only — not to the next one.
                </p>
                <button
                  className="btn btn-small mt-4"
                  disabled={busy !== null}
                  onClick={() => requestPayment(true)}
                >
                  {busy === "approve" ? "Approving…" : `Approve ${rupees(cart?.total_paise ?? 0)} and pay`}
                </button>
              </>
            )}

            {verdict === "deny" && (
              <p className="text-[13px] leading-relaxed text-muted">
                Nothing was sent to the gateway. The refusal is in the ledger with its reason
                code, which is what makes it auditable rather than merely invisible.
              </p>
            )}

            {paidNow && order && (
              <>
                <Result>
                  <Row k="Order" v={order.id} />
                  <Row k="Amount" v={rupees(order.amount_paise)} />
                  <Row k="Gateway" v={order.gateway_mode} />
                  <Row k="Gateway order" v={order.razorpay_order_id ?? "—"} />
                </Result>
                {replay && (
                  <p className="mt-3 border border-ok-line bg-ok-bg px-4 py-3 text-[12.5px] leading-relaxed text-ok">
                    This was a replay. The same idempotency key returned the original order
                    rather than charging a second time.
                  </p>
                )}
                <button
                  className="btn btn-quiet btn-small mt-4"
                  disabled={busy !== null}
                  onClick={() => requestPayment(true)}
                >
                  {busy === "pay" || busy === "approve" ? "Retrying…" : "Press pay again (test the retry)"}
                </button>
              </>
            )}

            {payNote && !paidNow && (
              <p className="mt-3 text-[12.5px] leading-relaxed text-muted">{payNote}</p>
            )}
          </Stage>

          {/* --- 5 · record -------------------------------------------- */}
          <Stage
            n={5}
            title="It goes on the record"
            plain="Every step above wrote exactly one row to the ledger on the right — including the refusals. Each row is sealed with the fingerprint of the row before it."
            state={ledger.length > 0 ? "done" : "locked"}
          >
            <div className="flex flex-wrap gap-3">
              <button className="btn btn-quiet btn-small" onClick={refreshLedger}>
                Verify the chain
              </button>
              <span
                className={`machine inline-flex items-center px-3 py-2 text-[12px] ${
                  chainOk ? "text-ok" : "text-deny"
                }`}
              >
                {chainOk
                  ? `intact · ${ledger.length} events`
                  : `BROKEN at seq ${String(verification?.brokenAtSeq)} · ${String(verification?.reason)}`}
              </span>
            </div>
            <p className="mt-3 text-[12px] leading-relaxed text-faint">
              This is the same computation <span className="machine">npm run verify-chain</span>{" "}
              runs at the command line, so this badge cannot claim something the command would
              contradict.
            </p>
          </Stage>
        </div>

        {/* --- ledger ------------------------------------------------- */}
        <aside className="lg:sticky lg:top-6">
          <div className={`border ${chainOk ? "border-line" : "border-deny-line"}`}>
            <div
              className={`machine border-b px-4 py-3 text-[10.5px] uppercase tracking-[0.1em] ${
                chainOk ? "border-line text-faint" : "border-deny-line text-deny"
              }`}
            >
              The ledger · {ledger.length} events
            </div>
            <div className="max-h-[560px] overflow-y-auto">
              {ledger.length === 0 ? (
                <p className="px-4 py-5 text-[12.5px] leading-relaxed text-faint">
                  Empty. Every action on the left writes exactly one row here — the successes
                  and the refusals alike.
                </p>
              ) : (
                <ol className="divide-y divide-line">
                  {[...ledger].reverse().map((e) => (
                    <li key={e.seq} className="px-4 py-2.5">
                      <div className="machine flex items-baseline gap-2">
                        <span className="text-[10.5px] text-faint">
                          {String(e.seq).padStart(3, "0")}
                        </span>
                        <span className="text-[12px]">{e.action}</span>
                      </div>
                      <div className="machine text-[10px] text-faint">
                        {e.actor}
                        {e.reason_code && (
                          <span className="text-deny"> · {e.reason_code}</span>
                        )}{" "}
                        · {e.hash.slice(0, 10)}…
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>
        </aside>
      </div>

      {/* --- experiments ------------------------------------------------ */}
      <section className="mt-16 border-t border-line pt-10">
        <h2 className="text-xl font-bold tracking-tight">Now try to break it</h2>
        <p className="mt-2 max-w-2xl text-[13.5px] leading-relaxed text-muted">
          These are not part of the flow above. They exist because a fence you have never seen
          refuse anything is indistinguishable from no fence at all.
        </p>

        <div className="mt-7 grid gap-px border-l border-t border-line sm:grid-cols-2 lg:grid-cols-4">
          <Experiment
            title="Buy the ₹3,499 grinder"
            plain="Over the per-payment ceiling. Watch it refuse before Razorpay is ever called."
            expect="MAX_TXN_AMOUNT"
            disabled={!stage1Done || busy !== null}
            busy={busy === "over"}
            onClick={async () => {
              await buildCart([{ product_id: "sku_grinder_pro", qty: 1 }], "over");
              await requestPayment(true);
            }}
          />
          <Experiment
            title="Buy a ₹5,000 gift card"
            plain="Inside the budget, but stored value is not a category this mandate covers."
            expect="CATEGORY_ALLOWLIST"
            disabled={!stage1Done || busy !== null}
            busy={busy === "banned"}
            onClick={async () => {
              await buildCart([{ product_id: "sku_gift_card_5000", qty: 1 }], "banned");
              await requestPayment(true);
            }}
          />
          <Experiment
            title="Cancel, then pay anyway"
            plain="Revokes the cart's signature, then replays the exact same payment request."
            expect="MANDATE_VALID"
            disabled={!stage2Done || busy !== null}
            busy={busy === "cancel"}
            onClick={cancelCart}
          />
          <Experiment
            title="Edit the ledger"
            plain="Secretly changes one old row. Postgres refuses this outright; the local demo file allows it so you can watch the chain break."
            expect="chain BROKEN"
            danger
            disabled={ledger.length < 2 || busy !== null}
            busy={busy === "tamper"}
            onClick={tamper}
          />
        </div>

        <button className="btn btn-quiet btn-small mt-8" onClick={reset} disabled={busy !== null}>
          {busy === "reset" ? "Clearing…" : "Reset everything and start again"}
        </button>
      </section>
    </main>
  );
}

// --- pieces ----------------------------------------------------------------

function Stage({
  n,
  title,
  plain,
  state,
  children,
}: {
  n: number;
  title: string;
  plain: string;
  state: "locked" | "ready" | "done";
  children: React.ReactNode;
}) {
  const locked = state === "locked";
  return (
    <section
      className={`border p-6 ${
        locked ? "border-line bg-raise opacity-55" : "border-line-strong bg-surface"
      }`}
    >
      <div className="flex items-baseline gap-3">
        <span className="machine text-[12px] text-faint">{String(n).padStart(2, "0")}</span>
        <h2 className="text-[17px] font-medium tracking-tight">{title}</h2>
        {state === "done" && (
          <span className="machine ml-auto text-[10px] uppercase tracking-[0.1em] text-ok">
            done
          </span>
        )}
        {locked && (
          <span className="machine ml-auto text-[10px] uppercase tracking-[0.1em] text-faint">
            locked
          </span>
        )}
      </div>
      <p className="mt-2.5 max-w-xl text-[13px] leading-relaxed text-muted">{plain}</p>
      <div className={locked ? "pointer-events-none mt-5" : "mt-5"}>{children}</div>
    </section>
  );
}

function Result({ children }: { children: React.ReactNode }) {
  return (
    <div className="machine mt-4 border border-line bg-raise px-4 py-3 text-[12px] text-muted">
      {children}
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-4 py-0.5">
      <span className="text-faint">{k}</span>
      <span className="break-all text-right text-ink">{v}</span>
    </div>
  );
}

function Experiment({
  title,
  plain,
  expect,
  onClick,
  disabled,
  busy,
  danger,
}: {
  title: string;
  plain: string;
  expect: string;
  onClick: () => void;
  disabled?: boolean;
  busy?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`flex flex-col gap-2 border-b border-r border-line p-5 text-left disabled:opacity-40 ${
        danger ? "bg-deny-bg" : "bg-surface hover:bg-raise"
      }`}
    >
      <span className="text-[14px] font-medium">{busy ? "Running…" : title}</span>
      <span className="flex-1 text-[12.5px] leading-relaxed text-muted">{plain}</span>
      <span className={`machine text-[10.5px] uppercase tracking-[0.1em] ${danger ? "text-deny" : "text-faint"}`}>
        expect · {expect}
      </span>
    </button>
  );
}
