import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { formatDateTime } from "@/lib/format";
import { getStore } from "@/lib/orders";
import { getWooStatus } from "@/lib/woo";
import { describeWebhookHealth, formatAgo } from "@/lib/woo-status";
import { StatusBanner } from "@/components/status-banner";
import { ConnectionForm } from "./connection-form";
import { SyncActions } from "./sync-actions";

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
        <p className="text-sm text-muted">{name}</p>
      </header>

      <StatusBanner id="health" level={health.level} title={health.title} detail={health.detail} />

      <section aria-labelledby="status">
        <h2 id="status" className="mb-2 text-lg font-medium">
          Status
        </h2>
        <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
          <dt className="text-muted">Shop</dt>
          <dd>{status.siteUrl ?? <span className="text-muted">Not set</span>}</dd>
          <dt className="text-muted">Last webhook received</dt>
          <dd>{when(status.webhook.lastReceivedAt)}</dd>
          <dt className="text-muted">Last full sync</dt>
          <dd>{status.rest.configured ? when(status.lastSyncedAt) : <span className="text-muted">Needs the API key and secret</span>}</dd>
          <dt className="text-muted">Events needing a retry</dt>
          <dd>{status.failedEvents === 0 ? "None" : <strong>{status.failedEvents}</strong>}</dd>
        </dl>
      </section>

      {isOwner ? (
        <>
          <SyncActions storeId={storeId} canSync={status.rest.configured} hasFailures={status.failedEvents > 0} />
          <ConnectionForm storeId={storeId} webhookPath={status.webhookPath} siteUrl={status.siteUrl} webhookConfigured={status.webhook.configured} restConfigured={status.rest.configured} />
        </>
      ) : (
        <p className="text-sm text-muted">Only the store owner can change the connection or run a sync.</p>
      )}
    </>
  );
}
