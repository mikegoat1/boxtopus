import { describe, expect, it } from "vitest";
import { describeSyncChip, describeWebhookHealth, formatAgo, summarizeSync } from "./woo-status";

const NOW = new Date("2026-12-14T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe("formatAgo", () => {
  it("speaks in the unit a person would", () => {
    expect(formatAgo(ago(20_000), NOW)).toBe("just now");
    expect(formatAgo(ago(1 * MIN), NOW)).toBe("1 minute ago");
    expect(formatAgo(ago(5 * MIN), NOW)).toBe("5 minutes ago");
    expect(formatAgo(ago(1 * HOUR), NOW)).toBe("1 hour ago");
    expect(formatAgo(ago(7 * HOUR + 30 * MIN), NOW)).toBe("7 hours ago");
    expect(formatAgo(ago(1 * DAY), NOW)).toBe("1 day ago");
    expect(formatAgo(ago(12 * DAY), NOW)).toBe("12 days ago");
  });
  it("treats a future time (clock skew) as just now rather than a negative duration", () => {
    expect(formatAgo(new Date(NOW.getTime() + 5 * MIN).toISOString(), NOW)).toBe("just now");
  });
  it("does not throw on garbage", () => {
    expect(formatAgo("not a date", NOW)).toBe("unknown");
  });
});

describe("describeWebhookHealth", () => {
  it("is 'not connected' until a webhook secret is saved", () => {
    expect(describeWebhookHealth({ configured: false, lastReceivedAt: null }, NOW)).toMatchObject({ level: "info", title: "Webhook not connected" });
  });

  it("waits quietly for the first delivery once connected", () => {
    expect(describeWebhookHealth({ configured: true, lastReceivedAt: null }, NOW)).toMatchObject({ level: "info", title: "Waiting for the first webhook" });
  });

  it("is healthy when a webhook arrived within a day", () => {
    const health = describeWebhookHealth({ configured: true, lastReceivedAt: ago(5 * MIN) }, NOW);
    expect(health).toMatchObject({ level: "ok", title: "Receiving webhooks" });
    expect(health.detail).toContain("5 minutes ago");
  });

  it("warns after a day of silence, and says why that matters (Woo disables webhooks silently)", () => {
    const health = describeWebhookHealth({ configured: true, lastReceivedAt: ago(30 * HOUR) }, NOW);
    expect(health.level).toBe("warn");
    expect(health.detail).toMatch(/quiet|disabled/i);
    expect(health.detail).toContain("1 day ago");
  });

  it("tells a member who cannot sync to ask the owner, instead of pointing at a button they do not have", () => {
    const owner = describeWebhookHealth({ configured: true, lastReceivedAt: ago(30 * HOUR) }, NOW, { canSync: true });
    const staff = describeWebhookHealth({ configured: true, lastReceivedAt: ago(30 * HOUR) }, NOW, { canSync: false });
    expect(owner.detail).toContain("Sync now");
    expect(staff.detail).not.toContain("Sync now");
    expect(staff.detail).toMatch(/ask the store owner/i);
  });

  it("the boundary: just under a day is fine, just over warns", () => {
    expect(describeWebhookHealth({ configured: true, lastReceivedAt: ago(DAY - MIN) }, NOW).level).toBe("ok");
    expect(describeWebhookHealth({ configured: true, lastReceivedAt: ago(DAY + MIN) }, NOW).level).toBe("warn");
  });
});

describe("summarizeSync", () => {
  it("reports a reconcile result in plain words", () => {
    expect(summarizeSync("reconcile", { fetched: 250, processed: 248, skipped: 1, failed: 1, pages: 3, done: true })).toBe("Checked 250 orders: 248 applied, 1 skipped, 1 failed.");
    expect(summarizeSync("reconcile", { fetched: 100, processed: 100, skipped: 0, failed: 0, pages: 1, done: false })).toBe("Checked 100 orders: 100 applied. There are more: run it again to continue.");
    expect(summarizeSync("reconcile", { fetched: 0, processed: 0, skipped: 0, failed: 0, pages: 1, done: true })).toBe("Already up to date.");
  });
  it("reports a replay result", () => {
    expect(summarizeSync("replay", { attempted: 3, processed: 2, skipped: 0, failed: 1, busy: 0, gaveUp: 0 })).toBe("Retried 3 events: 2 applied, 1 still failing.");
    expect(summarizeSync("replay", { attempted: 0, processed: 0, skipped: 0, failed: 0, busy: 0, gaveUp: 0 })).toBe("Nothing to retry.");
    expect(summarizeSync("replay", { attempted: 0, processed: 0, skipped: 0, failed: 0, busy: 0, gaveUp: 2 })).toBe("Nothing to retry. 2 events have failed too many times and need a look.");
  });
});

describe("describeSyncChip: the short sync status for the top bar", () => {
  const ok = { configured: true, lastReceivedAt: ago(5 * MIN) };

  it("is ok and says how long ago the last webhook or sync was", () => {
    expect(describeSyncChip({ webhook: ok, lastSyncedAt: ago(2 * HOUR), failedEvents: 0 }, NOW)).toEqual({ level: "ok", label: "Synced 5 minutes ago" });
  });

  it("uses the newer of the last webhook and the last sync", () => {
    expect(describeSyncChip({ webhook: { configured: true, lastReceivedAt: ago(3 * HOUR) }, lastSyncedAt: ago(10 * MIN), failedEvents: 0 }, NOW).label).toBe("Synced 10 minutes ago");
  });

  it("warns, in words, when events failed", () => {
    expect(describeSyncChip({ webhook: ok, lastSyncedAt: null, failedEvents: 1 }, NOW)).toEqual({ level: "warn", label: "1 sync problem" });
    expect(describeSyncChip({ webhook: ok, lastSyncedAt: null, failedEvents: 3 }, NOW).label).toBe("3 sync problems");
  });

  it("warns when nothing has arrived for over a day", () => {
    expect(describeSyncChip({ webhook: { configured: true, lastReceivedAt: ago(2 * DAY) }, lastSyncedAt: null, failedEvents: 0 }, NOW)).toEqual({ level: "warn", label: "No sync for 2 days" });
  });

  it("is info when WooCommerce is not connected or nothing has arrived yet", () => {
    expect(describeSyncChip({ webhook: { configured: false, lastReceivedAt: null }, lastSyncedAt: null, failedEvents: 0 }, NOW)).toEqual({ level: "info", label: "Woo not connected" });
    expect(describeSyncChip({ webhook: { configured: true, lastReceivedAt: null }, lastSyncedAt: null, failedEvents: 0 }, NOW)).toEqual({ level: "info", label: "Waiting for first sync" });
  });

  // A store can sync through REST credentials alone (no webhook secret): the API supports it and the scheduled
  // reconcile runs for it, so it must not read as "not connected" and must still surface failed events.
  describe("a store connected by REST credentials only", () => {
    const noWebhook = { configured: false, lastReceivedAt: null };
    const rest = { configured: true };

    it("is ok, with the time of the last sync, not 'not connected'", () => {
      expect(describeSyncChip({ webhook: noWebhook, rest, lastSyncedAt: ago(10 * MIN), failedEvents: 0 }, NOW)).toEqual({ level: "ok", label: "Synced 10 minutes ago" });
    });

    it("still warns about failed events, which win over everything", () => {
      expect(describeSyncChip({ webhook: noWebhook, rest, lastSyncedAt: ago(10 * MIN), failedEvents: 2 }, NOW)).toEqual({ level: "warn", label: "2 sync problems" });
    });

    it("warns after a day of silence, and waits for the first sync before that", () => {
      expect(describeSyncChip({ webhook: noWebhook, rest, lastSyncedAt: ago(2 * DAY), failedEvents: 0 }, NOW)).toEqual({ level: "warn", label: "No sync for 2 days" });
      expect(describeSyncChip({ webhook: noWebhook, rest, lastSyncedAt: null, failedEvents: 0 }, NOW)).toEqual({ level: "info", label: "Waiting for first sync" });
    });

    it("is only 'not connected' when neither the webhook nor the REST credentials are saved", () => {
      expect(describeSyncChip({ webhook: noWebhook, rest: { configured: false }, lastSyncedAt: null, failedEvents: 0 }, NOW)).toEqual({ level: "info", label: "Woo not connected" });
    });
  });
});
