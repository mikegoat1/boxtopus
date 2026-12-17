"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function TopNav({ storeId }: { storeId: string }) {
  const pathname = usePathname();
  const base = `/stores/${encodeURIComponent(storeId)}`;
  const items = [
    { href: `${base}/orders`, label: "Orders" },
    { href: `${base}/woo`, label: "Sync" },
    { href: `${base}/assistant`, label: "Assistant" },
    { href: "/billing", label: "Billing" },
  ];
  return (
    <nav aria-label="Main" className="-mx-2 order-last flex basis-full items-center gap-1 overflow-x-auto sm:order-none sm:mx-0 sm:basis-auto sm:overflow-visible">
      {items.map((item) => {
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`nav-link shrink-0 rounded-md px-3 py-2 text-sm max-sm:py-3 ${active ? "bg-accent-soft font-medium text-accent" : "text-muted hover:text-foreground"}`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
