"use client";

/**
 * The agent console.
 *
 * Second rebuild, and the first one that is honest about what this project is.
 *
 * Version one was eleven buttons. Version two was five stages you clicked
 * through in order. Both had the same defect, and it took being told to see it:
 * if a person has to press a button at every step, there is no agent. There is
 * a checkout wizard with unusual labels.
 *
 * So this screen has exactly one action: set up a standing order. What to buy,
 * how often, and the two limits. After that the human is done. The scheduler
 * runs on the server, signs a fresh mandate per run, shops, faces the policy
 * engine, and pays or is refused — with the tab closed, if you like.
 *
 * The one time it comes back to you is when a run trips STEP_UP_REQUIRED. That
 * is not a gap in the automation, it is the product.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { PRODUCTS } from "@/lib/catalog";
import { POLICY } from "@/lib/policy";
import { rupees } from "@/lib/money";
import { explainRefusal } from "@/lib/explain";
import { ProductArt } from "@/components/ProductArt";
import { Assistant } from "@/components/Assistant";

// ---------------------------------------------------------------------------

interface AgentRun {
  id: string;
  run_id: string;
  at: string;
  outcome: "paid" | "held" | "refused" | "error";
  reason_code: string | null;
  reason: string;
  amount_paise: number;
  order_id: string | null;
  items: { title: string; qty: number }[];
}

interface StandingOrder {
  id: string;
  label: string;
  items: { product_id: string; qty: number }[];
  per_run_cap_paise: number;
  total_cap_paise: number;
  spent_paise: number;
  interval_seconds: number;
  next_run_at: string;
  status: "active" | "paused" | "awaiting_approval" | "completed" | "cancelled";
  allow_upsell: boolean;
  runs: AgentRun[];
}

interface LedgerRow {
  seq: number;
  actor: string;
  action: string;
  reason_code: string | null;
  hash: string;
}

const INTERVALS = [
  { label: "every 30 seconds", seconds: 30, note: "demo speed — watch it work" },
  { label: "every 2 minutes", seconds: 120, note: "demo speed" },
  { label: "every week", seconds: 604800, note: "a real reorder cadence" },
  { label: "every month", seconds: 2592000, note: "a real reorder cadence" },
];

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
  const [orders, setOrders] = useState<StandingOrder[]>([]);
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [chainOk, setChainOk] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  // form state
  const [picked, setPicked] = useState<Record<string, number>>({
    sku_beans_ethiopia_250: 1,
  });
  const [intervalSeconds, setIntervalSeconds] = useState(30);
  const [perRunCap, setPerRunCap] = useState(200000);
  const [totalCap, setTotalCap] = useState(600000);
  const [allowUpsell, setAllowUpsell] = useState(true);
  const [startNow, setStartNow] = useState(true);

  const refresh = useCallback(async () => {
    // Poke the scheduler as well as reading it.
    //
    // On a long-lived server the in-process interval does this by itself and
    // this call is a harmless no-op. On serverless there is no interval — a
    // function only exists for the length of one request — so without this the
    // agent would never advance while someone was watching it, which is the one
    // moment a demo cannot afford to look dead.
    //
    // Safe to call concurrently with the cron: runOnce() holds a per-order
    // in-flight lock.
    const [agent, led] = await Promise.all([
      call("/api/agent/tick", {}).then(() => call("/api/agent/standing-order")),
      call("/api/ledger"),
    ]);
    setOrders(agent.standing_orders ?? []);
    setLedger(led.events ?? []);
    setChainOk(led.verification?.ok !== false);
    setLoaded(true);
  }, []);

  // Poll, because the interesting things happen on the server without us.
  useEffect(() => {
    void refresh();
    const poll = setInterval(() => void refresh(), 2000);
    const clock = setInterval(() => setTick((t) => t + 1), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(clock);
    };
  }, [refresh]);

  const act = async (id: string, action: string, name: string) => {
    setBusy(name);
    setProblem(null);
    try {
      const data = await call(`/api/agent/standing-order/${id}`, { action });
      if (!data.ok) setProblem(data.error);
    } finally {
      await refresh();
      setBusy(null);
    }
  };

  const start = async () => {
    setBusy("start");
    setProblem(null);
    try {
      const data = await call("/api/agent/standing-order", {
        items: Object.entries(picked).map(([product_id, qty]) => ({ product_id, qty })),
        per_run_cap_paise: perRunCap,
        total_cap_paise: totalCap,
        interval_seconds: intervalSeconds,
        allow_upsell: allowUpsell,
        start_now: startNow,
      });
      if (!data.ok) setProblem(data.error ?? "Could not start the agent.");
    } finally {
      await refresh();
      setBusy(null);
    }
  };

  const basketTotal = useMemo(
    () =>
      Object.entries(picked).reduce((sum, [id, qty]) => {
        const p = PRODUCTS.find((x) => x.id === id);
        return sum + (p ? p.price_paise * qty : 0);
      }, 0),
    [picked],
  );

  const live = orders.filter((o) => o.status !== "cancelled");

  return (
    <main className="mx-auto max-w-6xl px-6 py-12">
      <div className="machine text-[11px] uppercase tracking-[0.14em] text-faint">
        Agent console · Razorpay test mode · no live credentials
      </div>
      <h1 className="mt-3 text-3xl font-bold tracking-tight">Let the agent do the buying</h1>
      <p className="mt-3 max-w-2xl text-[14.5px] leading-relaxed text-muted">
        Tell it what to buy, how often, and the most it may ever spend. Then close this tab.
        The agent runs on the server on its own schedule — signing a fresh permission for
        each run, facing the policy engine, and paying or being refused without you.
        <br />
        <br />
        It comes back to you in one situation only: when a run is over your approval
        threshold and the rules say a person should decide.
      </p>

      {problem && (
        <p className="mt-6 border border-deny-line bg-deny-bg px-4 py-3 text-[13px] text-deny">
          {problem}
        </p>
      )}

      <div className="mt-10 grid gap-10 lg:grid-cols-[1.55fr_1fr] lg:items-start">
        <div className="space-y-8">
          <Assistant onCreated={refresh} />

          {/* ---------------- setup by hand ---------------- */}
          <section className="border border-line p-6">
            <h2 className="text-[17px] font-medium tracking-tight">Or set it up by hand</h2>
            <p className="mt-2 text-[13px] leading-relaxed text-muted">
              The same thing the assistant produces, filled in yourself. Everything after this
              is the agent&rsquo;s.
            </p>

            {/* what */}
            <div className="mt-7">
              <div className="machine text-[10.5px] uppercase tracking-[0.1em] text-faint">
                1 · What should it buy, each time?
              </div>
              <div className="mt-3 grid gap-px border-l border-t border-line sm:grid-cols-2">
                {PRODUCTS.map((p) => {
                  const qty = picked[p.id] ?? 0;
                  const categoryOk = POLICY.CATEGORY_ALLOWLIST.allowed.includes(p.category);
                  const overCap = p.price_paise > POLICY.MAX_TXN_AMOUNT.limit_paise;
                  return (
                    <label
                      key={p.id}
                      className={`flex cursor-pointer items-center gap-3 border-b border-r border-line p-3 ${
                        qty > 0 ? "bg-raise" : "bg-surface"
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="accent-black"
                        checked={qty > 0}
                        onChange={(e) =>
                          setPicked((prev) => {
                            const next = { ...prev };
                            if (e.target.checked) next[p.id] = 1;
                            else delete next[p.id];
                            return next;
                          })
                        }
                      />
                      <ProductArt productId={p.id} title={p.title} size={34} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px]">{p.title}</span>
                        <span className="machine block text-[11px] text-faint">
                          {rupees(p.price_paise)}
                          {!categoryOk && <span className="text-deny"> · blocked category</span>}
                          {categoryOk && overCap && <span className="text-deny"> · over cap</span>}
                        </span>
                      </span>
                      {qty > 0 && (
                        <span
                          className="machine flex items-center border border-line"
                          onClick={(e) => e.preventDefault()}
                        >
                          <button
                            type="button"
                            className="px-2 py-1 text-[13px] hover:bg-raise"
                            onClick={() =>
                              setPicked((prev) => ({ ...prev, [p.id]: Math.max(1, qty - 1) }))
                            }
                          >
                            −
                          </button>
                          <span className="min-w-[24px] text-center text-[12px]">{qty}</span>
                          <button
                            type="button"
                            className="px-2 py-1 text-[13px] hover:bg-raise"
                            onClick={() =>
                              setPicked((prev) => ({ ...prev, [p.id]: Math.min(20, qty + 1) }))
                            }
                          >
                            +
                          </button>
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
              <p className="machine mt-2 text-[11.5px] text-faint">
                basket · {rupees(basketTotal)} per run
                {basketTotal > perRunCap && (
                  <span className="text-deny">
                    {" "}
                    · over your per-run limit, so every run will be refused. That is allowed
                    on purpose — try it.
                  </span>
                )}
              </p>
            </div>

            {/* how often */}
            <div className="mt-8">
              <div className="machine text-[10.5px] uppercase tracking-[0.1em] text-faint">
                2 · How often?
              </div>
              <div className="mt-3 grid gap-px border-l border-t border-line sm:grid-cols-4">
                {INTERVALS.map((i) => (
                  <button
                    key={i.seconds}
                    type="button"
                    onClick={() => setIntervalSeconds(i.seconds)}
                    className={`border-b border-r border-line p-3 text-left ${
                      intervalSeconds === i.seconds ? "bg-ink text-white" : "bg-surface"
                    }`}
                  >
                    <span className="block text-[13px]">{i.label}</span>
                    <span className="machine mt-1 block text-[10.5px] opacity-70">{i.note}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* limits */}
            <div className="mt-8">
              <div className="machine text-[10.5px] uppercase tracking-[0.1em] text-faint">
                3 · The limits it can never cross
              </div>

              <div className="mt-4 space-y-5">
                <div>
                  <div className="flex items-baseline justify-between">
                    <label className="text-[13px]">Most it may spend in one run</label>
                    <span className="machine text-[14px]">{rupees(perRunCap)}</span>
                  </div>
                  <input
                    type="range"
                    min={50000}
                    max={400000}
                    step={10000}
                    value={perRunCap}
                    onChange={(e) => setPerRunCap(Number(e.target.value))}
                    className="mt-2 h-1 w-full accent-black"
                  />
                  <p className="mt-1.5 text-[11.5px] leading-relaxed text-faint">
                    Anything above {rupees(POLICY.STEP_UP_REQUIRED.threshold_paise)} stops and
                    waits for you, even inside this limit.
                  </p>
                </div>

                <div>
                  <div className="flex items-baseline justify-between">
                    <label className="text-[13px]">Stop completely after spending</label>
                    <span className="machine text-[14px]">{rupees(totalCap)}</span>
                  </div>
                  <input
                    type="range"
                    min={100000}
                    max={2000000}
                    step={50000}
                    value={totalCap}
                    onChange={(e) => setTotalCap(Number(e.target.value))}
                    className="mt-2 h-1 w-full accent-black"
                  />
                  <p className="mt-1.5 text-[11.5px] leading-relaxed text-faint">
                    A hard stop across every run. When it is reached the standing order ends
                    itself — it does not ask for more.
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-7 space-y-2.5">
              <label className="flex items-center gap-3 text-[13px]">
                <input
                  type="checkbox"
                  className="accent-black"
                  checked={allowUpsell}
                  onChange={(e) => setAllowUpsell(e.target.checked)}
                />
                Let the shop suggest one add-on per run
              </label>
              <label className="flex items-center gap-3 text-[13px]">
                <input
                  type="checkbox"
                  className="accent-black"
                  checked={startNow}
                  onChange={(e) => setStartNow(e.target.checked)}
                />
                Run the first one immediately
              </label>
            </div>

            <button
              className="btn mt-7 w-full"
              disabled={Object.keys(picked).length === 0 || busy !== null}
              onClick={start}
            >
              {busy === "start" ? "Starting…" : "Start the agent"}
            </button>
          </section>

          {/* ---------------- live standing orders ---------------- */}
          {loaded && live.length === 0 && (
            <p className="text-[13px] leading-relaxed text-faint">
              Nothing running yet. Once you start one, this is where you watch it work — and
              you will not have to press anything again unless it asks.
            </p>
          )}

          {live.map((so) => (
            <StandingOrderCard
              key={so.id}
              so={so}
              tick={tick}
              busy={busy}
              onAct={(action, name) => act(so.id, action, name)}
            />
          ))}
        </div>

        {/* ---------------- ledger ---------------- */}
        <aside className="lg:sticky lg:top-6 space-y-6">
          <div className={`border ${chainOk ? "border-line" : "border-deny-line"}`}>
            <div
              className={`machine flex items-center justify-between border-b px-4 py-3 text-[10.5px] uppercase tracking-[0.1em] ${
                chainOk ? "border-line text-faint" : "border-deny-line text-deny"
              }`}
            >
              <span>The ledger · {ledger.length}</span>
              <span className={chainOk ? "text-ok" : "text-deny"}>
                {chainOk ? "intact" : "BROKEN"}
              </span>
            </div>
            <div className="max-h-[520px] overflow-y-auto">
              {ledger.length === 0 ? (
                <p className="px-4 py-5 text-[12.5px] leading-relaxed text-faint">
                  Empty. Every action the agent takes writes exactly one row here — the
                  purchases and the refusals alike.
                </p>
              ) : (
                <ol className="divide-y divide-line">
                  {[...ledger].reverse().map((e) => (
                    <li key={e.seq} className="px-4 py-2">
                      <div className="machine flex items-baseline gap-2">
                        <span className="text-[10.5px] text-faint">
                          {String(e.seq).padStart(3, "0")}
                        </span>
                        <span className="text-[11.5px]">{e.action}</span>
                      </div>
                      <div className="machine text-[10px] text-faint">
                        {e.actor}
                        {e.reason_code && <span className="text-deny"> · {e.reason_code}</span>}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>

          <div className="border border-line p-5">
            <h3 className="machine text-[10.5px] uppercase tracking-[0.1em] text-faint">
              What each run does, without you
            </h3>
            <ol className="mt-3 space-y-2.5 text-[12.5px] leading-relaxed text-muted">
              {[
                "Signs a fresh permission for this run only — capped, and expiring in 30 minutes.",
                "Reads the catalog and builds the basket. The server prices it; the agent never sends a price.",
                "Asks the shop for one add-on, if you allowed it, then re-signs the basket.",
                "Faces the policy engine: seven rules, one verdict, a reason code either way.",
                "Pays — or is refused before Razorpay is ever called — and writes the outcome to the ledger.",
              ].map((s, i) => (
                <li key={i} className="flex gap-3">
                  <span className="machine text-[11px] text-faint">{i + 1}</span>
                  <span>{s}</span>
                </li>
              ))}
            </ol>
            <p className="mt-4 border-t border-line pt-3 text-[11.5px] leading-relaxed text-faint">
              Want to see the individual steps by hand?{" "}
              <Link href="/console/manual" className="underline">
                The manual walkthrough
              </Link>{" "}
              still exists — it is a debugging tool, not the product.
            </p>
          </div>
        </aside>
      </div>
    </main>
  );
}

// ---------------------------------------------------------------------------

function StandingOrderCard({
  so,
  tick,
  busy,
  onAct,
}: {
  so: StandingOrder;
  tick: number;
  busy: string | null;
  onAct: (action: string, name: string) => void;
}) {
  void tick; // re-render every second so the countdown moves

  const held = so.runs.find((r) => r.outcome === "held");
  const secondsToNext = Math.max(
    0,
    Math.round((new Date(so.next_run_at).getTime() - Date.now()) / 1000),
  );
  const pct = Math.min(100, Math.round((so.spent_paise / so.total_cap_paise) * 100));

  return (
    <section className="border border-line-strong">
      <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-line px-6 py-4">
        <div>
          <h2 className="text-[17px] font-medium tracking-tight">{so.label}</h2>
          <div className="machine mt-1 text-[11.5px] text-faint">
            {so.id} · every{" "}
            {so.interval_seconds < 3600
              ? `${so.interval_seconds}s`
              : `${Math.round(so.interval_seconds / 86400)}d`}
          </div>
        </div>
        <StatusPill status={so.status} />
      </div>

      {/* held run — the one moment it needs you */}
      {held && so.status === "awaiting_approval" && (
        <div className="border-b border-warn-line bg-warn-bg px-6 py-5">
          <div className="machine text-[10.5px] uppercase tracking-[0.1em] text-warn">
            {held.reason_code} · waiting for you
          </div>
          <p className="mt-2 text-[14px] leading-relaxed text-warn">
            {explainRefusal(held.reason_code, held.reason)}
          </p>
          <p className="mt-2 text-[12.5px] leading-relaxed text-warn">
            The agent prepared this charge and stopped. Nothing was sent to the gateway, and
            it will not buy anything else until you answer. Approving covers this run only.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <button
              className="btn btn-small"
              disabled={busy !== null}
              onClick={() => onAct("approve", "approve")}
            >
              {busy === "approve" ? "Approving…" : `Approve ${rupees(held.amount_paise)}`}
            </button>
            <button
              className="btn btn-quiet btn-small"
              disabled={busy !== null}
              onClick={() => onAct("decline", "decline")}
            >
              Decline
            </button>
          </div>
        </div>
      )}

      {/* budget + next run */}
      <div className="grid gap-px border-b border-line bg-line sm:grid-cols-3">
        <Stat k="Spent" v={rupees(so.spent_paise)} note={`of ${rupees(so.total_cap_paise)} total`}>
          <div className="mt-2 h-1 w-full bg-line">
            <div className="h-1 bg-ink" style={{ width: `${pct}%` }} />
          </div>
        </Stat>
        <Stat
          k="Per run"
          v={rupees(so.per_run_cap_paise)}
          note={`holds for you above ${rupees(POLICY.STEP_UP_REQUIRED.threshold_paise)}`}
        />
        <Stat
          k="Next run"
          v={
            so.status === "active"
              ? secondsToNext > 90
                ? `in ${Math.round(secondsToNext / 60)} min`
                : `in ${secondsToNext}s`
              : "—"
          }
          note={so.status === "active" ? "on the server, tab or no tab" : so.status}
        />
      </div>

      {/* run feed */}
      <div>
        <div className="machine flex items-center justify-between border-b border-line px-6 py-3 text-[10.5px] uppercase tracking-[0.1em] text-faint">
          <span>Runs · newest first</span>
          <span>{so.runs.length}</span>
        </div>
        {so.runs.length === 0 ? (
          <p className="px-6 py-5 text-[12.5px] text-faint">
            No runs yet. The first one fires in {secondsToNext}s.
          </p>
        ) : (
          <ol className="divide-y divide-line">
            {so.runs.map((r) => (
              <li key={r.id} className="px-6 py-4">
                <div className="flex flex-wrap items-baseline justify-between gap-3">
                  <span className="flex items-baseline gap-3">
                    <OutcomePill outcome={r.outcome} />
                    <span className="machine text-[11px] text-faint">
                      {new Date(r.at).toLocaleTimeString()}
                    </span>
                  </span>
                  <span className="machine text-[13px]">
                    {r.outcome === "paid" ? rupees(r.amount_paise) : "—"}
                  </span>
                </div>

                {r.items.length > 0 && (
                  <p className="mt-2 text-[12.5px] text-muted">
                    {r.items.map((i) => `${i.title} ×${i.qty}`).join(", ")}
                  </p>
                )}

                {r.outcome === "paid" ? (
                  <p className="mt-1.5 text-[12px] leading-relaxed text-faint">{r.reason}</p>
                ) : (
                  <p
                    className={`mt-1.5 text-[12.5px] leading-relaxed ${
                      r.outcome === "held" ? "text-warn" : "text-deny"
                    }`}
                  >
                    {explainRefusal(r.reason_code, r.reason)}
                    {r.reason_code && (
                      <span className="machine ml-1 text-[10.5px] text-faint">
                        [{r.reason_code}]
                      </span>
                    )}
                  </p>
                )}

                {r.order_id && (
                  <Link
                    href={`/checkout/success/${r.order_id}`}
                    className="machine mt-2 inline-block text-[11px] text-faint underline hover:text-ink"
                  >
                    receipt {r.order_id}
                  </Link>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>

      {/* controls */}
      <div className="flex flex-wrap gap-3 border-t border-line px-6 py-4">
        {so.status === "active" && (
          <button
            className="btn btn-quiet btn-small"
            disabled={busy !== null}
            onClick={() => onAct("pause", "pause")}
          >
            Pause
          </button>
        )}
        {so.status === "paused" && (
          <button
            className="btn btn-small"
            disabled={busy !== null}
            onClick={() => onAct("resume", "resume")}
          >
            Resume
          </button>
        )}
        <button
          className="btn btn-quiet btn-small"
          disabled={busy !== null || so.status === "awaiting_approval"}
          onClick={() => onAct("run_now", "run_now")}
        >
          {busy === "run_now" ? "Running…" : "Run one now"}
        </button>
        <button
          className="btn btn-quiet btn-small"
          disabled={busy !== null}
          onClick={() => onAct("cancel", "cancel")}
        >
          Cancel this standing order
        </button>
      </div>
    </section>
  );
}

function Stat({
  k,
  v,
  note,
  children,
}: {
  k: string;
  v: string;
  note: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="bg-surface px-6 py-4">
      <div className="machine text-[10px] uppercase tracking-[0.1em] text-faint">{k}</div>
      <div className="machine mt-1.5 text-[18px]">{v}</div>
      <div className="mt-1 text-[11px] leading-relaxed text-faint">{note}</div>
      {children}
    </div>
  );
}

function StatusPill({ status }: { status: StandingOrder["status"] }) {
  const map: Record<StandingOrder["status"], string> = {
    active: "border-ok-line bg-ok-bg text-ok",
    awaiting_approval: "border-warn-line bg-warn-bg text-warn",
    paused: "border-line bg-raise text-muted",
    completed: "border-line bg-raise text-muted",
    cancelled: "border-line bg-raise text-faint",
  };
  const label: Record<StandingOrder["status"], string> = {
    active: "running",
    awaiting_approval: "waiting for you",
    paused: "paused",
    completed: "finished — budget spent",
    cancelled: "cancelled",
  };
  return (
    <span className={`machine border px-3 py-1.5 text-[10.5px] uppercase tracking-[0.1em] ${map[status]}`}>
      {label[status]}
    </span>
  );
}

function OutcomePill({ outcome }: { outcome: AgentRun["outcome"] }) {
  const map: Record<AgentRun["outcome"], string> = {
    paid: "text-ok",
    held: "text-warn",
    refused: "text-deny",
    error: "text-deny",
  };
  const label: Record<AgentRun["outcome"], string> = {
    paid: "bought",
    held: "held for you",
    refused: "refused",
    error: "error",
  };
  return (
    <span className={`machine text-[11px] uppercase tracking-[0.1em] ${map[outcome]}`}>
      {label[outcome]}
    </span>
  );
}
