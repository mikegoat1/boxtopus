import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { formatDateTime } from "@/lib/format";
import { getStore } from "@/lib/orders";
import { getWooStatus } from "@/lib/woo";
import { describeWebhookHealth, formatAgo } from "@/lib/woo-status";
import { ConnectionForm } from "./connection-form";
import { SyncActions } from "./sync-actions";

const TONE = {
  ok: "border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100",
  warn: "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100",
  info: "border-zinc-300 bg-zinc-50 text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100",
} as const;

// The mark is text, so meaning never depends on colour alone.
const MARK = { ok: "OK", warn: "Check", info: "Info" } as const;

export async function WooContent({ params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  const here = `/stores/${encodeURIComponent(storeId)}/woo`;

  const store = await getStore(storeId);
  if (store.status === 401) redirect(`/login?next=${encodeURIComponent(here)}`);
  if (!store.data) notFound();
  const woo = await getWooStatus(storeId);
  if (woo.status === 401) redirect(`/login?next=${encodeURIComponent(here)}`);
  if (!woo.data) notFound();

  const { name, role, timezone } = store.data.store;
  const status = woo.data;
  const isOwner = role === "OWNER";
  const now = new Date();
  const health = describeWebhookHealth(status.webhook, now, { canSync: isOwner });
  const when = (iso: string | null) => (iso ? `${formatDateTime(iso, timezone)} (${formatAgo(iso, now)})` : "Never");

  return (
    <>
      <header>
        <p className="text-sm">
          <Link href={`/stores/${encodeURIComponent(storeId)}/orders`} className="underline underline-offset-4">
            ← Orders
          </Link>
        </p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">WooCommerce sync</h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">{name}</p>
      </header>

      <section aria-labelledby="health" className={`rounded-lg border p-4 ${TONE[health.level]}`}>
        <h2 id="health" className="font-medium">
          <span className="mr-2 rounded bg-black/10 px-1.5 py-0.5 text-xs font-semibold uppercase dark:bg-white/15">{MARK[health.level]}</span>
          {health.title}
        </h2>
        <p className="mt-1 text-sm">{health.detail}</p>
      </section>

      <section aria-labelledby="status">
        <h2 id="status" className="mb-2 text-lg font-medium">
          Status
        </h2>
        <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
          <dt className="text-zinc-600 dark:text-zinc-400">Shop</dt>
          <dd>{status.siteUrl ?? <span className="text-zinc-500">Not set</span>}</dd>
          <dt className="text-zinc-600 dark:text-zinc-400">Last webhook received</dt>
          <dd>{when(status.webhook.lastReceivedAt)}</dd>
          <dt className="text-zinc-600 dark:text-zinc-400">Last full sync</dt>
          <dd>{status.rest.configured ? when(status.lastSyncedAt) : <span className="text-zinc-500">Needs the API key and secret</span>}</dd>
          <dt className="text-zinc-600 dark:text-zinc-400">Events needing a retry</dt>
          <dd>{status.failedEvents === 0 ? "None" : <strong>{status.failedEvents}</strong>}</dd>
        </dl>
      </section>

      {isOwner ? (
        <>
          <SyncActions storeId={storeId} canSync={status.rest.configured} hasFailures={status.failedEvents > 0} />
          <ConnectionForm storeId={storeId} webhookPath={status.webhookPath} siteUrl={status.siteUrl} webhookConfigured={status.webhook.configured} restConfigured={status.rest.configured} />
        </>
      ) : (
        <p className="text-sm text-zinc-600 dark:text-zinc-400">Only the store owner can change the connection or run a sync.</p>
      )}
    </>
  );
}
