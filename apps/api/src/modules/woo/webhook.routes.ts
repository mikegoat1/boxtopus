import express, { Router, type RequestHandler } from "express";
import type { Db } from "@boxtopus/db";
import { HttpError, notFound, unauthorized } from "../../http/errors.js";
import { decryptSecret } from "./crypto.js";
import { processEvent } from "./process.js";
import { dedupeKey, verifySignature } from "./signature.js";

/** Topics we act on. The topic header is NOT covered by the signature, so anything else is acknowledged and dropped. */
const HANDLED_TOPICS = new Set(["order.created", "order.updated", "order.deleted"]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The body WooCommerce posts (unsigned, form-encoded) when a webhook is created or saved. It only needs a 2xx. */
const CREATION_PING = /^webhook_id=\d+$/;

/**
 * Inbound WooCommerce webhooks. Server to server: the signature over the RAW body is the only authentication, and
 * the store comes from the URL, never from the payload. Must be mounted before express.json().
 */
export function wooWebhookRouter(db: Db, secretsKey: Buffer, limiter: RequestHandler, onOrderProcessed?: () => void): Router {
  const router = Router();

  router.post(
    "/webhooks/woocommerce/:storeId",
    limiter,
    express.raw({ type: () => true, limit: "1mb" }),
    async (req, res) => {
      const storeId = String(req.params["storeId"]);
      if (!UUID.test(storeId)) throw notFound();

      const store = await db.store.findUnique({ where: { id: storeId }, select: { wooWebhookSecretEnc: true } });
      if (!store?.wooWebhookSecretEnc) throw notFound();

      const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const signature = req.header("x-wc-webhook-signature");

      if (!signature) {
        if (CREATION_PING.test(rawBody.toString("utf8"))) {
          res.status(200).json({ ok: true });
          return;
        }
        throw unauthorized("Invalid signature");
      }

      const secret = decryptSecret(store.wooWebhookSecretEnc, secretsKey, `${storeId}:webhook`);
      if (!verifySignature(rawBody, signature, secret)) throw unauthorized("Invalid signature");

      const topic = req.header("x-wc-webhook-topic") ?? "";
      if (!HANDLED_TOPICS.has(topic)) {
        req.log.info({ source: "woocommerce", storeId, topic }, "webhook ignored: topic not handled");
        res.status(200).json({ ok: true, ignored: true });
        return;
      }

      let payload: unknown;
      try {
        payload = JSON.parse(rawBody.toString("utf8"));
      } catch {
        throw new HttpError(400, "invalid_json", "Body is not valid JSON");
      }

      // Outside any transaction on purpose: a unique-violation inside an interactive transaction would abort it.
      const externalId = dedupeKey(storeId, topic, rawBody);
      const { count } = await db.webhookEvent.createMany({
        data: [{ source: "WOOCOMMERCE", externalId, storeId, topic, payload: payload as never }],
        skipDuplicates: true,
      });

      // Apply it now. The event is already durably stored, so whatever happens next is recoverable (replay or
      // reconcile). We answer 200 even if processing fails: Woo has no retry, and it silently DISABLES a webhook after
      // repeated failures, so a transient processing error must not count against the shop's webhook.
      const event = await db.webhookEvent.findUnique({ where: { source_externalId: { source: "WOOCOMMERCE", externalId } }, select: { id: true } });
      const result = event ? await processEvent(db, event.id) : { outcome: "missing" as const };
      const log = { source: "woocommerce", storeId, topic, eventId: event?.id, duplicate: count === 0, outcome: result.outcome };
      if (result.outcome === "failed") req.log.error({ ...log, error: result.error }, "webhook stored but processing failed");
      else req.log.info(log, "webhook received");
      res.status(200).json({ ok: true, duplicate: count === 0 });
      // After the answer is sent, so Woo never waits on it. A failure here is recoverable: the sweep sends what is queued.
      if (result.outcome === "processed") onOrderProcessed?.();
    },
  );

  return router;
}
