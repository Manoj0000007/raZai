#!/usr/bin/env tsx
/**
 * Walk the audit ledger and prove it has not been tampered with.
 *
 *   npm run verify-chain            # whole ledger
 *   npm run verify-chain -- run_abc # one run
 *
 * Exits 0 when intact, 1 when broken — so it can be a CI step, and so the
 * demo can show a real command with a real exit code rather than a UI badge
 * that could be saying anything.
 */

import { readLedger as readFromPostgres } from "../src/lib/db";
import { readLedger as readFromFile } from "../src/lib/store";
import { verifyChain, type LedgerRow } from "../src/lib/ledger";

const GREEN = "\u001b[32m";
const RED = "\u001b[31m";
const DIM = "\u001b[2m";
const RESET = "\u001b[0m";

async function main(): Promise<void> {
  const runId = process.argv[2];

  // Read whichever backend the app is actually using. Both compute the
  // identical chain input, so the verification below is the same either way —
  // but silently verifying an empty Postgres table while the app writes to a
  // local file would be a green tick that means nothing.
  const usingPostgres = Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
  const rows: LedgerRow[] = usingPostgres ? await readFromPostgres(runId) : readFromFile(runId);
  const backend = usingPostgres ? "supabase" : "local-file";
  const scope = `${runId ? `run ${runId}` : "full ledger"} ${DIM}(${backend})${RESET}`;

  const result = verifyChain(rows);

  if (result.ok) {
    console.log(`${GREEN}✓ chain intact${RESET}  ${scope}`);
    console.log(`  entries : ${result.count}`);
    console.log(`  head    : ${result.head ?? DIM + "(empty ledger)" + RESET}`);
    process.exit(0);
  }

  const explanation: Record<typeof result.reason, string> = {
    bad_hash: "a row's contents were edited after it was sealed",
    bad_prev_hash: "a row was inserted, removed or reordered",
    sequence_gap: "a row was deleted",
  };

  console.error(`${RED}✗ chain BROKEN${RESET}  ${scope}`);
  console.error(`  entries      : ${result.count}`);
  console.error(`  first break  : seq ${result.brokenAtSeq}`);
  console.error(`  reason       : ${result.reason} — ${explanation[result.reason]}`);
  console.error(`  expected     : ${result.expected}`);
  console.error(`  found        : ${result.found}`);
  process.exit(1);
}

main().catch((err) => {
  console.error(`${RED}verify-chain failed to run${RESET}`);
  console.error(err instanceof Error ? err.message : err);
  process.exit(2);
});
