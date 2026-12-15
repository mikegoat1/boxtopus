import type { Db } from "@boxtopus/db";
import { HttpError } from "../../http/errors.js";
import { createWooClient } from "./client.js";
import { decryptSecret } from "./crypto.js";
import { processEvent, SYNCED_TOPIC } from "./process.js";
import { dedupeKey } from "./signature.js";

/**
 * Catch up with WooCommerce through its REST API. Webhooks alone are not enough: Woo merges rapid updates into one
 * delivery, never retries, and silently disables a webhook after repeated failures. This runs on demand and on an
 * interval, and feeds every order through the SAME event pipeline as a webhook (stored, deduped, then processed), so
 * there is one code path to trust and every order has an audit row.
 */
const PER_PAGE = 100;
const DEFAULT_MAX_PAGES = 20; // 2,000 orders per run keeps a request short; the next run continues from the saved time
/** Re-read a little before the saved time: older Woo versions lack a tie-break on equal modified times, and it is harmless (dedupe). */
const OVERLAP_MS = 5 * 60_000;

export interface SyncDeps {
  db: Db;
  secretsKey: Buffer;
  allowPrivateHosts: boolean;
  now?: () => Date;
}

export interface ReconcileResult {
  fetched: number;
  processed: number;
  skipped: number;
  failed: number;
  pages: number;
  /** False when it stopped at the page limit: run it again to continue. */
  done: boolean;
}

/** In this process only. Two instances could overlap, which is safe (everything is idempotent) but wasteful; see Step 9. */
const running = new Set<string>();

export async function reconcileStore(deps: SyncDeps, storeId: string, options: { maxPages?: number } = {}): Promise<ReconcileResult> {
  if (running.has(storeId)) throw new HttpError(409, "sync_in_progress", "A sync is already running for this store");
  running.add(storeId);
  try {
    return await run(deps, storeId, options.maxPages ?? DEFAULT_MAX_PAGES);
  } finally {
    running.delete(storeId);
  }
}

async function run(deps: SyncDeps, storeId: string, maxPages: number): Promise<ReconcileResult> {
  const { db } = deps;
  const startedAt = (deps.now ?? (() => new Date()))();

  const store = await db.store.findUniqueOrThrow({
    where: { id: storeId },
    select: { externalUrl: true, wooConsumerKeyEnc: true, wooConsumerSecretEnc: true, lastSyncedAt: true },
  });
  if (!store.externalUrl || !store.wooConsumerKeyEnc || !store.wooConsumerSecretEnc) {
    throw new HttpError(400, "woo_not_configured", "Save the shop URL and the WooCommerce API key and secret first");
  }
  const client = createWooClient({
    baseUrl: store.externalUrl,
    consumerKey: decryptSecret(store.wooConsumerKeyEnc, deps.secretsKey, `${storeId}:consumer-key`),
    consumerSecret: decryptSecret(store.wooConsumerSecretEnc, deps.secretsKey, `${storeId}:consumer-secret`),
    allowPrivateHosts: deps.allowPrivateHosts,
  });

  const since = store.lastSyncedAt ? new Date(store.lastSyncedAt.getTime() - OVERLAP_MS) : undefined;
  const result: ReconcileResult = { fetched: 0, processed: 0, skipped: 0, failed: 0, pages: 0, done: false };
  let lastModified: Date | undefined;

  for (let page = 1; page <= maxPages; page++) {
    const { orders, totalPages } = await client.listOrders({ modifiedAfter: since, page, perPage: PER_PAGE });
    result.pages++;

    for (const order of orders) {
      result.fetched++;
      const body = Buffer.from(JSON.stringify(order));
      const externalId = dedupeKey(storeId, SYNCED_TOPIC, body);
      await db.webhookEvent.createMany({ data: [{ source: "WOOCOMMERCE", externalId, storeId, topic: SYNCED_TOPIC, payload: order as never }], skipDuplicates: true });
      const event = await db.webhookEvent.findUniqueOrThrow({ where: { source_externalId: { source: "WOOCOMMERCE", externalId } }, select: { id: true } });

      const outcome = await processEvent(db, event.id);
      if (outcome.outcome === "processed" || outcome.outcome === "already") result.processed++;
      else if (outcome.outcome === "skipped") result.skipped++;
      else result.failed++;

      const modified = (order as { date_modified_gmt?: unknown }).date_modified_gmt;
      if (typeof modified === "string") lastModified = new Date(`${modified}Z`);
    }

    if (page >= totalPages || orders.length === 0) {
      result.done = true;
      break;
    }
  }

  // Advance the saved time only when nothing failed, so a failed order is fetched again rather than skipped forever.
  // When cut short by the page limit, advance only as far as the last order handled, not to "now".
  if (result.failed === 0) {
    const syncedUpTo = result.done ? startedAt : lastModified;
    if (syncedUpTo) await db.store.update({ where: { id: storeId }, data: { lastSyncedAt: syncedUpTo } });
  }
  return result;
}

export interface StoreSyncOutcome {
  storeId: string;
  ok: boolean;
  result?: ReconcileResult;
  error?: string;
}

/** Reconcile every store that has a shop URL and REST credentials. One store failing never stops the others. */
export async function reconcileAllStores(deps: SyncDeps): Promise<StoreSyncOutcome[]> {
  const stores = await deps.db.store.findMany({
    where: { externalUrl: { not: null }, wooConsumerKeyEnc: { not: null }, wooConsumerSecretEnc: { not: null } },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  const outcomes: StoreSyncOutcome[] = [];
  for (const { id } of stores) {
    try {
      outcomes.push({ storeId: id, ok: true, result: await reconcileStore(deps, id) });
    } catch (error) {
      outcomes.push({ storeId: id, ok: false, error: error instanceof Error ? error.message : "unknown error" });
    }
  }
  return outcomes;
}
