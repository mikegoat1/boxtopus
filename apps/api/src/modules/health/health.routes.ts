import { Router } from "express";

export interface HealthDeps {
  /** Resolves if the database answers, rejects if not. */
  checkDb: () => Promise<void>;
  /** True once shutdown has started, so the host stops sending us traffic. */
  isShuttingDown: () => boolean;
}

const READY_TIMEOUT_MS = 2_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Two probes, on purpose:
 *   /health/live  - "is the process up?" Never touches the database. If a host used a DB check as its
 *                   liveness probe, a database blip would restart healthy API containers in a loop.
 *   /health/ready - "can it serve traffic?" Runs SELECT 1 with a 2s timeout; 503 while draining or DB down.
 */
export function healthRouter({ checkDb, isShuttingDown }: HealthDeps): Router {
  const router = Router();

  router.get("/health/live", (_req, res) => {
    res.json({ ok: true });
  });

  router.get("/health/ready", async (_req, res) => {
    if (isShuttingDown()) {
      res.status(503).json({ ok: false, db: "unknown", reason: "shutting_down" });
      return;
    }
    try {
      await withTimeout(checkDb(), READY_TIMEOUT_MS);
      res.json({ ok: true, db: "up" });
    } catch {
      res.status(503).json({ ok: false, db: "down" });
    }
  });

  return router;
}
