import Link from "next/link";

const STEPS = [
  { label: "Foundation", note: "Monorepo, database, seed", done: true },
  { label: "Auth and roles", note: "Login, OWNER / STAFF per store", done: true },
  { label: "Orders dashboard", note: "Search, filter, export CSV", done: true },
];

export default function Home() {
  return (
    <main className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-8 px-6 py-16">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Boxtopus</h1>
        <p className="text-zinc-600 dark:text-zinc-400">
          Order operations for small online stores. This is a placeholder shell; the dashboard
          arrives in Step 3.
        </p>
        <nav aria-label="Primary" className="mt-2 flex gap-4 text-sm font-medium">
          <Link href="/login" className="underline underline-offset-4">
            Log in
          </Link>
          <Link href="/stores" className="underline underline-offset-4">
            Orders
          </Link>
          <Link href="/admin" className="underline underline-offset-4">
            Admin
          </Link>
        </nav>
      </header>

      <section aria-labelledby="progress" className="flex flex-col gap-3">
        <h2 id="progress" className="text-sm font-medium uppercase tracking-wide text-zinc-500">
          Build progress
        </h2>
        <ul className="flex flex-col divide-y divide-zinc-200 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
          {STEPS.map((step) => (
            <li key={step.label} className="flex items-center justify-between gap-4 px-4 py-3">
              <div className="flex flex-col">
                <span className="font-medium">{step.label}</span>
                <span className="text-sm text-zinc-500">{step.note}</span>
              </div>
              <span
                className={
                  step.done
                    ? "rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                    : "rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-medium text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400"
                }
              >
                {step.done ? "Done" : "Planned"}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
