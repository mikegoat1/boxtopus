import express from "express";
import { Prisma } from "@boxtopus/db";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { errorHandler, notFoundHandler } from "../src/http/error-handler.js";
import { HttpError } from "../src/http/errors.js";

/** A tiny app with the REAL error handler and one route per kind of failure. */
function appThatThrows(error: unknown, logged: unknown[] = []) {
  const app = express();
  app.use((req, _res, next) => {
    (req as unknown as { log: unknown }).log = { error: (...args: unknown[]) => logged.push(args) };
    next();
  });
  app.use(express.json({ limit: "1kb" }));
  app.get("/boom", () => {
    throw error;
  });
  app.get("/async-boom", async () => {
    throw error;
  });
  app.post("/echo", (req, res) => {
    res.json(req.body);
  });
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

const prismaError = (code: string) => new Prisma.PrismaClientKnownRequestError("secret query detail", { code, clientVersion: "test" });

describe("central error handler", () => {
  it("answers an unknown route with a JSON 404", async () => {
    const res = await request(appThatThrows(new Error("x"))).get("/nope");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("not_found");
  });

  it("turns an unexpected error into a bare 500, logs the real one, and leaks nothing", async () => {
    const logged: unknown[] = [];
    const res = await request(appThatThrows(new Error("db password is hunter2 at /srv/app/secret.ts"), logged)).get("/boom");
    expect(res.status).toBe(500);
    expect(res.body.error).toMatchObject({ code: "internal_error", message: "Something went wrong" });
    expect(JSON.stringify(res.body)).not.toMatch(/hunter2|secret\.ts/);
    expect(logged).toHaveLength(1);
  });

  it("also catches a rejected promise in an async handler (Express 5)", async () => {
    const res = await request(appThatThrows(new Error("async failure"))).get("/async-boom");
    expect(res.status).toBe(500);
    expect(res.body.error.message).toBe("Something went wrong");
  });

  it("uses an HttpError's own status, code and message", async () => {
    const res = await request(appThatThrows(new HttpError(402, "subscription_required", "Needs a subscription"))).get("/boom");
    expect(res.status).toBe(402);
    expect(res.body.error).toMatchObject({ code: "subscription_required", message: "Needs a subscription" });
  });

  it("turns a Zod failure into a 400 with the field errors", async () => {
    const parsed = z.object({ n: z.number() }).safeParse({ n: "x" });
    const res = await request(appThatThrows(parsed.error)).get("/boom");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("validation_error");
    expect(res.body.error.details).toBeTruthy();
  });

  it("maps Prisma unique violations to 409 and missing records to 404, without the query text", async () => {
    const conflict = await request(appThatThrows(prismaError("P2002"))).get("/boom");
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe("conflict");
    const missing = await request(appThatThrows(prismaError("P2025"))).get("/boom");
    expect(missing.status).toBe(404);
    expect(JSON.stringify([conflict.body, missing.body])).not.toContain("secret query detail");
  });

  it("treats any other Prisma error as an internal error", async () => {
    const res = await request(appThatThrows(prismaError("P1001"))).get("/boom");
    expect(res.status).toBe(500);
    expect(res.body.error.message).toBe("Something went wrong");
  });

  it("answers malformed JSON with 400 and an oversized body with 413, never a 500", async () => {
    const app = appThatThrows(new Error("unused"));
    const bad = await request(app).post("/echo").set("Content-Type", "application/json").send("{not json");
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("malformed_json");
    const big = await request(app).post("/echo").set("Content-Type", "application/json").send(JSON.stringify({ pad: "x".repeat(5_000) }));
    expect(big.status).toBe(413);
    expect(big.body.error.code).toBe("payload_too_large");
  });

  it("passes other exposed 4xx errors through as bad_request", async () => {
    const res = await request(appThatThrows(Object.assign(new Error("Unsupported charset"), { status: 415, expose: true }))).get("/boom");
    expect(res.status).toBe(415);
    expect(res.body.error).toMatchObject({ code: "bad_request", message: "Unsupported charset" });
  });

  it("does not treat a non-exposed 4xx as safe to show", async () => {
    const res = await request(appThatThrows(Object.assign(new Error("internal detail"), { status: 400 }))).get("/boom");
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain("internal detail");
  });

  it("hands the error to Express when the response has already started", async () => {
    const next = vi.fn();
    const err = new Error("late");
    errorHandler(err, {} as never, { headersSent: true } as never, next);
    expect(next).toHaveBeenCalledWith(err);
  });
});
