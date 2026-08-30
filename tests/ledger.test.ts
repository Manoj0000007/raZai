/**
 * Proves the ledger chain logic before any database exists.
 *
 * Run: npm run test:ledger
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { canonicalize, CanonicalError } from "../src/lib/canonical";
import {
  GENESIS_PREV_HASH,
  chainInput,
  computeRowHash,
  hashPayload,
  verifyChain,
  type LedgerRow,
} from "../src/lib/ledger";

/** Simulates exactly what append_ledger_event() does, in memory. */
function appendAll(
  events: Array<{
    ts_iso: string;
    run_id: string;
    actor: LedgerRow["actor"];
    action: string;
    payload: unknown;
    reason_code?: string | null;
  }>,
): LedgerRow[] {
  const rows: LedgerRow[] = [];
  let prev = GENESIS_PREV_HASH;
  events.forEach((e, i) => {
    const base = {
      seq: i + 1,
      ts_iso: e.ts_iso,
      run_id: e.run_id,
      actor: e.actor,
      action: e.action,
      payload_hash: hashPayload(e.payload),
      reason_code: e.reason_code ?? null,
      prev_hash: prev,
    };
    const row: LedgerRow = { ...base, hash: computeRowHash(base) };
    rows.push(row);
    prev = row.hash;
  });
  return rows;
}

const RUN = "run_2f8a1c";

function sampleChain(): LedgerRow[] {
  return appendAll([
    { ts_iso: "2026-08-29T18:04:11.120Z", run_id: RUN, actor: "human", action: "intent.signed", payload: { cap_paise: 200000, window_minutes: 30 } },
    { ts_iso: "2026-08-29T18:04:14.880Z", run_id: RUN, actor: "buyer_agent", action: "feed.read", payload: { products: 12 } },
    { ts_iso: "2026-08-29T18:04:15.301Z", run_id: RUN, actor: "merchant_agent", action: "upsell.offered", payload: { sku: "filter-01", discount_bps: 500 } },
    { ts_iso: "2026-08-29T18:04:15.902Z", run_id: RUN, actor: "policy_engine", action: "cart.rejected", payload: { total_paise: 900000 }, reason_code: "MAX_TXN_AMOUNT" },
  ]);
}

// --------------------------------------------------------------------------
// Canonical JSON
// --------------------------------------------------------------------------

test("canonical JSON is key-order independent", () => {
  assert.equal(canonicalize({ a: 1, b: 2 }), canonicalize({ b: 2, a: 1 }));
  assert.equal(hashPayload({ x: { p: 1, q: 2 } }), hashPayload({ x: { q: 2, p: 1 } }));
});

test("canonical JSON preserves array order", () => {
  assert.notEqual(canonicalize([1, 2]), canonicalize([2, 1]));
});

test("canonical JSON rejects values that would hash inconsistently", () => {
  assert.throws(() => canonicalize({ a: undefined }), CanonicalError);
  assert.throws(() => canonicalize({ a: NaN }), CanonicalError);
  assert.throws(() => canonicalize({ a: new Date() }), CanonicalError);
});

// --------------------------------------------------------------------------
// Chain input format — the contract with 001_init.sql
// --------------------------------------------------------------------------

test("chain input matches the pipe-delimited format the SQL builds", () => {
  const input = chainInput({
    seq: 3,
    ts_iso: "2026-08-29T18:04:15.301Z",
    run_id: RUN,
    actor: "policy_engine",
    action: "cart.rejected",
    payload_hash: "abc123",
    reason_code: "MAX_TXN_AMOUNT",
    prev_hash: "def456",
  });
  assert.equal(
    input,
    "3|2026-08-29T18:04:15.301Z|run_2f8a1c|policy_engine|cart.rejected|abc123|MAX_TXN_AMOUNT|def456",
  );
});

test("a null reason code becomes an empty field, matching coalesce(...,'')", () => {
  const input = chainInput({
    seq: 1,
    ts_iso: "2026-08-29T18:04:11.120Z",
    run_id: RUN,
    actor: "human",
    action: "intent.signed",
    payload_hash: "abc123",
    reason_code: null,
    prev_hash: GENESIS_PREV_HASH,
  });
  assert.ok(input.includes("|intent.signed|abc123||"));
});

// --------------------------------------------------------------------------
// Verification
// --------------------------------------------------------------------------

test("an untouched chain verifies", () => {
  const result = verifyChain(sampleChain());
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.count, 4);
    assert.equal(result.head?.length, 64);
  }
});

test("an empty ledger verifies as intact", () => {
  const result = verifyChain([]);
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.head, null);
});

test("editing a row is caught, and named at the right sequence", () => {
  const rows = sampleChain();
  // Somebody quietly lowers the amount on the denied cart.
  rows[3] = { ...rows[3], payload_hash: hashPayload({ total_paise: 100 }) };

  const result = verifyChain(rows);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.reason, "bad_hash");
    assert.equal(result.brokenAtSeq, 4);
  }
});

test("editing an EARLY row is caught at that row, not at the end", () => {
  const rows = sampleChain();
  rows[1] = { ...rows[1], action: "feed.read.tampered" };

  const result = verifyChain(rows);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.reason, "bad_hash");
    assert.equal(result.brokenAtSeq, 2);
  }
});

test("deleting a row is caught as a sequence gap", () => {
  const rows = sampleChain().filter((r) => r.seq !== 3);

  const result = verifyChain(rows);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, "sequence_gap");
});

test("re-linking a forged row still fails on prev_hash", () => {
  // The subtle attack: edit a row AND fix its own hash, hoping nobody checks
  // that the NEXT row still points at the old one.
  const rows = sampleChain();
  const forgedBase = { ...rows[1], action: "feed.read.tampered" };
  rows[1] = { ...forgedBase, hash: computeRowHash(forgedBase) };

  const result = verifyChain(rows);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.reason, "bad_prev_hash");
    assert.equal(result.brokenAtSeq, 3);
  }
});
