import { z } from "zod";
import type { OrderStatus } from "@boxtopus/db";
import { decimalToMinor } from "./money.js";

/** Draft and trashed orders are not real orders: ignore them. */
const IGNORED_STATUSES = new Set(["auto-draft", "checkout-draft", "trash"]);

const DEFAULT_STATUSES: Record<string, OrderStatus> = {
  pending: "PENDING",
  processing: "PROCESSING",
  "on-hold": "ON_HOLD",
  completed: "COMPLETED",
  cancelled: "CANCELLED",
  refunded: "REFUNDED",
  failed: "FAILED",
  shipped: "SHIPPED", // not a Woo default; the common custom status shops add
};

export type StatusMapping = { ignore: true } | { status: OrderStatus; externalStatus: string | null };

/** Woo status (with or without the "wc-" prefix) to ours. Unknown custom statuses become PROCESSING and keep the raw value. */
export function mapStatus(wooStatus: string): StatusMapping {
  const raw = wooStatus.startsWith("wc-") ? wooStatus.slice(3) : wooStatus;
  if (IGNORED_STATUSES.has(raw)) return { ignore: true };
  const known = DEFAULT_STATUSES[raw];
  if (known) return { status: known, externalStatus: raw === "shipped" ? raw : null };
  return { status: "PROCESSING", externalStatus: raw };
}

const text = z.string().default("");
const money = z.string().default("");

const WooOrderSchema = z.object({
  id: z.number().int().positive(),
  number: z.string().min(1),
  status: z.string().min(1),
  currency: z.string().length(3),
  date_created_gmt: z.string().min(1),
  date_modified_gmt: z.string().min(1),
  discount_total: money,
  shipping_total: money,
  total_tax: money,
  total: z.string().min(1),
  customer_id: z.number().int().nonnegative().default(0),
  billing: z.object({ first_name: text, last_name: text, email: text, phone: text }).loose().default({ first_name: "", last_name: "", email: "", phone: "" }),
  shipping: z.record(z.string(), z.unknown()).optional(),
  line_items: z.array(
    z.object({
      id: z.number().int(),
      name: z.string(),
      sku: z.string().nullish(),
      quantity: z.number().int().positive(),
      price: z.union([z.number(), z.string()]),
      subtotal: money,
      total: z.string().min(1),
    }),
  ),
});

export interface MappedOrder {
  externalId: string;
  number: string;
  status: OrderStatus;
  externalStatus: string | null;
  currency: string;
  subtotalCents: number;
  discountCents: number;
  shippingCents: number;
  taxCents: number;
  totalCents: number;
  billingName: string | null;
  billingEmail: string | null;
  shippingAddress: Record<string, unknown> | null;
  placedAt: Date;
  externalUpdatedAt: Date;
}
export interface MappedItem {
  externalId: string;
  sku: string | null;
  name: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
}
export interface MappedCustomer {
  externalId: string | null;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
}
export type ParsedWooOrder = { order: MappedOrder; items: MappedItem[]; customer: MappedCustomer | null } | { ignored: string };

/** Woo's *_gmt fields are UTC without a suffix ("2026-12-14T10:00:00"). */
function gmt(value: string): Date {
  const date = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value}Z`);
  if (Number.isNaN(date.getTime())) throw new Error(`invalid woocommerce order: bad date ${JSON.stringify(value)}`);
  return date;
}

const blankToNull = (value: string) => (value.trim() === "" ? null : value.trim());

/** Turn a Woo order payload (webhook body or REST item) into our shapes. Throws on a malformed payload. */
export function parseWooOrder(payload: unknown): ParsedWooOrder {
  const result = WooOrderSchema.safeParse(payload);
  if (!result.success) throw new Error(`invalid WooCommerce order: ${result.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
  const w = result.data;

  const mapped = mapStatus(w.status);
  if ("ignore" in mapped) return { ignored: "draft or trashed order" };

  const cur = w.currency.toUpperCase();
  const discountCents = decimalToMinor(w.discount_total, cur);
  const shippingCents = decimalToMinor(w.shipping_total, cur);
  const taxCents = decimalToMinor(w.total_tax, cur);
  const totalCents = decimalToMinor(w.total, cur);

  const email = blankToNull(w.billing.email)?.toLowerCase() ?? null; // the database CHECKs lowercase
  const firstName = blankToNull(w.billing.first_name);
  const lastName = blankToNull(w.billing.last_name);
  const shipping = w.shipping && Object.values(w.shipping).some((v) => typeof v === "string" && v.trim() !== "") ? w.shipping : null;

  return {
    order: {
      externalId: String(w.id),
      number: w.number,
      status: mapped.status,
      externalStatus: mapped.externalStatus,
      currency: cur,
      // Derived so total = subtotal - discount + shipping + tax always holds (fees and inclusive tax fold into subtotal).
      subtotalCents: totalCents - shippingCents - taxCents + discountCents,
      discountCents,
      shippingCents,
      taxCents,
      totalCents,
      billingName: blankToNull([firstName, lastName].filter(Boolean).join(" ")),
      billingEmail: email,
      shippingAddress: shipping,
      placedAt: gmt(w.date_created_gmt),
      externalUpdatedAt: gmt(w.date_modified_gmt),
    },
    items: w.line_items.map((line) => ({
      externalId: String(line.id),
      sku: line.sku ? line.sku : null,
      name: line.name,
      quantity: line.quantity,
      unitPriceCents: decimalToMinor(String(line.price), cur),
      totalCents: decimalToMinor(line.total, cur),
    })),
    customer:
      w.customer_id > 0 || email
        ? { externalId: w.customer_id > 0 ? String(w.customer_id) : null, email, firstName, lastName, phone: blankToNull(w.billing.phone) }
        : null,
  };
}
