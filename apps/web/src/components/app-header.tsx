import { connection } from "next/server";
import { Suspense } from "react";
import Link from "next/link";
import { BrandMark } from "@/components/brand/boxtopus-logo";
import { LogoutButton } from "@/app/logout-button";

const ITEMS = [
  { key: "stores", href: "/stores", label: "Your stores" },
  { key: "billing", href: "/billing", label: "Billing" },
  { key: "admin", href: "/admin", label: "Admin" },
] as const;

/**
 * The top bar for the pages that belong to the account rather than to one store (Your stores, Billing, Admin), so
 * they look like the rest of the app. It reads no session: the pages it sits on already refuse anyone who should not
 * be there, and Admin answers staff with a plain "Owners only".
 */
export function AppHeader({ current }: { current: (typeof ITEMS)[number]["key"] }) {
  return <Suspense fallback={null}><AccountHeader current={current} /></Suspense>;
}

async function AccountHeader({ current }: { current: (typeof ITEMS)[number]["key"] }) {
  await connection();
  const items = process.env["DEMO_LOGIN"] === "1" ? ITEMS.filter((item) => item.key === "stores") : ITEMS;
  return (
    <header className="sticky top-0 z-10 border-b border-line bg-surface">
      <div className="mx-auto flex w-full max-w-[100rem] flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 sm:h-14 sm:flex-nowrap sm:gap-x-4 sm:px-6 sm:py-0">
        <Link href="/stores" className="flex shrink-0 items-center gap-2 font-semibold tracking-tight">
          <BrandMark size={36} strokeWidth={5} className="text-accent" />
          <span className="sr-only sm:not-sr-only">Boxtopus</span>
        </Link>
        <nav aria-label="Account" className="-mx-2 order-last flex basis-full items-center gap-1 overflow-x-auto sm:order-none sm:mx-0 sm:basis-auto sm:overflow-visible">
          {items.map((item) => (
            <Link
              key={item.key}
              href={item.href}
              aria-current={item.key === current ? "page" : undefined}
              className={`nav-link shrink-0 rounded-md px-3 py-2 text-sm max-sm:py-3 ${item.key === current ? "bg-accent-soft font-medium text-accent" : "text-muted hover:text-foreground"}`}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <span className="flex-1" />
        <LogoutButton />
      </div>
    </header>
  );
}
