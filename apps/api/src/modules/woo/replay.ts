import type { Db } from "@boxtopus/db";
import { processEvent } from "./process.js";

export const MAX_ATTEMPTS = 10;
/** A RECEIVED event younger than this may still be mid-processing in the request that stored it, so leave it alone. */
const STRANDED_AFTER_MS = 60_000;

export interface ReplayDeps {
  db: Db;
  now?: () => Date;
}

export interface ReplayResult {
  attempted: number;
  processed: number;
  skipped: number;
  failed: number;
  busy: number;
  /** FAILED events that have used all their attempts: they stay FAILED and need a human. */
  gaveUp: number;
}

/**
 * Retry events that never got applied: FAILED ones, and ones stranded in RECEIVED (stored, then the process died before
 * applying them). Oldest first, in a bounded batch. Scoped to one store.
 */
export async function replayStoreEvents(deps: ReplayDeps, storeId: string, options: { limit?: number } = {}): Promise<ReplayResult> {
  const now = (deps.now ?? (() => new Date()))();
  const strandedBefore = new Date(now.getTime() - STRANDED_AFTER_MS);

  const [events, gaveUp] = await Promise.all([
    deps.db.webhookEvent.findMany({
      where: {
        storeId,
        attempts: { lt: MAX_ATTEMPTS },
        OR: [{ status: "FAILED" }, { status: "RECEIVED", receivedAt: { lt: strandedBefore } }],
      },
      orderBy: [{ receivedAt: "asc" }, { id: "asc" }],
      take: options.limit ?? 100,
      select: { id: true },
    }),
    deps.db.webhookEvent.count({ where: { storeId, status: "FAILED", attempts: { gte: MAX_ATTEMPTS } } }),
  ]);

  const result: ReplayResult = { attempted: events.length, processed: 0, skipped: 0, failed: 0, busy: 0, gaveUp };
  for (const event of events) {
    const outcome = await processEvent(deps.db, event.id);
    if (outcome.outcome === "processed" || outcome.outcome === "already") result.processed++;
    else if (outcome.outcome === "skipped") result.skipped++;
    else if (outcome.outcome === "busy") result.busy++;
    else result.failed++;
  }
  return result;
}
