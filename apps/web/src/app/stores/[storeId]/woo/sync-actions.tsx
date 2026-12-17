"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { summarizeSync, type ReconcileSummary, type ReplaySummary } from "@/lib/woo-status";

type Kind = "reconcile" | "replay";

export function SyncActions({ storeId, canSync, hasFailures }: { storeId: string; canSync: boolean; hasFailures: boolean }) {
  const router = useRouter();
  const [running, setRunning] = useState<Kind | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function run(kind: Kind) {
    setRunning(kind);
    setMessage(null);
    try {
      const res = await fetch(`/api/stores/${encodeURIComponent(storeId)}/woo/${kind}`, { method: "POST" });
      const payload = (await res.json().catch(() => null)) as (ReconcileSummary & ReplaySummary & { error?: { message?: string } }) | null;
      if (!res.ok || !payload) {
        setMessage({ ok: false, text: payload?.error?.message ?? `Failed (HTTP ${res.status}).` });
        return;
      }
      setMessage({ ok: true, text: kind === "reconcile" ? summarizeSync("reconcile", payload) : summarizeSync("replay", payload) });
      router.refresh();
    } catch {
      setMessage({ ok: false, text: "Could not reach the server. Try again." });
    } finally {
      setRunning(null);
    }
  }

  const button = "btn";
  const primary = "btn btn-primary";
  return (
    <section aria-labelledby="actions" className="flex flex-col gap-3">
      <h2 id="actions" className="text-lg font-medium">
        Catch up
      </h2>
      <p className="text-sm text-muted">Boxtopus also does this on its own every few minutes. Use these if you do not want to wait.</p>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => run("reconcile")} disabled={running !== null || !canSync} className={primary} title={canSync ? undefined : "Save the REST API key first"}>
          {running === "reconcile" ? "Syncing…" : "Sync now"}
        </button>
        <button type="button" onClick={() => run("replay")} disabled={running !== null || !hasFailures} className={button}>
          {running === "replay" ? "Retrying…" : "Retry failed events"}
        </button>
      </div>
      <p role="status" aria-live="polite" className={`text-sm ${message?.ok ? "text-emerald-700 dark:text-emerald-300" : "text-red-700 dark:text-red-300"}`}>
        {message?.text}
      </p>
    </section>
  );
}
