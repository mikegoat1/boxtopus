"use client";

import Link from "next/link";
import { useState } from "react";
import { describeAiFailure, pickOrder, type AiFailure } from "@/lib/assistant";

type Failure = AiFailure | null;

async function post(path: string, body: unknown): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; failure: AiFailure }> {
  try {
    const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok || !data) return { ok: false, failure: describeAiFailure(res.status) };
    return { ok: true, data };
  } catch {
    return { ok: false, failure: { kind: "other", message: "Could not reach the server. Try again." } };
  }
}

function FailureNote({ failure }: { failure: Failure }) {
  if (!failure) return <p role="status" aria-live="polite" />;
  return (
    <p role="status" aria-live="polite" className="text-sm text-red-700 dark:text-red-300">
      {failure.message}{" "}
      {failure.kind === "subscription" ? (
        <Link href="/billing" className="underline underline-offset-4">
          See billing
        </Link>
      ) : null}
    </p>
  );
}

const button = "rounded-md border border-zinc-300 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-zinc-700";
const field = "w-full rounded-md border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700";

export function AssistantPanel({ storeId, initialOrder = "" }: { storeId: string; initialOrder?: string }) {
  const base = `/api/stores/${encodeURIComponent(storeId)}`;
  return (
    <>
      <SummarySection base={base} />
      <ReplySection base={base} initialOrder={initialOrder} />
    </>
  );
}

function SummarySection({ base }: { base: string }) {
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<{ date: string; text: string } | null>(null);
  const [failure, setFailure] = useState<Failure>(null);

  async function run() {
    setBusy(true);
    setFailure(null);
    const result = await post(`${base}/ai/daily-summary`, {});
    if (result.ok) setSummary({ date: String(result.data["date"]), text: String(result.data["summary"]) });
    else setFailure(result.failure);
    setBusy(false);
  }

  return (
    <section aria-labelledby="summary-h" className="flex flex-col gap-3">
      <h2 id="summary-h" className="text-lg font-medium">
        Today&apos;s summary
      </h2>
      <div>
        <button type="button" onClick={run} disabled={busy} className={button}>
          {busy ? "Writing…" : "Summarise today"}
        </button>
      </div>
      <FailureNote failure={failure} />
      {summary ? (
        <div className="rounded-lg border border-zinc-300 p-3 text-sm dark:border-zinc-700">
          <p className="mb-1 text-xs text-zinc-500">AI-written from today&apos;s order numbers ({summary.date}). Check it before relying on it.</p>
          <p className="whitespace-pre-wrap">{summary.text}</p>
        </div>
      ) : null}
    </section>
  );
}

function ReplySection({ base, initialOrder }: { base: string; initialOrder: string }) {
  const [orderNumber, setOrderNumber] = useState(initialOrder);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure>(null);
  const [copied, setCopied] = useState(false);

  async function run(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFailure(null);
    setDraft(null);
    setCopied(false);
    try {
      // The API takes an order id; staff think in order numbers, so find the exact one first.
      const found = await fetch(`${base}/orders?${new URLSearchParams({ q: orderNumber.trim().replace(/^#/, ""), limit: "10" })}`);
      const list = (await found.json().catch(() => null)) as { orders?: Array<{ id: string; number: string }> } | null;
      if (!found.ok) {
        setFailure({ kind: "other", message: "Could not look that order up. Try again." });
        return;
      }
      const order = pickOrder(list?.orders ?? [], orderNumber);
      if (!order) {
        setFailure({ kind: "other", message: `No order numbered "${orderNumber.trim()}" in this store.` });
        return;
      }
      const result = await post(`${base}/ai/draft-reply`, { orderId: order.id, message });
      if (result.ok) setDraft(String(result.data["draft"]));
      else setFailure(result.failure);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (draft === null) return;
    try {
      await navigator.clipboard.writeText(draft);
      setCopied(true);
    } catch {
      setFailure({ kind: "other", message: "Could not copy. Select the text and copy it yourself." });
    }
  }

  return (
    <section aria-labelledby="reply-h" className="flex flex-col gap-3">
      <h2 id="reply-h" className="text-lg font-medium">
        Draft a reply
      </h2>
      <form onSubmit={run} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm">
          Order number
          <input value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} required maxLength={64} placeholder="1001" className={field} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          What the shopper wrote
          <textarea value={message} onChange={(e) => setMessage(e.target.value)} required maxLength={4000} rows={5} className={field} />
        </label>
        <div>
          <button type="submit" disabled={busy || !orderNumber.trim() || !message.trim()} className={button}>
            {busy ? "Drafting…" : "Draft a reply"}
          </button>
        </div>
      </form>
      <FailureNote failure={failure} />
      {draft !== null ? (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-sm">
            Draft: review and edit before you send it. Boxtopus does not send it for you.
            <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={9} className={field} />
          </label>
          <div className="flex items-center gap-3">
            <button type="button" onClick={copy} className={button}>
              Copy draft
            </button>
            <span role="status" aria-live="polite" className="text-sm text-emerald-700 dark:text-emerald-300">
              {copied ? "Copied" : ""}
            </span>
          </div>
        </div>
      ) : null}
    </section>
  );
}
