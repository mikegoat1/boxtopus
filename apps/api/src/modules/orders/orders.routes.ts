import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Router } from "express";
import type { Db } from "@boxtopus/db";
import type { AuthConfig } from "../auth/config.js";
import { notFound } from "../../http/errors.js";
import { getTenant } from "../../http/locals.js";
import { requireAuth } from "../../http/require-auth.js";
import { requireStoreMember } from "../../http/require-store-member.js";
import { getInput, validate } from "../../http/validate.js";
import { encodeCursor, type Position } from "./cursor.js";
import { resolveRange } from "./dates.js";
import { CSV_PAGE_SIZE, orderCsvChunks } from "./orders.csv.js";
import { ListOrdersQuery, OrderFilterQuery, OrderParams } from "./orders.schemas.js";
import { getOrder, listOrders } from "./orders.repo.js";

const listSchemas = { query: ListOrdersQuery };
const exportSchemas = { query: OrderFilterQuery };
const detailSchemas = { params: OrderParams };

export function ordersRouter(db: Db, config: AuthConfig): Router {
  const router = Router();

  // Every orders route: signed in, and a member (OWNER or STAFF) of the store named in the URL.
  router.use("/stores/:storeId/orders", requireAuth(db, config), requireStoreMember(db));

  router.get("/stores/:storeId/orders", validate(listSchemas), async (_req, res) => {
    const { storeId, timezone } = getTenant(res);
    const { query } = getInput<typeof listSchemas>(res);

    const page = await listOrders(
      db,
      storeId,
      { q: query.q, statuses: query.status, range: resolveRange({ from: query.from, to: query.to }, timezone) },
      { after: query.cursor, limit: query.limit },
    );

    res.json({
      orders: page.rows.map((o) => ({
        id: o.id,
        number: o.number,
        status: o.status,
        placedAt: o.placedAt,
        customer: { name: o.billingName, email: o.billingEmail },
        totalCents: o.totalCents,
        currency: o.currency,
      })),
      nextCursor: page.next ? encodeCursor(page.next) : null,
    });
  });

  // Registered BEFORE /orders/:orderId, or "export.csv" would be read as an order id.
  router.get("/stores/:storeId/orders/export.csv", validate(exportSchemas), async (req, res) => {
    const { storeId, storeName, timezone } = getTenant(res);
    const { query } = getInput<typeof exportSchemas>(res);
    const filters = { q: query.q, statuses: query.status, range: resolveRange({ from: query.from, to: query.to }, timezone) };
    const fetchPage = (after?: Position) => listOrders(db, storeId, filters, { after, limit: CSV_PAGE_SIZE });

    // Read the first page BEFORE sending any headers: if the database fails here, the client gets an ordinary
    // JSON error instead of a download that silently ends.
    const first = await fetchPage();

    const slug = storeName.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "store";
    const today = Temporal.Now.plainDateISO(timezone).toString();
    res.status(200);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="orders-${slug}-${today}.csv"`);
    res.setHeader("Cache-Control", "no-store");

    try {
      // pipeline() honours backpressure and tears everything down if either side fails or closes.
      await pipeline(Readable.from(orderCsvChunks(first, (after) => fetchPage(after)), { objectMode: false }), res);
    } catch (err) {
      // The response has already started, so there is no way to send an error body. If the client left, that is
      // normal; otherwise log it. pipeline() has already closed the connection, so the client sees an incomplete download.
      if ((err as { code?: string }).code === "ERR_STREAM_PREMATURE_CLOSE") req.log.info("csv export: client disconnected");
      else req.log.error({ err }, "csv export failed mid-stream");
    }
  });

  router.get("/stores/:storeId/orders/:orderId", validate(detailSchemas), async (_req, res) => {
    const { storeId } = getTenant(res);
    const { params } = getInput<typeof detailSchemas>(res);

    const order = await getOrder(db, storeId, params.orderId);
    if (!order) throw notFound(); // not yours and does not exist look identical

    res.json({
      order: {
        id: order.id,
        number: order.number,
        status: order.status,
        externalStatus: order.externalStatus,
        placedAt: order.placedAt,
        shippedAt: order.shippedAt,
        currency: order.currency,
        subtotalCents: order.subtotalCents,
        discountCents: order.discountCents,
        shippingCents: order.shippingCents,
        taxCents: order.taxCents,
        totalCents: order.totalCents,
        customer: { name: order.billingName, email: order.billingEmail },
        shippingAddress: order.shippingAddress,
        items: order.items,
      },
    });
  });

  return router;
}
