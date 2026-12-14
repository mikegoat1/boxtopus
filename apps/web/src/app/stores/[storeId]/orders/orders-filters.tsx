import Link from "next/link";
import { ORDER_STATUSES } from "@/lib/orders";

export function statusLabel(status: string): string {
  const text = status.toLowerCase().replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export interface FilterValues {
  q: string;
  statuses: string[];
  from: string;
  to: string;
}

/**
 * Plain GET form: the filters live in the URL, so a filtered view can be bookmarked, shared, refreshed and
 * exported, and it works with no client-side JavaScript at all.
 */
export function OrdersFilters({ storeId, values }: { storeId: string; values: FilterValues }) {
  const action = `/stores/${encodeURIComponent(storeId)}/orders`;
  const input = "rounded-md border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700";
  return (
    <form method="get" action={action} className="flex flex-col gap-4 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <div className="flex flex-col gap-1">
        <label htmlFor="q" className="text-sm font-medium">
          Search
        </label>
        <input id="q" name="q" type="search" defaultValue={values.q} placeholder="Order number, name or email" maxLength={100} className={input} />
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium">Status</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {ORDER_STATUSES.map((status) => (
            <label key={status} className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" name="status" value={status} defaultChecked={values.statuses.includes(status)} />
              {statusLabel(status)}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="flex flex-wrap gap-4">
        <div className="flex flex-col gap-1">
          <label htmlFor="from" className="text-sm font-medium">
            From
          </label>
          <input id="from" name="from" type="date" defaultValue={values.from} className={input} />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="to" className="text-sm font-medium">
            To (inclusive)
          </label>
          <input id="to" name="to" type="date" defaultValue={values.to} className={input} />
        </div>
      </div>

      <div className="flex items-center gap-3">
        <button type="submit" className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white dark:bg-zinc-100 dark:text-zinc-900">
          Apply filters
        </button>
        <Link href={action} className="text-sm underline underline-offset-4">
          Clear
        </Link>
      </div>
    </form>
  );
}
