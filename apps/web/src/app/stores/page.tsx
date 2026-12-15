import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getSession } from "@/lib/api";
import { LogoutButton } from "../logout-button";

export const metadata: Metadata = { title: "Your stores · Boxtopus" };

export default function StoresPage() {
  return (
    <main className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-6 px-6 py-16">
      <h1 className="text-2xl font-semibold tracking-tight">Your stores</h1>
      <Suspense fallback={<p className="text-zinc-500">Loading your stores…</p>}>
        <StoresList />
      </Suspense>
    </main>
  );
}

async function StoresList() {
  const session = await getSession();
  if (!session) redirect("/login?next=/stores");
  const isOwner = session.stores.some((s) => s.role === "OWNER");

  return (
    <>
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Signed in as <strong>{session.user.email}</strong>
          {isOwner ? (
            <>
              {" · "}
              <Link href="/admin" className="underline underline-offset-4">
                Admin
              </Link>
              {" · "}
              <Link href="/billing" className="underline underline-offset-4">
                Billing
              </Link>
            </>
          ) : null}
        </p>
        <LogoutButton />
      </div>
      {session.stores.length === 0 ? (
        <p className="text-zinc-600 dark:text-zinc-400">You are not a member of any store yet.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-zinc-200 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
          {session.stores.map((store) => (
            <li key={store.id} className="flex items-center justify-between gap-4 px-4 py-3">
              <div className="flex flex-col">
                <span className="font-medium">{store.name}</span>
                <span className="text-xs text-zinc-500">{store.role === "OWNER" ? "Owner" : "Staff"}</span>
              </div>
              <Link href={`/stores/${store.id}/orders`} className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700">
                View orders
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
