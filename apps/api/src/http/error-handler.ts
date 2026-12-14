import type { ErrorRequestHandler, RequestHandler } from "express";
import { Prisma } from "@boxtopus/db";
import { z } from "zod";
import { HttpError } from "./errors.js";

/** Stable error shape for every client (web today, a Flutter app later). */
interface ErrorBody {
  error: { code: string; message: string; details?: unknown };
}

const body = (code: string, message: string, details?: unknown): ErrorBody => ({
  error: details === undefined ? { code, message } : { code, message, details },
});

/**
 * Errors raised by Express's own middleware (body-parser: malformed JSON, payload too large) follow the
 * `http-errors` convention: a 4xx `status` plus `expose: true`, meaning "safe to show the client".
 */
interface ClientError {
  status: number;
  expose: true;
  message: string;
  type?: string;
}

function isClientError(err: unknown): err is ClientError {
  if (typeof err !== "object" || err === null) return false;
  const e = err as { status?: unknown; expose?: unknown };
  return typeof e.status === "number" && e.status >= 400 && e.status < 500 && e.expose === true;
}

/** Unknown routes. Register after all routers, before the error handler. */
export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json(body("not_found", `No route for ${req.method} ${req.path}`));
};

/**
 * One central error handler, registered LAST. Express 5 forwards errors thrown (or promises rejected)
 * inside async handlers here automatically, so handlers need no try/catch wrapper.
 *
 *   ZodError            -> 400 with a tree of field errors
 *   HttpError           -> its own status
 *   body-parser errors  -> 400 malformed JSON / 413 too large (client mistakes, never a 500)
 *   Prisma P2002        -> 409 (unique constraint)
 *   Prisma P2025        -> 404 (record not found)
 *   anything else       -> 500, with NO internal message leaked to the client
 */
export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, next) => {
  if (res.headersSent) {
    next(err); // too late to send JSON; let Express close the connection
    return;
  }

  if (err instanceof z.ZodError) {
    res.status(400).json(body("validation_error", "Invalid request", z.treeifyError(err)));
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json(body(err.code, err.message));
    return;
  }
  if (isClientError(err)) {
    if (err.type === "entity.parse.failed") {
      res.status(err.status).json(body("malformed_json", "Malformed JSON body"));
    } else if (err.type === "entity.too.large") {
      res.status(err.status).json(body("payload_too_large", "Request body is too large"));
    } else {
      res.status(err.status).json(body("bad_request", err.message));
    }
    return;
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      res.status(409).json(body("conflict", "Resource already exists"));
      return;
    }
    if (err.code === "P2025") {
      res.status(404).json(body("not_found", "Not found"));
      return;
    }
  }

  // Unexpected: log the real error server-side, tell the client nothing specific.
  req.log.error({ err }, "unhandled error");
  res.status(500).json(body("internal_error", "Something went wrong"));
};
