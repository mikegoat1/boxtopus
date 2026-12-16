/** Pure display logic for the WooCommerce sync page (no server-only imports, so it is unit-tested). */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "5 minutes ago". A future time (clock skew) reads as "just now"; garbage reads as "unknown". */
export function formatAgo(iso: string, now: Date = new Date()): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "unknown";
  const elapsed = Math.max(0, now.getTime() - then);
  if (elapsed < MINUTE) return "just now";
  if (elapsed < HOUR) return `${plural(Math.floor(elapsed / MINUTE), "minute", "minutes")} ago`;
  if (elapsed < DAY) return `${plural(Math.floor(elapsed / HOUR), "hour", "hours")} ago`;
  return `${plural(Math.floor(elapsed / DAY), "day", "days")} ago`;
}

export interface WebhookHealth {
  level: "ok" | "warn" | "info";
  title: string;
  detail: string;
}

/**
 * Is the shop's webhook alive? WooCommerce disables a webhook silently after repeated failures and sends no alert, so
 * "nothing has arrived for a day" is the only signal we have. A quiet shop looks the same, hence the hedged wording.
 */
export function describeWebhookHealth(webhook: { configured: boolean; lastReceivedAt: string | null }, now: Date = new Date(), options: { canSync?: boolean } = {}): WebhookHealth {
  if (!webhook.configured) {
    return { level: "info", title: "Webhook not connected", detail: "Save a webhook secret below, then add the webhook in WooCommerce so new orders arrive as they happen." };
  }
  if (!webhook.lastReceivedAt) {
    return { level: "info", title: "Waiting for the first webhook", detail: "The secret is saved. Nothing has arrived yet: create or update an order in WooCommerce to test it." };
  }
  const ago = formatAgo(webhook.lastReceivedAt, now);
  const elapsed = now.getTime() - new Date(webhook.lastReceivedAt).getTime();
  if (elapsed > DAY) {
    return {
      level: "warn",
      title: "No webhooks for a while",
      detail: `Last one arrived ${ago}. That may just be a quiet shop, or WooCommerce may have disabled the webhook (it does so silently after repeated failures). Check Settings, Advanced, Webhooks in WooCommerce, ${(options.canSync ?? true) ? "and use Sync now to catch up" : "and ask the store owner to run a sync to catch up"}.`,
    };
  }
  return { level: "ok", title: "Receiving webhooks", detail: `Last one arrived ${ago}.` };
}

export interface ReconcileSummary {
  fetched: number;
  processed: number;
  skipped: number;
  failed: number;
  pages: number;
  done: boolean;
}
export interface ReplaySummary {
  attempted: number;
  processed: number;
  skipped: number;
  failed: number;
  busy: number;
  gaveUp: number;
}

export function summarizeSync(kind: "reconcile", result: ReconcileSummary): string;
export function summarizeSync(kind: "replay", result: ReplaySummary): string;
export function summarizeSync(kind: "reconcile" | "replay", result: ReconcileSummary | ReplaySummary): string {
  if (kind === "reconcile") {
    const r = result as ReconcileSummary;
    if (r.fetched === 0) return "Already up to date.";
    const parts = [`${r.processed} applied`, ...(r.skipped ? [`${r.skipped} skipped`] : []), ...(r.failed ? [`${r.failed} failed`] : [])];
    return `Checked ${plural(r.fetched, "order", "orders")}: ${parts.join(", ")}.${r.done ? "" : " There are more: run it again to continue."}`;
  }
  const r = result as ReplaySummary;
  const gaveUp = r.gaveUp > 0 ? ` ${plural(r.gaveUp, "event has", "events have")} failed too many times and need a look.` : "";
  if (r.attempted === 0) return `Nothing to retry.${gaveUp}`;
  const parts = [`${r.processed} applied`, ...(r.skipped ? [`${r.skipped} skipped`] : []), ...(r.busy ? [`${r.busy} busy`] : []), ...(r.failed ? [`${r.failed} still failing`] : [])];
  return `Retried ${plural(r.attempted, "event", "events")}: ${parts.join(", ")}.${gaveUp}`;
}

export interface SyncChip {
  level: "ok" | "warn" | "info";
  label: string;
}

/**
 * The short sync status for the top bar. "Not connected" only when neither the webhook secret nor the REST credentials
 * are saved. Failed events win over everything else (they need a look); then a long silence;
 * then, when all is well, how long ago the freshest webhook or sync was. The label is text, never colour alone.
 */
export function describeSyncChip(
  woo: { webhook: { configured: boolean; lastReceivedAt: string | null }; rest?: { configured: boolean }; lastSyncedAt: string | null; failedEvents: number },
  now: Date = new Date(),
): SyncChip {
  // Connected by either route: the webhook secret (orders pushed to us) or the REST credentials (orders pulled by the sync).
  if (!woo.webhook.configured && !woo.rest?.configured) return { level: "info", label: "Woo not connected" };
  if (woo.failedEvents > 0) return { level: "warn", label: `${plural(woo.failedEvents, "sync problem", "sync problems")}` };
  const times = [woo.webhook.lastReceivedAt, woo.lastSyncedAt].filter((t): t is string => !!t).map((t) => new Date(t).getTime()).filter((t) => !Number.isNaN(t));
  if (times.length === 0) return { level: "info", label: "Waiting for first sync" };
  const latest = Math.max(...times);
  const elapsed = now.getTime() - latest;
  if (elapsed > DAY) return { level: "warn", label: `No sync for ${plural(Math.floor(elapsed / DAY), "day", "days")}` };
  return { level: "ok", label: `Synced ${formatAgo(new Date(latest).toISOString(), now)}` };
}
