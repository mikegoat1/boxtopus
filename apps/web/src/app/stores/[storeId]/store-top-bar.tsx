import Link from "next/link";
import { getStore } from "@/lib/orders";
import { getWooStatus } from "@/lib/woo";
import { describeSyncChip } from "@/lib/woo-status";
import { LogoutButton } from "../../logout-button";
import { TopNav } from "./top-nav";

// The label is text, so meaning never depends on the dot's colour.
const DOT = { ok: "bg-emerald-600", warn: "bg-amber-600", info: "bg-zinc-500" } as const;

export async function StoreTopBar({ params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  const store = await getStore(storeId);
  // Not signed in, or not a member: the page itself redirects or 404s, so the bar just stays out of the way.
  if (!store.data) return null;
  const woo = await getWooStatus(storeId);
  const chip = woo.data ? describeSyncChip(woo.data) : null;

  return (
    <header className="sticky top-0 z-10 border-b border-line bg-surface">
      <div className="mx-auto flex h-14 w-full max-w-[100rem] items-center gap-4 px-4 sm:px-6">
        <Link href="/stores" className="font-semibold tracking-tight">
          Boxtopus
        </Link>
        <TopNav storeId={storeId} />
        <span className="flex-1" />
        {chip ? (
          <Link
            href={`/stores/${encodeURIComponent(storeId)}/woo`}
            className="flex items-center gap-2 rounded-md border border-control px-3 py-1.5 text-sm"
            title="WooCommerce sync status"
          >
            <span className={`size-2 rounded-full ${DOT[chip.level]}`} aria-hidden="true" />
            <span>{chip.label}</span>
          </Link>
        ) : null}
        <span className="hidden text-sm text-muted md:inline">{store.data.store.name}</span>
        <LogoutButton />
      </div>
    </header>
  );
}
