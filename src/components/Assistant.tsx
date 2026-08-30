"use client";

/**
 * The shopping assistant.
 *
 * Type a sentence, get a proposal, look at it, confirm it. The confirm step is
 * not politeness — it is the only place a person sees what the model decided
 * before anything recurring starts spending their money.
 *
 * The panel always says which planner produced the proposal. When no model key
 * is configured it falls back to keyword matching and says so, because a demo
 * that quietly degrades into string matching while claiming to be AI is exactly
 * the kind of thing this project is arguing against.
 */

import { useState } from "react";
import { rupees } from "@/lib/money";

interface ResolvedItem {
  product_id: string;
  title: string;
  qty: number;
  line_total_paise: number;
}

interface Plan {
  items: { product_id: string; qty: number }[];
  interval_seconds: number;
  per_run_cap_paise: number;
  total_cap_paise: number;
  allow_upsell: boolean;
  reply: string;
}

interface Proposal {
  planner: "model" | "rule-based";
  model: string | null;
  model_configured: boolean;
  model_error: string | null;
  warnings: string[];
  plan: Plan;
  resolved_items: ResolvedItem[];
}

const EXAMPLES = [
  "Light roast coffee and filter papers every week, under ₹1,200 a time",
  "Reorder the Coorg blend monthly, stop after ₹5,000 total",
  "Buy me a ₹5,000 gift card every week",
];

function cadence(seconds: number): string {
  if (seconds <= 60) return "every 30 seconds";
  if (seconds <= 300) return "every 2 minutes";
  if (seconds <= 604800) return "every week";
  return "every month";
}

export function Assistant({ onCreated }: { onCreated: () => void }) {
  const [message, setMessage] = useState("");
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [busy, setBusy] = useState<"plan" | "confirm" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function ask(text: string) {
    setBusy("plan");
    setError(null);
    setProposal(null);
    try {
      const res = await fetch("/api/assistant/plan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: text }),
      });
      const data = await res.json();
      if (!data.ok) setError(data.error ?? "Could not read that.");
      else setProposal(data);
    } catch {
      setError("Could not reach the assistant.");
    } finally {
      setBusy(null);
    }
  }

  async function confirm() {
    if (!proposal) return;
    setBusy("confirm");
    try {
      const res = await fetch("/api/agent/standing-order", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          items: proposal.plan.items,
          per_run_cap_paise: proposal.plan.per_run_cap_paise,
          total_cap_paise: proposal.plan.total_cap_paise,
          interval_seconds: proposal.plan.interval_seconds,
          allow_upsell: proposal.plan.allow_upsell,
          start_now: true,
        }),
      });
      const data = await res.json();
      if (!data.ok) setError(data.error ?? "Could not start it.");
      else {
        setProposal(null);
        setMessage("");
        onCreated();
      }
    } finally {
      setBusy(null);
    }
  }

  const basket = proposal?.resolved_items.reduce((s, i) => s + i.line_total_paise, 0) ?? 0;

  return (
    <section className="border border-line-strong p-6">
      <h2 className="text-[17px] font-medium tracking-tight">Just say what you want</h2>
      <p className="mt-2 text-[13px] leading-relaxed text-muted">
        The assistant reads the catalog and proposes a standing order. It cannot price
        anything, sign anything, or pay for anything — it hands you a proposal, and nothing
        starts until you confirm it.
      </p>

      <div className="mt-5 flex flex-col gap-3 sm:flex-row">
        <input
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && message.trim().length > 2) void ask(message);
          }}
          placeholder="Coffee and filter papers every week, under ₹1,200"
          className="machine flex-1 border border-line px-4 py-3 text-[13px] outline-none focus:border-ink"
        />
        <button
          className="btn btn-small"
          disabled={message.trim().length < 3 || busy !== null}
          onClick={() => void ask(message)}
        >
          {busy === "plan" ? "Thinking…" : "Ask"}
        </button>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        {EXAMPLES.map((e) => (
          <button
            key={e}
            onClick={() => {
              setMessage(e);
              void ask(e);
            }}
            disabled={busy !== null}
            className="machine border border-line px-3 py-1.5 text-left text-[11px] text-muted hover:bg-raise"
          >
            {e}
          </button>
        ))}
      </div>

      {error && (
        <p className="mt-4 border border-deny-line bg-deny-bg px-4 py-3 text-[12.5px] text-deny">
          {error}
        </p>
      )}

      {proposal && (
        <div className="mt-6 border border-line">
          <div className="machine flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5 text-[10px] uppercase tracking-[0.1em]">
            <span className="text-faint">Proposed — nothing has started</span>
            <span className={proposal.planner === "model" ? "text-ok" : "text-warn"}>
              {proposal.planner === "model"
                ? `planned by ${proposal.model ?? "the model"}`
                : proposal.model_configured
                  ? "keyword matching · the model call failed"
                  : "keyword matching · no model key"}
            </span>
          </div>

          <div className="px-4 py-4">
            <p className="text-[13.5px] leading-relaxed">{proposal.plan.reply}</p>

            {proposal.model_error && (
              <p className="machine mt-3 text-[11px] leading-relaxed text-warn">
                The model call failed ({proposal.model_error}) — this proposal came from the
                keyword planner instead.
              </p>
            )}

            {proposal.resolved_items.length === 0 && (
              <p className="mt-4 border border-warn-line bg-warn-bg px-4 py-3 text-[12.5px] leading-relaxed text-warn">
                Nothing to confirm — the assistant did not put anything in the basket. Rephrase
                what you want, or use the form below.
              </p>
            )}

            <ul className="mt-4 divide-y divide-line border-y border-line">
              {proposal.resolved_items.map((i) => (
                <li key={i.product_id} className="flex justify-between gap-4 py-2.5 text-[13px]">
                  <span>
                    {i.title} <span className="text-faint">×{i.qty}</span>
                  </span>
                  <span className="machine">{rupees(i.line_total_paise)}</span>
                </li>
              ))}
              {proposal.resolved_items.length > 0 && (
                <li className="flex justify-between gap-4 py-2.5 text-[13px]">
                  <span className="font-medium">Each run</span>
                  <span className="machine font-medium">{rupees(basket)}</span>
                </li>
              )}
            </ul>

            <dl className="machine mt-4 grid gap-x-6 gap-y-1.5 text-[12px] sm:grid-cols-2">
              <Row k="How often" v={cadence(proposal.plan.interval_seconds)} />
              <Row k="Add-ons" v={proposal.plan.allow_upsell ? "allowed, one per run" : "not allowed"} />
              <Row k="Limit per run" v={rupees(proposal.plan.per_run_cap_paise)} />
              <Row k="Stop after" v={rupees(proposal.plan.total_cap_paise)} />
            </dl>

            {proposal.warnings.length > 0 && (
              <ul className="mt-4 space-y-1.5 border border-warn-line bg-warn-bg px-4 py-3 text-[12px] leading-relaxed text-warn">
                {proposal.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex flex-wrap gap-3 border-t border-line px-4 py-4">
            <button
              className="btn btn-small"
              disabled={busy !== null || proposal.resolved_items.length === 0}
              onClick={confirm}
            >
              {busy === "confirm" ? "Starting…" : "Confirm and start the agent"}
            </button>
            <button className="btn btn-quiet btn-small" onClick={() => setProposal(null)}>
              Discard
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-faint">{k}</dt>
      <dd className="text-ink">{v}</dd>
    </div>
  );
}
