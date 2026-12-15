import type { Logger } from "pino";
import { reconcileAllStores, type SyncDeps } from "./reconcile.js";
import { replayStoreEvents } from "./replay.js";

/** One pass: pull from every connected shop, then retry anything that failed or was stranded. */
export async function runSyncCycle(deps: SyncDeps, logger: Logger): Promise<void> {
  for (const outcome of await reconcileAllStores(deps)) {
    if (outcome.ok) logger.info({ storeId: outcome.storeId, ...outcome.result }, "woo reconcile finished");
    else logger.warn({ storeId: outcome.storeId, error: outcome.error }, "woo reconcile failed");
  }
  const stores = await deps.db.webhookEvent.findMany({
    where: { storeId: { not: null }, OR: [{ status: "FAILED" }, { status: "RECEIVED" }] },
    distinct: ["storeId"],
    select: { storeId: true },
  });
  for (const { storeId } of stores) {
    if (!storeId) continue;
    const result = await replayStoreEvents(deps, storeId);
    if (result.attempted > 0) logger.info({ storeId, ...result }, "woo replay finished");
  }
}

/** Runs a cycle every `intervalMs`. A slow cycle is never overlapped by the next tick. Returns a stop function. */
export function startWooScheduler(deps: SyncDeps, logger: Logger, intervalMs: number): () => void {
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    runSyncCycle(deps, logger)
      .catch((err: unknown) => logger.error({ err }, "woo sync cycle crashed"))
      .finally(() => (busy = false));
  }, intervalMs);
  timer.unref(); // never keep the process alive just for this
  return () => clearInterval(timer);
}
