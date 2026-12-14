import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import type { Logger } from "pino";
import { pinoHttp } from "pino-http";

/** Only accept an inbound request id that is short and boring. A free-form value would let a caller forge or inject into log lines. */
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;

/**
 * One structured log line per request, with a request id that is also returned to the client as X-Request-Id
 * (so "I got an error" can be matched to the exact log line). Health probes are not logged.
 */
export function requestLogging(logger: Logger): RequestHandler {
  return pinoHttp({
    logger,
    genReqId: (req, res) => {
      const inbound = req.headers["x-request-id"];
      const id = typeof inbound === "string" && SAFE_REQUEST_ID.test(inbound) ? inbound : randomUUID();
      res.setHeader("X-Request-Id", id);
      return id;
    },
    autoLogging: { ignore: (req) => req.url?.startsWith("/health/") ?? false },
    // By default every RESPONSE header is logged too (CSP, HSTS...): noisy, and a wider leak surface than we need.
    serializers: {
      res: (res) => ({ statusCode: res.statusCode }),
      // Log the PATH only. The query string can carry personal data (the orders search box takes a customer's
      // name or email), and logs outlive and spread wider than the database does.
      req: (req) => {
        const { query: _query, ...rest } = req;
        return { ...rest, url: typeof req.url === "string" ? (req.url.split("?")[0] ?? req.url) : req.url };
      },
    },
    customLogLevel: (_req, res, err) => {
      if (err || res.statusCode >= 500) return "error";
      if (res.statusCode >= 400) return "warn";
      return "info";
    },
  });
}
