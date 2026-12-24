import Link from "next/link";
import { getStore } from "@/lib/orders";
import { getWooStatus } from "@/lib/woo";
import { describeSyncChip } from "@/lib/woo-status";
import { BrandMark } from "@/components/brand/boxtopus-logo";
import { LogoutButton } from "../../logout-button";
import { TopNav } from "./top-nav";

// The label is text, so meaning never depends on the dot's colour.
const DOT = { ok: "bg-emerald-600", warn: "bg-amber-600", info: "bg-zinc-500" } as const;

export async function StoreTopBar({ params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  const store = await getStore(storeId);
  // Not signed in, or not a member: the page itself redirects or 404s, so the bar just stays out of the way.
  if (!store.data) return null;
  const demo = process.env["DEMO_LOGIN"] === "1";
  const woo = demo ? null : await getWooStatus(storeId);
  const chip = woo?.data ? describeSyncChip(woo.data) : null;

  return (
    <header className="sticky top-0 z-10 border-b border-line bg-surface">
      <div className="mx-auto flex w-full max-w-[100rem] flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 sm:h-14 sm:flex-nowrap sm:gap-x-4 sm:px-6 sm:py-0">
        <Link href="/stores" className="flex shrink-0 items-center gap-2 font-semibold tracking-tight">
          <BrandMark size={36} strokeWidth={5} className="text-accent" />
          {/* Words hidden on a phone to leave room for the sync chip; screen readers still get them. */}
          <span className="sr-only sm:not-sr-only">Boxtopus</span>
        </Link>
        {demo ? <span className="text-sm text-muted">Read-only demo</span> : <TopNav storeId={storeId} />}
        <span className="flex-1" />
        {chip ? (
          <Link
            href={`/stores/${encodeURIComponent(storeId)}/woo`}
            className="flex min-w-0 items-center gap-2 rounded-md border border-control px-3 py-1.5 text-sm max-sm:min-h-11"
            title="WooCommerce sync status"
          >
            <span className={`size-2 shrink-0 rounded-full ${DOT[chip.level]}`} aria-hidden="true" />
            <span className="truncate">{chip.label}</span>
          </Link>
        ) : null}
        <span className="hidden text-sm text-muted md:inline">{store.data.store.name}</span>
        <LogoutButton />
      </div>
    </header>
  );
}
