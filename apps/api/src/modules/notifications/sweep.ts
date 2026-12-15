import type { Db } from "@boxtopus/db";
import type { Logger } from "pino";
import { dispatchNotifications } from "./dispatch.js";
import type { Notifier } from "./notifier.js";

/** Sends whatever is queued every `intervalMs`: retries after a provider outage and covers a kick-off that never ran. Never overlaps itself. */
export function startNotificationSweep(db: Db, notifier: Notifier, logger: Logger, intervalMs: number): () => void {
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    dispatchNotifications(db, notifier)
      .then((result) => {
        if (result.sent + result.skipped + result.failed > 0) logger.info(result, "notification sweep finished");
      })
      .catch((err: unknown) => logger.error({ err }, "notification sweep crashed"))
      .finally(() => (busy = false));
  }, intervalMs);
  timer.unref(); // never keep the process alive just for this
  return () => clearInterval(timer);
}
