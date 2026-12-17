import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getSession } from "@/lib/api";
import { AppHeader } from "@/components/app-header";

export const metadata: Metadata = { title: "Your stores · Boxtopus" };

export default function StoresPage() {
  return (
    <>
      <AppHeader current="stores" />
      <main className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-6 px-6 py-10">
        <h1 className="text-2xl font-semibold tracking-tight">Your stores</h1>
        <Suspense fallback={<p className="text-muted">Loading your stores…</p>}>
          <StoresList />
        </Suspense>
      </main>
    </>
  );
}

async function StoresList() {
  const session = await getSession();
  if (!session) redirect("/login?next=/stores");

  return (
    <>
      <p className="text-sm text-muted">
        Signed in as <strong>{session.user.email}</strong>
      </p>
      {session.stores.length === 0 ? (
        <p className="text-muted">You are not a member of any store yet.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line rounded-lg border border-line bg-surface">
          {session.stores.map((store) => (
            <li key={store.id} className="flex items-center justify-between gap-4 px-4 py-3">
              <div className="flex flex-col">
                <span className="font-medium">{store.name}</span>
                <span className="text-xs text-muted">{store.role === "OWNER" ? "Owner" : "Staff"}</span>
              </div>
              <Link href={`/stores/${store.id}/orders`} className="btn">
                View orders
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
