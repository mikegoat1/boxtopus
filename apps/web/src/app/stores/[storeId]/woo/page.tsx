import type { Metadata } from "next";
import { Suspense } from "react";
import { WooContent } from "./woo-content";

export const metadata: Metadata = { title: "WooCommerce sync · Boxtopus" };

export default function WooPage({ params }: PageProps<"/stores/[storeId]/woo">) {
  return (
    <main className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-6 px-6 py-12">
      {/* params is request data: under Cache Components it is read behind Suspense. */}
      <Suspense fallback={<p className="text-zinc-500">Loading…</p>}>
        <WooContent params={params} />
      </Suspense>
    </main>
  );
}
