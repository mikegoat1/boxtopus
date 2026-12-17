import { redirect } from "next/navigation";
import { getSession } from "@/lib/api";
import { getBillingStatus } from "@/lib/billing";
import { checkoutNotice, describeBilling } from "@/lib/billing-view";
import { StatusBanner } from "@/components/status-banner";
import { BillingActions } from "./billing-actions";

export async function BillingContent({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const here = "/billing";
  const session = await getSession();
  if (!session) redirect(`/login?next=${encodeURIComponent(here)}`);

  // Billing belongs to the OWNER, not to a store, so any store of theirs shows the same answer. Prefer one they own,
  // because only owners can act on it.
  const store = session.stores.find((s) => s.role === "OWNER") ?? session.stores[0];
  if (!store) {
    return (
      <p className="text-muted">You are not a member of any store yet, so there is nothing to bill.</p>
    );
  }
  const billing = await getBillingStatus(store.id);
  if (billing.status === 401) redirect(`/login?next=${encodeURIComponent(here)}`);
  if (!billing.data) throw new Error(`Billing status failed: the API answered HTTP ${billing.status}`);

  const sp = await searchParams;
  const checkout = typeof sp["checkout"] === "string" ? sp["checkout"] : undefined;
  const notice = checkoutNotice(checkout, billing.data.hasAccess);
  const view = describeBilling(billing.data);

  return (
    <>
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Billing</h1>
        <p className="text-sm text-muted">{store.role === "OWNER" ? "Your subscription covers all your stores." : `The subscription of the owner of ${store.name}.`}</p>
      </header>

      {notice ? (
        <p role="status" className="rounded-lg border border-line bg-surface p-3 text-sm">
          {notice}
        </p>
      ) : null}

      <StatusBanner id="plan" level={view.level} title={view.title} detail={view.detail} />

      <BillingActions action={view.action} />
    </>
  );
}
