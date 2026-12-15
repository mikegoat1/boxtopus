import { Router } from "express";
import { Role, type Db } from "@boxtopus/db";
import { z } from "zod";
import type { AuthConfig } from "../auth/config.js";
import { getTenant } from "../../http/locals.js";
import { requireAuth } from "../../http/require-auth.js";
import { requireStoreMember } from "../../http/require-store-member.js";
import { getInput, validate } from "../../http/validate.js";
import { blockedHostReason } from "./client.js";
import { encryptSecret } from "./crypto.js";
import { SYNCED_TOPIC } from "./process.js";

const secret = z.string().min(1).max(500);

/** Validate and normalize the shop URL: https only, no credentials, no private host, no query or fragment. */
function siteUrlSchema(allowPrivateHosts: boolean) {
  return z.string().max(500).transform((raw, ctx) => {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      ctx.addIssue({ code: "custom", message: "must be a valid URL" });
      return z.NEVER;
    }
    const okProtocol = url.protocol === "https:" || (allowPrivateHosts && url.protocol === "http:");
    if (!okProtocol) ctx.addIssue({ code: "custom", message: "must start with https://" });
    if (url.username || url.password) ctx.addIssue({ code: "custom", message: "must not contain a username or password" });
    const blocked = allowPrivateHosts ? null : blockedHostReason(url.hostname);
    if (blocked) ctx.addIssue({ code: "custom", message: `host is not allowed (${blocked})` });
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  });
}

/**
 * The store's WooCommerce connection: where the shop is, the webhook signing secret, and the REST API key and
 * secret. OWNER writes; any member can read the STATUS. Secrets go in encrypted and never come back out.
 */
export function wooConnectionRouter(db: Db, config: AuthConfig, secretsKey: Buffer, allowPrivateHosts: boolean): Router {
  const router = Router();
  const auth = requireAuth(db, config);

  const putSchemas = {
    body: z
      .object({ siteUrl: siteUrlSchema(allowPrivateHosts), webhookSecret: secret, consumerKey: secret, consumerSecret: secret })
      .partial()
      .strict()
      .refine((body) => Object.keys(body).length > 0, "send at least one field"),
  };

  async function status(storeId: string) {
    const [store, last, failed] = await Promise.all([
      db.store.findUniqueOrThrow({
        where: { id: storeId },
        select: { externalUrl: true, wooWebhookSecretEnc: true, wooConsumerKeyEnc: true, wooConsumerSecretEnc: true, lastSyncedAt: true },
      }),
      // Only real webhooks: orders pulled by a sync would otherwise hide a webhook Woo has silently disabled.
      db.webhookEvent.aggregate({ where: { storeId, topic: { not: SYNCED_TOPIC } }, _max: { receivedAt: true } }),
      db.webhookEvent.count({ where: { storeId, status: "FAILED" } }),
    ]);
    return {
      siteUrl: store.externalUrl,
      webhookPath: `/webhooks/woocommerce/${storeId}`,
      webhook: { configured: store.wooWebhookSecretEnc !== null, lastReceivedAt: last._max.receivedAt },
      rest: { configured: store.wooConsumerKeyEnc !== null && store.wooConsumerSecretEnc !== null },
      lastSyncedAt: store.lastSyncedAt,
      failedEvents: failed,
    };
  }

  router.get("/stores/:storeId/woo", auth, requireStoreMember(db), async (_req, res) => {
    res.json(await status(getTenant(res).storeId));
  });

  router.put("/stores/:storeId/woo", auth, requireStoreMember(db, [Role.OWNER]), validate(putSchemas), async (_req, res) => {
    const { storeId } = getTenant(res);
    const { body } = getInput<typeof putSchemas>(res);
    // Each value is bound to this store AND this column, so a ciphertext copied elsewhere will not decrypt.
    await db.store.update({
      where: { id: storeId },
      data: {
        ...(body.siteUrl !== undefined && { externalUrl: body.siteUrl }),
        ...(body.webhookSecret !== undefined && { wooWebhookSecretEnc: encryptSecret(body.webhookSecret, secretsKey, `${storeId}:webhook`) }),
        ...(body.consumerKey !== undefined && { wooConsumerKeyEnc: encryptSecret(body.consumerKey, secretsKey, `${storeId}:consumer-key`) }),
        ...(body.consumerSecret !== undefined && { wooConsumerSecretEnc: encryptSecret(body.consumerSecret, secretsKey, `${storeId}:consumer-secret`) }),
      },
    });
    res.json(await status(storeId));
  });

  return router;
}
