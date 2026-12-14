import type { Metadata } from "next";
import { Suspense } from "react";
import { OrdersContent } from "./orders-content";

export const metadata: Metadata = { title: "Orders · Boxtopus" };

export default function OrdersPage({ params, searchParams }: PageProps<"/stores/[storeId]/orders">) {
  return (
    <main className="mx-auto flex min-h-full w-full max-w-5xl flex-col gap-6 px-6 py-12">
      {/* params and searchParams are request data: under Cache Components they are read behind Suspense. */}
      <Suspense fallback={<p className="text-zinc-500">Loading orders…</p>}>
        <OrdersContent params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
