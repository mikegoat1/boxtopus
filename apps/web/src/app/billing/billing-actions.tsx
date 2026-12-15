"use client";

import { useState } from "react";
import { safeStripeUrl } from "@/lib/billing-view";

const COPY = {
  subscribe: { path: "checkout", label: "Subscribe", busy: "Opening Stripe…" },
  manage: { path: "portal", label: "Manage billing", busy: "Opening Stripe…" },
} as const;

/** Both buttons ask the API for a hosted Stripe page and send the browser there. The API decides price, customer and return address. */
export function BillingActions({ action }: { action: "subscribe" | "manage" | "none" }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (action === "none") return null;
  const copy = COPY[action];

  async function go() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/billing/${copy.path}`, { method: "POST" });
      const payload = (await res.json().catch(() => null)) as { url?: unknown; error?: { message?: string } } | null;
      const url = typeof payload?.url === "string" ? safeStripeUrl(payload.url) : null;
      if (!res.ok || !url) {
        setError(res.status === 404 ? "Billing is not set up on this server yet." : (payload?.error?.message ?? `Could not open Stripe (HTTP ${res.status}).`));
        setBusy(false);
        return;
      }
      window.location.assign(url); // leaving the page: keep the button disabled
    } catch {
      setError("Could not reach the server. Try again.");
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="billing-action" className="flex flex-col gap-3">
      <h2 id="billing-action" className="sr-only">
        Billing actions
      </h2>
      <div>
        <button type="button" onClick={go} disabled={busy} className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-zinc-700">
          {busy ? copy.busy : copy.label}
        </button>
      </div>
      <p role="status" aria-live="polite" className="text-sm text-red-700 dark:text-red-300">
        {error}
      </p>
    </section>
  );
}
