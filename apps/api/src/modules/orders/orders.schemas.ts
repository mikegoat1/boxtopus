import { OrderStatus } from "@boxtopus/db";
import { z } from "zod";
import { decodeCursor } from "./cursor.js";
import { parseBoundary } from "./dates.js";

export const MAX_PAGE_SIZE = 200;
export const DEFAULT_PAGE_SIZE = 50;

const boundary = z
  .string()
  .refine((v) => parseBoundary(v) !== null, "must be a real date (YYYY-MM-DD) or an ISO 8601 instant with an offset, such as 2026-11-01T00:00:00Z");

/** `?status=A&status=B` (an array) or `?status=A,B` (one string): both mean A or B. */
const statuses = z
  .union([z.string(), z.array(z.string())])
  .transform((v) =>
    (Array.isArray(v) ? v : [v])
      .flatMap((s) => s.split(","))
      .map((s) => s.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.enum(OrderStatus)).max(Object.keys(OrderStatus).length));

/**
 * Filters shared by the list and the CSV export, so "what I see" and "what I download" can never disagree.
 * Unknown query parameters are ignored (and can never select a store: the store comes from the URL path).
 */
export const OrderFilterQuery = z.object({
  q: z
    .string()
    .trim()
    .max(100)
    .optional()
    .transform((v) => (v ? v : undefined)),
  status: statuses.optional().transform((v) => v ?? []),
  from: boundary.optional(),
  to: boundary.optional(),
});

export const ListOrdersQuery = OrderFilterQuery.extend({
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
  cursor: z
    .string()
    .optional()
    .transform((raw, ctx) => {
      if (raw === undefined) return undefined;
      const position = decodeCursor(raw);
      if (!position) {
        ctx.addIssue({ code: "custom", message: "is not a valid cursor" });
        return z.NEVER;
      }
      return position;
    }),
});

export const OrderParams = z.object({ orderId: z.uuid() });
