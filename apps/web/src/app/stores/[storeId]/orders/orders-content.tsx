import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { formatDateTime, formatMoney, ordersQuery } from "@/lib/format";
import { getOrdersPage, getStore, type OrderRow } from "@/lib/orders";
import { OrdersFilters, statusLabel } from "./orders-filters";

type SearchParams = Record<string, string | string[] | undefined>;

const BADGE: Record<string, string> = {
  PENDING: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  PROCESSING: "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200",
  ON_HOLD: "bg-orange-100 text-orange-900 dark:bg-orange-950 dark:text-orange-200",
  SHIPPED: "bg-indigo-100 text-indigo-900 dark:bg-indigo-950 dark:text-indigo-200",
  COMPLETED: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  CANCELLED: "bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200",
  REFUNDED: "bg-purple-100 text-purple-900 dark:bg-purple-950 dark:text-purple-200",
  FAILED: "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200",
};

function StatusBadge({ status }: { status: string }) {
  // The label is text, so meaning never depends on colour alone.
  return <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${BADGE[status] ?? BADGE["CANCELLED"]}`}>{statusLabel(status)}</span>;
}

function Row({ order, timeZone }: { order: OrderRow; timeZone: string }) {
  return (
    <tr className="border-t border-zinc-200 dark:border-zinc-800">
      <td className="px-3 py-2 font-medium tabular-nums">{order.number}</td>
      <td className="px-3 py-2 whitespace-nowrap text-zinc-600 dark:text-zinc-400">{formatDateTime(order.placedAt, timeZone)}</td>
      <td className="px-3 py-2">
        <StatusBadge status={order.status} />
      </td>
      <td className="px-3 py-2">
        <div>{order.customer.name ?? <span className="text-zinc-500">No name</span>}</div>
        {order.customer.email ? <div className="text-xs text-zinc-500">{order.customer.email}</div> : null}
      </td>
      <td className="px-3 py-2 text-right tabular-nums">{formatMoney(order.totalCents, order.currency)}</td>
    </tr>
  );
}

export async function OrdersContent({
  params,
  searchParams,
}: {
  params: Promise<{ storeId: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { storeId } = await params;
  const sp = await searchParams;
  const cursor = typeof sp["cursor"] === "string" && sp["cursor"].length <= 200 ? sp["cursor"] : undefined;

  const here = `/stores/${encodeURIComponent(storeId)}/orders`;
  const filterQuery = ordersQuery(sp); // the filters only, reused by the paging links and the export link
  const loginNext = `${here}${filterQuery.size ? `?${filterQuery}` : ""}`;

  const store = await getStore(storeId);
  if (store.status === 401) redirect(`/login?next=${encodeURIComponent(loginNext)}`);
  if (!store.data) notFound(); // not a member, or no such store: the API answers both with the same 404

  const page = await getOrdersPage(storeId, ordersQuery(sp, cursor));
  if (page.status === 401) redirect(`/login?next=${encodeURIComponent(loginNext)}`);

  const { name, timezone } = store.data.store;
  const values = {
    q: typeof sp["q"] === "string" ? sp["q"] : "",
    statuses: ([] as string[]).concat(sp["status"] ?? []),
    from: typeof sp["from"] === "string" ? sp["from"] : "",
    to: typeof sp["to"] === "string" ? sp["to"] : "",
  };

  const exportHref = `/api/stores/${encodeURIComponent(storeId)}/orders/export.csv${filterQuery.size ? `?${filterQuery}` : ""}`;
  const nextHref = page.data?.nextCursor ? `${here}?${ordersQuery(sp, page.data.nextCursor)}` : null;

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm">
            <Link href="/stores" className="underline underline-offset-4">
              All stores
            </Link>
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">{name}: orders</h1>
          <p className="text-sm text-zinc-500">Times are shown in {timezone}.</p>
        </div>
        <div className="flex items-center gap-2">
          <Link href={`/stores/${encodeURIComponent(storeId)}/assistant`} className="rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium dark:border-zinc-700">
            Assistant
          </Link>
          <Link href={`/stores/${encodeURIComponent(storeId)}/woo`} className="rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium dark:border-zinc-700">
            WooCommerce sync
          </Link>
          {/* A plain link on purpose: next/link would try to prefetch a download. The browser sends the session cookie. */}
          <a href={exportHref} download className="rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium dark:border-zinc-700">
            Export CSV
          </a>
        </div>
      </header>

      <OrdersFilters storeId={storeId} values={values} />

      {!page.data ? (
        <p role="alert" className="rounded-lg border border-red-300 p-4 text-sm text-red-700 dark:border-red-900 dark:text-red-300">
          {page.status === 400 ? "Those filters are not valid. Check the dates and try again." : "Could not load orders. Please try again."}
        </p>
      ) : page.data.orders.length === 0 ? (
        <p className="rounded-lg border border-zinc-200 p-4 text-sm text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
          No orders match these filters.{" "}
          <Link href={here} className="underline underline-offset-4">
            Clear filters
          </Link>
        </p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <caption className="sr-only">Orders, newest first</caption>
              <thead className="bg-zinc-50 text-xs uppercase tracking-wide text-zinc-500 dark:bg-zinc-900">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">Order</th>
                  <th scope="col" className="px-3 py-2 font-medium">Placed</th>
                  <th scope="col" className="px-3 py-2 font-medium">Status</th>
                  <th scope="col" className="px-3 py-2 font-medium">Customer</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {page.data.orders.map((order) => (
                  <Row key={order.id} order={order} timeZone={timezone} />
                ))}
              </tbody>
            </table>
          </div>
          <nav aria-label="Pagination" className="flex items-center justify-between text-sm">
            <span className="text-zinc-500">{page.data.orders.length} orders on this page, newest first</span>
            <span className="flex gap-4">
              {cursor ? (
                <Link href={`${here}${filterQuery.size ? `?${filterQuery}` : ""}`} className="underline underline-offset-4">
                  First page
                </Link>
              ) : null}
              {nextHref ? (
                <Link href={nextHref} className="underline underline-offset-4">
                  Next page
                </Link>
              ) : null}
            </span>
          </nav>
        </>
      )}
    </>
  );
}
