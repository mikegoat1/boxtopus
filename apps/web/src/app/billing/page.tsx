import type { Metadata } from "next";
import { Suspense } from "react";
import { AppHeader } from "@/components/app-header";
import { BillingContent } from "./billing-content";

export const metadata: Metadata = { title: "Billing · Boxtopus" };

export default function BillingPage({ searchParams }: PageProps<"/billing">) {
  return (
    <>
      <AppHeader current="billing" />
      <main className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-6 px-6 py-10">
        {/* searchParams is request data: under Cache Components it is read behind Suspense. */}
        <Suspense fallback={<p className="text-muted">Loading…</p>}>
          <BillingContent searchParams={searchParams} />
        </Suspense>
      </main>
    </>
  );
}
