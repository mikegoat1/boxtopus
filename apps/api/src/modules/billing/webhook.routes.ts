import express, { Router, type RequestHandler } from "express";
import { z } from "zod";
import type { Db } from "@boxtopus/db";
import { HttpError } from "../../http/errors.js";
import { HANDLED_TOPICS, processStripeEvent } from "./process.js";
import type { StripeGateway } from "./stripe-api.js";

const EventSchema = z.object({ id: z.string().min(1), type: z.string().min(1) }).loose();

/**
 * Inbound Stripe webhooks. Server to server: the Stripe-Signature over the RAW body is the only authentication.
 * Must be mounted before express.json(). Unlike Woo, Stripe retries failures for days, so a processing failure
 * answers 5xx on purpose and the event row (status FAILED) is simply processed again on redelivery.
 */
export function stripeWebhookRouter(db: Db, stripe: StripeGateway, limiter: RequestHandler): Router {
  const router = Router();

  router.post("/webhooks/stripe", limiter, express.raw({ type: () => true, limit: "1mb" }), async (req, res) => {
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const signature = req.header("stripe-signature");
    if (!signature) throw new HttpError(400, "invalid_signature", "Missing signature");

    let verified: unknown;
    try {
      verified = stripe.constructEvent(rawBody, signature); // bad signature -> StripeSignatureVerificationError; bad JSON -> SyntaxError
    } catch {
      throw new HttpError(400, "invalid_signature", "Invalid signature");
    }
    const event = EventSchema.safeParse(verified);
    if (!event.success) throw new HttpError(400, "invalid_event", "Unrecognised event");
    const { id, type } = event.data;

    if (!HANDLED_TOPICS.has(type)) {
      req.log.info({ source: "stripe", eventId: id, topic: type }, "webhook ignored: topic not handled");
      res.status(200).json({ ok: true, ignored: true });
      return;
    }

    // Outside any transaction on purpose: a unique violation inside an interactive transaction would abort it.
    const { count } = await db.webhookEvent.createMany({
      data: [{ source: "STRIPE", externalId: id, topic: type, payload: verified as never }],
      skipDuplicates: true,
    });
    const stored = await db.webhookEvent.findUnique({ where: { source_externalId: { source: "STRIPE", externalId: id } }, select: { id: true } });
    const result = stored ? await processStripeEvent(db, stripe, stored.id) : { outcome: "missing" as const };
    const log = { source: "stripe", eventId: id, topic: type, duplicate: count === 0, outcome: result.outcome };

    if (result.outcome === "failed") {
      req.log.error({ ...log, error: result.error }, "stripe event stored but processing failed");
      throw new HttpError(500, "processing_failed", "Could not process the event; it will be retried");
    }
    if (result.outcome === "busy" || result.outcome === "missing") {
      req.log.warn(log, "stripe event could not be processed now");
      throw new HttpError(503, "busy", "Try again");
    }
    req.log.info(log, "webhook received");
    res.status(200).json({ ok: true, duplicate: count === 0 });
  });

  return router;
}
