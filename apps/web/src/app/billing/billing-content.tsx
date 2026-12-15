import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/api";
import { getBillingStatus } from "@/lib/billing";
import { checkoutNotice, describeBilling } from "@/lib/billing-view";
import { BillingActions } from "./billing-actions";

const TONE = {
  ok: "border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100",
  warn: "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100",
  info: "border-zinc-300 bg-zinc-50 text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100",
} as const;
// The mark is text, so meaning never depends on colour alone.
const MARK = { ok: "OK", warn: "Check", info: "Info" } as const;

export async function BillingContent({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const here = "/billing";
  const session = await getSession();
  if (!session) redirect(`/login?next=${encodeURIComponent(here)}`);

  // Billing belongs to the OWNER, not to a store, so any store of theirs shows the same answer. Prefer one they own,
  // because only owners can act on it.
  const store = session.stores.find((s) => s.role === "OWNER") ?? session.stores[0];
  if (!store) {
    return (
      <>
        <BackLink />
        <p className="text-zinc-600 dark:text-zinc-400">You are not a member of any store yet, so there is nothing to bill.</p>
      </>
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
      <BackLink />
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Billing</h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">{store.role === "OWNER" ? "Your subscription covers all your stores." : `The subscription of the owner of ${store.name}.`}</p>
      </header>

      {notice ? (
        <p role="status" className="rounded-lg border border-zinc-300 bg-zinc-50 p-3 text-sm dark:border-zinc-700 dark:bg-zinc-900">
          {notice}
        </p>
      ) : null}

      <section aria-labelledby="plan" className={`rounded-lg border p-4 ${TONE[view.level]}`}>
        <h2 id="plan" className="font-medium">
          <span className="mr-2 rounded bg-black/10 px-1.5 py-0.5 text-xs font-semibold uppercase dark:bg-white/15">{MARK[view.level]}</span>
          {view.title}
        </h2>
        <p className="mt-1 text-sm">{view.detail}</p>
      </section>

      <BillingActions action={view.action} />
    </>
  );
}

function BackLink() {
  return (
    <p className="text-sm">
      <Link href="/stores" className="underline underline-offset-4">
        ← Your stores
      </Link>
    </p>
  );
}
