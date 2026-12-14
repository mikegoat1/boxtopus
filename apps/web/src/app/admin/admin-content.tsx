import { redirect } from "next/navigation";
import { LogoutButton } from "../logout-button";
import { getSession, getStoreMembers } from "@/lib/api";

/**
 * Authoritative access check for /admin. proxy.ts only does a quick "is there a cookie at all" redirect;
 * THIS asks the API, which also notices expired, revoked and forged sessions.
 */
export async function AdminContent() {
  const session = await getSession();
  if (!session) redirect("/login?next=/admin");

  const owned = session.stores.filter((s) => s.role === "OWNER");

  const header = (
    <div className="flex items-center justify-between gap-4">
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        Signed in as <strong>{session.user.email}</strong>
      </p>
      <LogoutButton />
    </div>
  );

  if (owned.length === 0) {
    return (
      <>
        {header}
        <section aria-labelledby="forbidden" className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
          <h2 id="forbidden" className="font-medium">
            Owners only
          </h2>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            The admin area is for store owners. You are staff
            {session.stores.length > 0 ? ` at ${session.stores.map((s) => s.name).join(", ")}` : ""}.
          </p>
        </section>
      </>
    );
  }

  const withMembers = await Promise.all(owned.map(async (store) => ({ store, members: await getStoreMembers(store.id) })));

  return (
    <>
      {header}
      {withMembers.map(({ store, members }) => (
        <section key={store.id} aria-labelledby={`store-${store.id}`} className="flex flex-col gap-2">
          <h2 id={`store-${store.id}`} className="font-medium">
            {store.name}
          </h2>
          {members === null ? (
            <p className="text-sm text-red-600 dark:text-red-400">Could not load this store&apos;s team.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-zinc-200 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
              {members.map((m) => (
                <li key={m.userId} className="flex items-center justify-between gap-4 px-4 py-2 text-sm">
                  <span>
                    {m.name ?? m.email}
                    {m.name ? <span className="text-zinc-500"> · {m.email}</span> : null}
                  </span>
                  <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-medium dark:bg-zinc-900">{m.role}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </>
  );
}
