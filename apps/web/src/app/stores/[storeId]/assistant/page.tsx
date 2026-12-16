import type { Metadata } from "next";
import { Suspense } from "react";
import { AssistantContent } from "./assistant-content";

export const metadata: Metadata = { title: "Assistant · Boxtopus" };

export default function AssistantPage({ params, searchParams }: PageProps<"/stores/[storeId]/assistant">) {
  return (
    <main className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-6 px-6 py-12">
      {/* params is request data: under Cache Components it is read behind Suspense. */}
      <Suspense fallback={<p className="text-zinc-500">Loading…</p>}>
        <AssistantContent params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
