import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { formatDateTime, formatMoney, formatTime, groupByDay, orderHref, ordersQuery } from "@/lib/format";
import { formatAddress } from "@/lib/address";
import { getOrderDetail, getOrdersPage, getStore, type OrderDetail, type OrderRow } from "@/lib/orders";
import { OrdersFilters, statusLabel } from "./orders-filters";

type SearchParams = Record<string, string | string[] | undefined>;

// One hue per status, no two close together. The label is text, so meaning never depends on colour alone.
const BADGE: Record<string, string> = {
  PENDING: "bg-violet-100 text-violet-900 dark:bg-violet-950 dark:text-violet-200",
  PROCESSING: "bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200",
  ON_HOLD: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  SHIPPED: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  COMPLETED: "bg-teal-100 text-teal-900 dark:bg-teal-950 dark:text-teal-200",
  CANCELLED: "bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200",
  REFUNDED: "bg-stone-200 text-stone-900 dark:bg-stone-800 dark:text-stone-200",
  FAILED: "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200",
};

function StatusBadge({ status }: { status: string }) {
  return <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${BADGE[status] ?? BADGE["CANCELLED"]}`}>{statusLabel(status)}</span>;
}

function ListRow({ order, href, selected, timeZone }: { order: OrderRow; href: string; selected: boolean; timeZone: string }) {
  return (
    <li>
      <Link
        href={href}
        scroll={false}
        aria-current={selected ? "true" : undefined}
        className={`flex items-center gap-3 border-b border-line border-l-4 px-3 py-2 ${selected ? "border-l-accent bg-accent-soft" : "border-l-transparent hover:bg-accent-soft/50"}`}
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium tabular-nums">
            {order.number} <span className="font-normal">· {order.customer.name ?? "No name"}</span>
          </span>
          <span className="block text-xs text-muted tabular-nums">{formatTime(order.placedAt, timeZone)}</span>
        </span>
        <StatusBadge status={order.status} />
        <span className="w-[4.5rem] text-right text-sm tabular-nums">{formatMoney(order.totalCents, order.currency)}</span>
      </Link>
    </li>
  );
}

function Money({ cents, currency }: { cents: number; currency: string }) {
  return <span className="tabular-nums">{formatMoney(cents, currency)}</span>;
}

function LineItems({ detail, currency }: { detail: OrderDetail; currency: string }) {
  return (
    <section aria-labelledby="items-h" className="flex flex-col gap-2">
      <h3 id="items-h" className="text-sm font-medium">
        Items <span className="font-normal text-muted">({detail.items.length})</span>
      </h3>
      {detail.items.length === 0 ? (
        <p className="rounded-lg border border-line bg-surface p-3 text-sm text-muted">This order has no line items.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full text-sm">
            <caption className="sr-only">Items in order {detail.number}</caption>
            <thead className="border-b border-line text-left text-xs text-muted">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">Item</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Qty</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Price</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody>
              {detail.items.map((item) => (
                <tr key={item.id} className="border-b border-line last:border-b-0">
                  <th scope="row" className="px-3 py-2 text-left font-normal">
                    <span className="block break-words font-medium">{item.name}</span>
                    {item.sku ? <span className="block text-xs text-muted">SKU {item.sku}</span> : null}
                  </th>
                  <td className="px-3 py-2 text-right tabular-nums">{item.quantity}</td>
                  <td className="px-3 py-2 text-right"><Money cents={item.unitPriceCents} currency={currency} /></td>
                  <td className="px-3 py-2 text-right"><Money cents={item.totalCents} currency={currency} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Totals({ detail, currency }: { detail: OrderDetail; currency: string }) {
  const row = "flex justify-between gap-6";
  return (
    <section aria-labelledby="totals-h" className="rounded-lg border border-line bg-surface p-3">
      <h3 id="totals-h" className="sr-only">Order totals</h3>
      <dl className="flex flex-col gap-1 text-sm">
        <div className={row}>
          <dt className="text-muted">Subtotal</dt>
          <dd><Money cents={detail.subtotalCents} currency={currency} /></dd>
        </div>
        {detail.discountCents > 0 ? (
          <div className={row}>
            <dt className="text-muted">Discount</dt>
            <dd><span aria-hidden="true">−</span><span className="sr-only">minus </span><Money cents={detail.discountCents} currency={currency} /></dd>
          </div>
        ) : null}
        <div className={row}>
          <dt className="text-muted">Shipping</dt>
          <dd><Money cents={detail.shippingCents} currency={currency} /></dd>
        </div>
        <div className={row}>
          <dt className="text-muted">Tax</dt>
          <dd><Money cents={detail.taxCents} currency={currency} /></dd>
        </div>
        <div className={`${row} mt-1 border-t border-line pt-2 font-semibold`}>
          <dt>Total</dt>
          <dd><Money cents={detail.totalCents} currency={currency} /></dd>
        </div>
      </dl>
    </section>
  );
}

function ShipTo({ address, shippedAt, timeZone }: { address: string[] | null; shippedAt: string | null; timeZone: string }) {
  return (
    <section aria-labelledby="ship-h" className="rounded-lg border border-line bg-surface p-3">
      <h3 id="ship-h" className="text-sm font-medium">Ship to</h3>
      {address ? (
        <address className="mt-1 text-sm not-italic">
          {address.map((line, i) => (
            <span key={i} className="block break-words">{line}</span>
          ))}
        </address>
      ) : (
        <p className="mt-1 text-sm text-muted">No shipping address on this order.</p>
      )}
      {shippedAt ? <p className="mt-2 text-sm text-muted">Shipped {formatDateTime(shippedAt, timeZone)}</p> : null}
    </section>
  );
}

/** The part of the pane that needs the detail call. If it fails, the summary above it still shows. */
async function DetailBody({ storeId, order, timeZone, loginNext }: { storeId: string; order: OrderRow; timeZone: string; loginNext: string }) {
  const result = await getOrderDetail(storeId, order.id);
  if (result.status === 401) redirect(`/login?next=${encodeURIComponent(loginNext)}`);
  if (!result.data) {
    return (
      <p role="alert" className="rounded-lg border border-red-300 p-3 text-sm text-red-700 dark:border-red-900 dark:text-red-300">
        {result.status === 404 ? "This order no longer exists." : "Could not load the items and address for this order. Please try again."}
      </p>
    );
  }
  const detail = result.data.order;
  return (
    <div className="flex flex-col gap-4">
      <LineItems detail={detail} currency={order.currency} />
      <div className="grid gap-4 sm:grid-cols-2">
        <ShipTo address={formatAddress(detail.shippingAddress)} shippedAt={detail.shippedAt} timeZone={timeZone} />
        <Totals detail={detail} currency={order.currency} />
      </div>
    </div>
  );
}

function Detail({ order, storeId, timeZone, backHref, loginNext }: { order: OrderRow; storeId: string; timeZone: string; backHref: string; loginNext: string }) {
  const assistant = `/stores/${encodeURIComponent(storeId)}/assistant?order=${encodeURIComponent(order.number)}`;
  const fact = "flex flex-col gap-0.5 rounded-lg border border-line bg-surface p-3";
  return (
    <section aria-labelledby="order-h" className="flex flex-col gap-4">
      <Link href={backHref} className="self-start rounded-md border border-control px-3 py-2 text-sm font-medium lg:hidden">
        <span aria-hidden="true">← </span>Back to orders
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="order-h" className="text-2xl font-semibold tracking-tight">
          Order {order.number}
        </h2>
        <StatusBadge status={order.status} />
        <span className="flex-1" />
        {process.env["DEMO_LOGIN"] !== "1" && (<Link href={assistant} className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-fg">
          Draft a reply
        </Link>)}
      </div>
      <dl className="grid gap-3 sm:grid-cols-3">
        <div className={fact}>
          <dt className="text-sm text-muted">Customer</dt>
          <dd className="font-medium">{order.customer.name ?? "No name"}</dd>
          <dd className="break-words text-sm text-muted">{order.customer.email ?? "No email"}</dd>
        </div>
        <div className={fact}>
          <dt className="text-sm text-muted">Placed</dt>
          <dd className="font-medium">{formatDateTime(order.placedAt, timeZone)}</dd>
          <dd className="text-sm text-muted">Store time ({timeZone})</dd>
        </div>
        <div className={fact}>
          <dt className="text-sm text-muted">Total</dt>
          <dd className="font-medium tabular-nums">{formatMoney(order.totalCents, order.currency)}</dd>
          <dd className="text-sm text-muted">{order.currency}</dd>
        </div>
      </dl>
      <Suspense fallback={<p className="rounded-lg border border-line bg-surface p-3 text-sm text-muted">Loading items and address…</p>}>
        <DetailBody storeId={storeId} order={order} timeZone={timeZone} loginNext={loginNext} />
      </Suspense>
      {process.env["DEMO_LOGIN"] !== "1" && (<p className="text-xs text-muted">The assistant only writes drafts. Nothing is ever sent for you.</p>)}
    </section>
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
  const selectedId = typeof sp["order"] === "string" && sp["order"].length <= 100 ? sp["order"] : undefined;

  const here = `/stores/${encodeURIComponent(storeId)}/orders`;
  const filterQuery = ordersQuery(sp); // the filters only, reused by the paging links, the row links and the export link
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
  const filtersActive = filterQuery.size > 0;

  const exportHref = `/api/stores/${encodeURIComponent(storeId)}/orders/export.csv${filterQuery.size ? `?${filterQuery}` : ""}`;
  const nextHref = page.data?.nextCursor ? `${here}?${ordersQuery(sp, page.data.nextCursor)}` : null;
  const orders = page.data?.orders ?? [];
  const selected = selectedId ? orders.find((o) => o.id === selectedId) : undefined;
  // Back to the same page of the same filtered list, with no order open.
  const backQuery = new URLSearchParams(filterQuery);
  if (cursor) backQuery.append("cursor", cursor);
  const backHref = `${here}${backQuery.size ? `?${backQuery}` : ""}`;

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Orders</h1>
          <p className="text-sm text-muted">
            {name}. Times are shown in {timezone}.
          </p>
        </div>
        {/* A plain link on purpose: next/link would try to prefetch a download. The browser sends the session cookie. */}
        {process.env["DEMO_LOGIN"] !== "1" && (<a href={exportHref} download className="rounded-md border border-control px-3 py-2 text-sm font-medium">
          Export CSV
        </a>)}
      </header>

      <details open={filtersActive} className={`rounded-lg border border-line bg-surface ${selected ? "hidden lg:block" : ""}`}>
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium">{filtersActive ? "Filters (applied)" : "Filters"}</summary>
        <OrdersFilters storeId={storeId} values={values} />
      </details>

      {!page.data ? (
        <p role="alert" className="rounded-lg border border-red-300 p-4 text-sm text-red-700 dark:border-red-900 dark:text-red-300">
          {page.status === 400 ? "Those filters are not valid. Check the dates and try again." : "Could not load orders. Please try again."}
        </p>
      ) : orders.length === 0 ? (
        <p className="rounded-lg border border-line bg-surface p-4 text-sm text-muted">
          No orders match these filters.{" "}
          <Link href={here} className="underline underline-offset-4">
            Clear filters
          </Link>
        </p>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,30rem)_minmax(0,1fr)]">
          <div className={`flex-col overflow-hidden rounded-lg border border-line bg-surface lg:sticky lg:top-[4.5rem] lg:max-h-[calc(100dvh-5.5rem)] ${selected ? "hidden lg:flex" : "flex"}`}>
            <h2 className="sr-only">Order list, newest first</h2>
            <div className="lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
              {groupByDay(orders, timezone).map((group) => (
                <section key={group.key} aria-label={group.label}>
                  <h3 className="flex items-baseline justify-between border-b border-line bg-background px-3 py-1.5 text-xs font-medium text-muted lg:sticky lg:top-0 lg:z-[1]">
                    <span>{group.label}</span>
                    <span className="tabular-nums">{group.orders.length}</span>
                  </h3>
                  <ul>
                    {group.orders.map((order) => (
                      <ListRow key={order.id} order={order} href={orderHref(here, filterQuery, order.id, cursor)} selected={order.id === selected?.id} timeZone={timezone} />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
            <nav aria-label="Pagination" className="flex shrink-0 items-center justify-between border-t border-line px-3 py-2 text-sm">
              <span className="text-muted">{orders.length} on this page</span>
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
          </div>
          <div className="lg:sticky lg:top-[4.5rem]">
            {selected ? (
              <Detail order={selected} storeId={storeId} timeZone={timezone} backHref={backHref} loginNext={loginNext} />
            ) : (
              <p className="hidden rounded-lg border border-dashed border-control p-6 text-sm text-muted lg:block">
                {selectedId ? "That order is not on this page. Pick one from the list." : "Select an order to see its details here."}
              </p>
            )}
          </div>
        </div>
      )}
    </>
  );
}
