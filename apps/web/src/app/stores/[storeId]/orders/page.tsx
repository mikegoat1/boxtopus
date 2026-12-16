import type { Metadata } from "next";
import { Suspense } from "react";
import { OrdersContent } from "./orders-content";

export const metadata: Metadata = { title: "Orders · Boxtopus" };

export default function OrdersPage({ params, searchParams }: PageProps<"/stores/[storeId]/orders">) {
  return (
    <main className="mx-auto flex min-h-full w-full max-w-[100rem] flex-col gap-4 px-4 py-6 sm:px-6">
      {/* params and searchParams are request data: under Cache Components they are read behind Suspense. */}
      <Suspense fallback={<p className="text-muted">Loading orders…</p>}>
        <OrdersContent params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
