import type { Logger } from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/modules/woo/reconcile.js", () => ({ reconcileAllStores: vi.fn() }));
vi.mock("../src/modules/notifications/dispatch.js", () => ({ dispatchNotifications: vi.fn() }));

import { dispatchNotifications } from "../src/modules/notifications/dispatch.js";
import { FakeNotifier } from "./helpers/fake-notifier.js";
import { startNotificationSweep } from "../src/modules/notifications/sweep.js";
import { reconcileAllStores } from "../src/modules/woo/reconcile.js";
import { runSyncCycle, startWooScheduler } from "../src/modules/woo/scheduler.js";

const logger = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) as unknown as Logger & { info: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };
const noEvents = { webhookEvent: { findMany: vi.fn(async () => []) } };
const deps = { db: noEvents, secretsKey: Buffer.alloc(32), allowPrivateHosts: false } as never;

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(reconcileAllStores).mockReset();
  vi.mocked(dispatchNotifications).mockReset();
});
afterEach(() => vi.useRealTimers());

describe("startNotificationSweep", () => {
  it("dispatches on every tick, logs only when something happened, and stops when told", async () => {
    vi.mocked(dispatchNotifications).mockResolvedValueOnce({ sent: 0, skipped: 0, failed: 0 }).mockResolvedValueOnce({ sent: 2, skipped: 1, failed: 0 });
    const log = logger();
    const stop = startNotificationSweep({} as never, new FakeNotifier(), log, 1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(log.info).not.toHaveBeenCalled(); // an empty pass is silent
    await vi.advanceTimersByTimeAsync(1_000);
    expect(log.info).toHaveBeenCalledWith({ sent: 2, skipped: 1, failed: 0 }, "notification sweep finished");
    stop();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(dispatchNotifications).toHaveBeenCalledTimes(2);
  });

  it("never overlaps itself: a slow pass makes the next ticks wait", async () => {
    let finish: () => void = () => undefined;
    vi.mocked(dispatchNotifications).mockImplementation(() => new Promise((resolve) => (finish = () => resolve({ sent: 0, skipped: 0, failed: 0 }))));
    const stop = startNotificationSweep({} as never, new FakeNotifier(), logger(), 1_000);
    await vi.advanceTimersByTimeAsync(3_500);
    expect(dispatchNotifications).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(dispatchNotifications).toHaveBeenCalledTimes(2);
    stop();
  });

  it("survives a crashing pass: logs it and keeps running", async () => {
    vi.mocked(dispatchNotifications).mockRejectedValueOnce(new Error("db down")).mockResolvedValue({ sent: 0, skipped: 0, failed: 0 });
    const log = logger();
    const stop = startNotificationSweep({} as never, new FakeNotifier(), log, 1_000);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(dispatchNotifications).toHaveBeenCalledTimes(2);
    stop();
  });
});

describe("Woo scheduler", () => {
  it("runs a sync cycle on every tick and stops when told", async () => {
    vi.mocked(reconcileAllStores).mockResolvedValue([]);
    const stop = startWooScheduler(deps, logger(), 1_000);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(reconcileAllStores).toHaveBeenCalledTimes(2);
    stop();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(reconcileAllStores).toHaveBeenCalledTimes(2);
  });

  it("never overlaps itself, and survives a crashing cycle", async () => {
    let finish: () => void = () => undefined;
    vi.mocked(reconcileAllStores).mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve([])))).mockRejectedValueOnce(new Error("boom"));
    const log = logger();
    const stop = startWooScheduler(deps, log, 1_000);
    await vi.advanceTimersByTimeAsync(3_500);
    expect(reconcileAllStores).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(reconcileAllStores).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(10);
    expect(log.error).toHaveBeenCalledWith(expect.anything(), "woo sync cycle crashed");
    stop();
  });

  it("logs each store's outcome, and retries stores that have failed or stranded events", async () => {
    vi.mocked(reconcileAllStores).mockResolvedValue([
      { ok: true, storeId: "s1", result: { fetched: 3 } },
      { ok: false, storeId: "s2", error: "woo unreachable" },
    ] as never);
    const log = logger();
    await runSyncCycle(deps, log);
    expect(log.info).toHaveBeenCalledWith(expect.objectContaining({ storeId: "s1" }), "woo reconcile finished");
    expect(log.warn).toHaveBeenCalledWith({ storeId: "s2", error: "woo unreachable" }, "woo reconcile failed");
    expect(noEvents.webhookEvent.findMany).toHaveBeenCalled();
  });
});
