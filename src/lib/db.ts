/**
 * Server-side Supabase client and the one sanctioned way to write the ledger.
 *
 * The service-role key bypasses row-level security, so this module must never
 * be imported from a client component. Every file here is server-only by
 * construction (route handlers and scripts).
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "./config";
import { hashPayload, type LedgerActor, type LedgerRow } from "./ledger";

let client: SupabaseClient | null = null;

export function db(): SupabaseClient {
  if (!client) {
    client = createClient(env.supabaseUrl(), env.supabaseServiceKey(), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return client;
}

export interface AppendEventInput {
  runId: string;
  actor: LedgerActor;
  /** Dotted verb: intent.signed, cart.rejected, payment.captured … */
  action: string;
  payload?: unknown;
  /** A code from policy_rules when this event is a policy decision. */
  reasonCode?: string | null;
}

/**
 * Append one sealed event.
 *
 * Note what is NOT here: no sequence number, no prev_hash, no hash. Those are
 * assigned by append_ledger_event() inside a transaction-scoped advisory lock.
 * If this function computed them, two concurrent requests could fork the chain.
 */
export async function appendEvent(input: AppendEventInput): Promise<LedgerRow> {
  const payload = input.payload ?? {};
  const { data, error } = await db().rpc("append_ledger_event", {
    p_run_id: input.runId,
    p_actor: input.actor,
    p_action: input.action,
    p_payload: payload,
    p_payload_hash: hashPayload(payload),
    p_reason_code: input.reasonCode ?? null,
  });

  if (error) {
    throw new Error(`Ledger append failed (${input.action}): ${error.message}`);
  }
  // Postgres functions returning a composite type come back as a single row.
  return (Array.isArray(data) ? data[0] : data) as LedgerRow;
}

export async function readLedger(runId?: string): Promise<LedgerRow[]> {
  let query = db()
    .from("ledger_events")
    .select("seq, ts_iso, run_id, actor, action, payload_hash, reason_code, prev_hash, hash")
    .order("seq", { ascending: true });

  if (runId) query = query.eq("run_id", runId);

  const { data, error } = await query;
  if (error) throw new Error(`Ledger read failed: ${error.message}`);
  return (data ?? []) as LedgerRow[];
}
