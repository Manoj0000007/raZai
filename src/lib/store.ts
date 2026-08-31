/**
 * State: mandates, carts, orders and the ledger.
 *
 * BACKEND CHOICE
 * --------------
 * This file is the local backend — a single JSON file under `.razai/`, written
 * atomically, with appends serialised through an in-process promise queue.
 * It exists so that `npm install && npm run dev` produces a working, fully
 * demonstrable app with zero configuration: no Supabase project, no keys.
 *
 * The Postgres backend (supabase/migrations/001_init.sql + src/lib/db.ts) is
 * the production path and is unchanged. It is strictly stronger: the advisory
 * lock in `append_ledger_event()` serialises across processes, which a promise
 * queue in one Node process cannot. Both compute the identical chain input, so
 * `verifyChain()` and `npm run verify-chain` work against either.
 *
 * Being explicit about that difference matters more than hiding it: the demo
 * runs on the honest weaker backend and says so in every API response
 * (`backend: "local-file"`).
 */

import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  GENESIS_PREV_HASH,
  computeRowHash,
  hashPayload,
  verifyChain,
  type LedgerActor,
  type LedgerRow,
  type VerifyResult,
} from "./ledger";

/**
 * Where state lives.
 *
 * On a normal server: `.razai/` beside the project, gitignored, survives
 * restarts.
 *
 * On Vercel: `/tmp`. A serverless function's filesystem is READ-ONLY except for
 * /tmp, so writing beside the project throws EROFS and every single API call
 * returns 500 — the site does not degrade, it dies. This is not a subtle
 * difference and it is worth stating loudly:
 *
 *   /tmp is per-instance and temporary. Two concurrent instances have two
 *   different ledgers, and a cold start begins with an empty one.
 *
 * That is fine for a demo and NOT fine for a payment system, which is exactly
 * why supabase/migrations exists and why every API response reports its backend.
 * Step 7 moves this to Postgres; until then the deployment tells the truth
 * about what it is.
 */
const ON_VERCEL = Boolean(process.env.VERCEL);
const DATA_DIR = ON_VERCEL ? "/tmp/razai" : join(process.cwd(), ".razai");
const DATA_FILE = join(DATA_DIR, "state.json");

export type MandateKind = "intent" | "cart" | "payment";
export type MandateStatus = "active" | "consumed" | "expired" | "revoked";

export interface MandateRecord {
  id: string;
  kind: MandateKind;
  parent_id: string | null;
  run_id: string;
  status: MandateStatus;
  jws: string;
  claims: Record<string, unknown>;
  cap_paise: number;
  spent_paise: number;
  expires_at: string;
  created_at: string;
}

export interface CartItem {
  product_id: string;
  title: string;
  qty: number;
  unit_price_paise: number;
  line_total_paise: number;
  /** True when the merchant agent added this, not the buyer. */
  added_by_upsell?: boolean;
}

export type CartStatus = "open" | "signed" | "rejected" | "paid" | "cancelled";

export interface CartRecord {
  id: string;
  run_id: string;
  status: CartStatus;
  items: CartItem[];
  total_paise: number;
  signed_total_paise: number | null;
  mandate_id: string | null;
  created_at: string;
  updated_at: string;
}

export type OrderStatus = "created" | "paid" | "failed" | "cancelled";

export interface OrderRecord {
  id: string;
  run_id: string;
  cart_id: string;
  status: OrderStatus;
  amount_paise: number;
  razorpay_order_id: string | null;
  razorpay_payment_id: string | null;
  /** Derived from the cart mandate id. A retry with the same key is a no-op. */
  idempotency_key: string;
  gateway_mode: "razorpay-test" | "simulated";
  failure_reason: string | null;
  created_at: string;
}

/**
 * A standing order: the thing the human actually sets up.
 *
 * "Buy me this, roughly this often, never more than this much." After it is
 * created the human does nothing — the scheduler runs it, and the only time
 * they hear from it again is when the policy engine says a run needs them.
 */
export interface StandingOrder {
  id: string;
  label: string;
  items: { product_id: string; qty: number }[];
  /** Ceiling for one run. Also the cap on the intent mandate each run signs. */
  per_run_cap_paise: number;
  /** Ceiling for the whole standing order, across every run it will ever do. */
  total_cap_paise: number;
  spent_paise: number;
  interval_seconds: number;
  next_run_at: string;
  status: "active" | "paused" | "awaiting_approval" | "completed" | "cancelled";
  allow_upsell: boolean;
  created_at: string;
  runs: AgentRun[];
}

export interface AgentRun {
  id: string;
  standing_order_id: string;
  run_id: string;
  at: string;
  outcome: "paid" | "held" | "refused" | "error";
  reason_code: string | null;
  reason: string;
  amount_paise: number;
  order_id: string | null;
  /** Kept so a held run can be released later without rebuilding the cart. */
  cart_id: string | null;
  items: { title: string; qty: number }[];
}

interface State {
  ledger: LedgerRow[];
  mandates: MandateRecord[];
  carts: CartRecord[];
  orders: OrderRecord[];
  standingOrders: StandingOrder[];
}

const EMPTY: State = {
  ledger: [],
  mandates: [],
  carts: [],
  orders: [],
  standingOrders: [],
};

function load(): State {
  try {
    if (!existsSync(DATA_FILE)) return structuredClone(EMPTY);
    return { ...structuredClone(EMPTY), ...JSON.parse(readFileSync(DATA_FILE, "utf8")) };
  } catch {
    // A corrupt file must not take the app down; the ledger verifier is the
    // thing that reports damage, not a 500 on every request.
    return structuredClone(EMPTY);
  }
}

function save(state: State): void {
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${DATA_FILE}.tmp`;
    writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
    renameSync(tmp, DATA_FILE); // atomic on the same filesystem
  } catch (err) {
    // A read-only filesystem is a deployment mistake, not a user error. Log it
    // loudly and keep serving reads rather than 500-ing every request — a demo
    // that shows a stale ledger is more diagnosable than one that shows nothing.
    console.error("[store] could not persist state:", err);
  }
}

/**
 * Serialise every mutation.
 *
 * Same reason as the advisory lock in Postgres: two concurrent appends that
 * both read "head is seq 5" would both write seq 6 and fork the chain. Node's
 * single thread does NOT save you — the `await` between read and write is
 * exactly where the other request runs.
 */
let queue: Promise<unknown> = Promise.resolve();
function serialised<T>(fn: () => T): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => undefined);
  return next;
}

export const BACKEND = ON_VERCEL ? ("ephemeral-tmp" as const) : ("local-file" as const);

/** Shown in the UI so nobody mistakes a demo deployment for durable storage. */
export const STORAGE_NOTE = ON_VERCEL
  ? "Serverless /tmp — per-instance and cleared on a cold start. Postgres is the durable path."
  : "Local JSON file beside the project.";

// --- ledger ----------------------------------------------------------------

export interface AppendInput {
  runId: string;
  actor: LedgerActor;
  action: string;
  payload?: unknown;
  reasonCode?: string | null;
}

export function appendEvent(input: AppendInput): Promise<LedgerRow> {
  return serialised(() => {
    const state = load();
    const head = state.ledger[state.ledger.length - 1];
    const payload = input.payload ?? {};
    const partial = {
      seq: head ? head.seq + 1 : 1,
      // Millisecond ISO-8601 UTC — the exact string that gets hashed, byte for
      // byte the same format plpgsql produces.
      ts_iso: new Date().toISOString().replace(/(\.\d{3})Z$/, "$1Z"),
      run_id: input.runId,
      actor: input.actor,
      action: input.action,
      payload_hash: hashPayload(payload),
      reason_code: input.reasonCode ?? null,
      prev_hash: head ? head.hash : GENESIS_PREV_HASH,
    };
    const row: LedgerRow = { ...partial, hash: computeRowHash(partial) };
    state.ledger.push(row);
    // Payloads are kept beside the chain, not inside it: the chain carries only
    // the payload's hash, so a payload can be redacted later without breaking it.
    save(state);
    payloads.set(row.hash, payload);
    return row;
  });
}

/** Payloads, keyed by row hash. In Postgres this is the `payload` column. */
const payloads = new Map<string, unknown>();
export function payloadFor(hash: string): unknown {
  return payloads.get(hash);
}

export function readLedger(runId?: string): LedgerRow[] {
  const rows = load().ledger;
  return runId ? rows.filter((r) => r.run_id === runId) : rows;
}

export function verifyLedger(): VerifyResult {
  return verifyChain(load().ledger);
}

// --- mandates / carts / orders ---------------------------------------------

export function putMandate(m: MandateRecord): Promise<MandateRecord> {
  return serialised(() => {
    const state = load();
    const i = state.mandates.findIndex((x) => x.id === m.id);
    if (i >= 0) state.mandates[i] = m;
    else state.mandates.push(m);
    save(state);
    return m;
  });
}

export function getMandate(id: string): MandateRecord | undefined {
  return load().mandates.find((m) => m.id === id);
}

export function putCart(c: CartRecord): Promise<CartRecord> {
  return serialised(() => {
    const state = load();
    const i = state.carts.findIndex((x) => x.id === c.id);
    if (i >= 0) state.carts[i] = c;
    else state.carts.push(c);
    save(state);
    return c;
  });
}

export function getCart(id: string): CartRecord | undefined {
  return load().carts.find((c) => c.id === id);
}

export function putOrder(o: OrderRecord): Promise<OrderRecord> {
  return serialised(() => {
    const state = load();
    const i = state.orders.findIndex((x) => x.id === o.id);
    if (i >= 0) state.orders[i] = o;
    else state.orders.push(o);
    save(state);
    return o;
  });
}

export function getOrder(id: string): OrderRecord | undefined {
  return load().orders.find((o) => o.id === id);
}

/** Webhook attribution: Razorpay tells us its order id, we find ours. */
export function findOrderByRazorpayOrderId(rzpOrderId: string): OrderRecord | undefined {
  return load().orders.find((o) => o.razorpay_order_id === rzpOrderId);
}

/** Idempotency lookup: the whole point of the key. */
export function findOrderByIdempotencyKey(key: string): OrderRecord | undefined {
  return load().orders.find((o) => o.idempotency_key === key);
}

export function ordersToday(): OrderRecord[] {
  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);
  return load()
    .orders.filter((o) => o.status === "paid")
    .filter((o) => new Date(o.created_at) >= dayStart);
}

export function putStandingOrder(so: StandingOrder): Promise<StandingOrder> {
  return serialised(() => {
    const state = load();
    const i = state.standingOrders.findIndex((x) => x.id === so.id);
    // Keep the last 40 runs. A standing order running every thirty seconds in a
    // demo would otherwise grow the state file without bound.
    const trimmed = { ...so, runs: so.runs.slice(0, 40) };
    if (i >= 0) state.standingOrders[i] = trimmed;
    else state.standingOrders.push(trimmed);
    save(state);
    return trimmed;
  });
}

export function getStandingOrder(id: string): StandingOrder | undefined {
  return load().standingOrders.find((s) => s.id === id);
}

export function listStandingOrders(): StandingOrder[] {
  return load().standingOrders;
}

/** Every standing order whose next run is due. The scheduler's only query. */
export function dueStandingOrders(now = Date.now()): StandingOrder[] {
  return load().standingOrders.filter(
    (s) => s.status === "active" && new Date(s.next_run_at).getTime() <= now,
  );
}

export function snapshot(): State {
  return load();
}

/**
 * DEMO ONLY — edit one historical ledger row in place.
 *
 * Postgres refuses this outright (the append-only triggers), which is the
 * point. Here it exists so the demo can show what a broken chain looks like:
 * the verifier names the exact sequence number and the failure mode.
 */
export function tamperWithLedger(): Promise<{ ok: boolean; seq?: number }> {
  return serialised(() => {
    const state = load();
    if (state.ledger.length < 2) return { ok: false };
    const victim = state.ledger[Math.floor(state.ledger.length / 2)];
    victim.payload_hash = hashPayload({ tampered: true });
    save(state);
    return { ok: true, seq: victim.seq };
  });
}

export function resetAll(): Promise<void> {
  return serialised(() => {
    payloads.clear();
    save(structuredClone(EMPTY));
  });
}
