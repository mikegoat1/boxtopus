import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getStore } from "@/lib/orders";
import { AssistantPanel } from "./assistant-panel";

export async function AssistantContent({ params, searchParams }: { params: Promise<{ storeId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { storeId } = await params;
  const sp = await searchParams;
  // An order number handed over from the orders list: only a short plain string is kept, and it just pre-fills a field.
  const initialOrder = typeof sp["order"] === "string" && sp["order"].length <= 40 ? sp["order"] : "";
  const here = `/stores/${encodeURIComponent(storeId)}/assistant`;
  const store = await getStore(storeId);
  if (store.status === 401) redirect(`/login?next=${encodeURIComponent(here)}`);
  if (!store.data) notFound();

  return (
    <>
      <header>
        <p className="text-sm">
          <Link href={`/stores/${encodeURIComponent(storeId)}/orders`} className="underline underline-offset-4">
            ← Orders
          </Link>
        </p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">Assistant</h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">{store.data.store.name}</p>
      </header>
      <p className="rounded-lg border border-zinc-300 bg-zinc-50 p-3 text-sm dark:border-zinc-700 dark:bg-zinc-900">
        The assistant only writes drafts. Nothing is ever sent for you: read each draft, edit it, and send it yourself. It sees this store&apos;s data only.
      </p>
      <AssistantPanel storeId={storeId} initialOrder={initialOrder} />
    </>
  );
}
