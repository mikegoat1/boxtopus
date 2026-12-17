import type { Metadata } from "next";
import { Suspense } from "react";
import { AppHeader } from "@/components/app-header";
import { AdminContent } from "./admin-content";

export const metadata: Metadata = { title: "Admin · Boxtopus" };

export default function AdminPage() {
  return (
    <>
      <AppHeader current="admin" />
      <main className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-6 px-6 py-10">
        <h1 className="text-2xl font-semibold tracking-tight">Admin</h1>
        {/* Reading the session cookie must sit behind Suspense under Cache Components; the heading above stays static. */}
        <Suspense fallback={<p className="text-muted">Checking your session…</p>}>
          <AdminContent />
        </Suspense>
      </main>
    </>
  );
}
