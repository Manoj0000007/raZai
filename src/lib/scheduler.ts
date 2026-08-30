/**
 * The thing that makes it autonomous.
 *
 * A single interval in the server process. Every few seconds it asks the store
 * which standing orders are due and runs them. No browser is involved: close
 * the tab, close the laptop lid on the phone you were watching it from, and the
 * agent keeps buying inside its limits. That is the difference between an agent
 * and a form.
 *
 * Started lazily by the first API call that needs it rather than at import
 * time, so a build step or a one-off script never accidentally starts buying
 * things.
 *
 * HONEST LIMITS. This is one Node process holding one timer:
 *   - it stops when the server stops, and resumes when it starts again, because
 *     standing orders live in the store, not in the timer
 *   - it does not survive being run on two servers at once, which would double
 *     every purchase. Production needs a real queue with a lease per job
 *     (pg-boss, a cron worker, QStash), and `runOnce` is already written to be
 *     safe to call from one — it takes its own in-flight lock.
 *
 * DEVELOPMENT GOTCHA, found the hard way. The interval captures the `runOnce`
 * from the module instance that created it. Hot reload replaces the module but
 * NOT the already-running timer, so after editing agent.ts the scheduler keeps
 * executing the old code until the dev server is restarted. Symptom: a fix that
 * works over HTTP appears to have no effect on scheduled runs.
 *
 * Saying all of this is cheaper than being asked about it in an interview.
 */

import { dueStandingOrders } from "./store";
import { runOnce } from "./agent";

const TICK_MS = 3000;

declare global {
  // eslint-disable-next-line no-var
  var __razaiScheduler: NodeJS.Timeout | undefined;
}

export function ensureScheduler(): void {
  // Hot reload in development re-evaluates modules. Without a global, every
  // reload would start another interval and they would all buy.
  if (globalThis.__razaiScheduler) return;

  globalThis.__razaiScheduler = setInterval(() => {
    void tick();
  }, TICK_MS);

  console.log(`[scheduler] started · checking for due standing orders every ${TICK_MS}ms`);
}

async function tick(): Promise<void> {
  try {
    const due = dueStandingOrders();
    for (const so of due) {
      const run = await runOnce(so.id);
      if (run) {
        console.log(
          `[scheduler] ${so.id} → ${run.outcome}${run.reason_code ? ` (${run.reason_code})` : ""}`,
        );
      }
    }
  } catch (err) {
    // A throw here would kill the interval and the agent would silently stop.
    console.error("[scheduler] tick failed:", err);
  }
}
