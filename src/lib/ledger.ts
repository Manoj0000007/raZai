/**
 * The audit ledger — RaZAI's system of record.
 *
 * Every money-adjacent action in this application writes exactly one row here,
 * and each row is sealed with the fingerprint of the row before it. Edit any
 * historical row and every row after it stops matching, which is what makes
 * the log tamper-EVIDENT (not tamper-proof — an attacker with write access can
 * still rewrite the whole chain; what they cannot do is change one row quietly).
 *
 * THE TWO DESIGN DECISIONS WORTH DEFENDING
 * ----------------------------------------
 * 1. We store `payload_hash`, not the payload, inside the hashed material.
 *    Payloads get large, and some fields may need redacting later (a customer
 *    address, say). Hashing the payload separately means we can prove a payload
 *    was not altered without the chain having to carry it forever.
 *
 * 2. Sequence numbers and `prev_hash` are assigned INSIDE Postgres, under an
 *    advisory lock, by `append_ledger_event()`. If two requests both read
 *    "head is seq 5" and both insert seq 6, the chain forks and verification
 *    fails forever. Read-then-write in application code cannot prevent that.
 *    The database is the only place that can serialise it.
 *
 * The chain input is a fixed-order, pipe-delimited string rather than JSON,
 * because it has to be built identically in two languages (plpgsql on insert,
 * TypeScript on verification). A flat string with a fixed field order has no
 * ordering ambiguity to get wrong.
 */

import { createHash } from "node:crypto";
import { canonicalize } from "./canonical";

export const GENESIS_PREV_HASH = "0".repeat(64);

/** Who caused this event. Kept small and closed on purpose. */
export type LedgerActor =
  | "human"
  | "buyer_agent"
  | "merchant_agent"
  | "policy_engine"
  | "system"
  | "razorpay";

export interface LedgerRow {
  seq: number;
  ts_iso: string;
  run_id: string;
  actor: LedgerActor;
  action: string;
  payload_hash: string;
  reason_code: string | null;
  prev_hash: string;
  hash: string;
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

/** Hash of a payload object, via canonical JSON. */
export function hashPayload(payload: unknown): string {
  return sha256Hex(canonicalize(payload));
}

/**
 * Build the exact string that gets hashed for one row.
 *
 * MUST stay byte-for-byte identical to the expression in
 * supabase/migrations/001_init.sql. If you change one, change both, and run
 * `npm run test:ledger` — it will catch the mismatch.
 */
export function chainInput(
  row: Omit<LedgerRow, "hash">,
): string {
  return [
    String(row.seq),
    row.ts_iso,
    row.run_id,
    row.actor,
    row.action,
    row.payload_hash,
    row.reason_code ?? "",
    row.prev_hash,
  ].join("|");
}

export function computeRowHash(row: Omit<LedgerRow, "hash">): string {
  return sha256Hex(chainInput(row));
}

export type VerifyResult =
  | { ok: true; count: number; head: string | null }
  | {
      ok: false;
      count: number;
      brokenAtSeq: number;
      reason: "bad_hash" | "bad_prev_hash" | "sequence_gap";
      expected: string;
      found: string;
    };

/**
 * Walk the chain and prove it is intact.
 *
 * Checks three separate things, because they fail for different reasons and a
 * useful error says which:
 *   - sequence numbers are contiguous from 1  (a row was DELETED)
 *   - each row's prev_hash matches the previous row's hash  (rows REORDERED
 *     or one was INSERTED in the middle)
 *   - each row's own hash matches its recomputed content  (a row was EDITED)
 */
export function verifyChain(rows: LedgerRow[]): VerifyResult {
  const ordered = [...rows].sort((a, b) => a.seq - b.seq);
  let prevHash = GENESIS_PREV_HASH;

  for (let i = 0; i < ordered.length; i++) {
    const row = ordered[i];
    const expectedSeq = i + 1;

    if (row.seq !== expectedSeq) {
      return {
        ok: false,
        count: ordered.length,
        brokenAtSeq: row.seq,
        reason: "sequence_gap",
        expected: String(expectedSeq),
        found: String(row.seq),
      };
    }

    if (row.prev_hash !== prevHash) {
      return {
        ok: false,
        count: ordered.length,
        brokenAtSeq: row.seq,
        reason: "bad_prev_hash",
        expected: prevHash,
        found: row.prev_hash,
      };
    }

    const recomputed = computeRowHash(row);
    if (recomputed !== row.hash) {
      return {
        ok: false,
        count: ordered.length,
        brokenAtSeq: row.seq,
        reason: "bad_hash",
        expected: recomputed,
        found: row.hash,
      };
    }

    prevHash = row.hash;
  }

  return {
    ok: true,
    count: ordered.length,
    head: ordered.length ? ordered[ordered.length - 1].hash : null,
  };
}
