"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

interface Props {
  storeId: string;
  webhookPath: string;
  siteUrl: string | null;
  webhookConfigured: boolean;
  restConfigured: boolean;
}

const input = "w-full rounded-md border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700";

export function ConnectionForm({ storeId, webhookPath, siteUrl, webhookConfigured, restConfigured }: Props) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    // Only send what was typed: a blank secret field means "keep the saved one", never "erase it".
    const body: Record<string, string> = {};
    for (const key of ["siteUrl", "webhookSecret", "consumerKey", "consumerSecret"]) {
      const value = String(data.get(key) ?? "").trim();
      if (value) body[key] = value;
    }
    if (Object.keys(body).length === 0) {
      setMessage({ ok: false, text: "Nothing to save: fill in at least one field." });
      return;
    }

    setPending(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/stores/${encodeURIComponent(storeId)}/woo`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        setMessage({ ok: false, text: payload?.error?.message ?? `Could not save (HTTP ${res.status}).` });
        return;
      }
      form.reset(); // clear the secrets from the page as soon as they are saved
      setMessage({ ok: true, text: "Saved. Secrets are stored encrypted and are never shown again." });
      router.refresh();
    } catch {
      setMessage({ ok: false, text: "Could not reach the server. Try again." });
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-labelledby="connection" className="flex flex-col gap-4">
      <h2 id="connection" className="text-lg font-medium">
        Connection
      </h2>

      <div className="rounded-lg border border-zinc-200 p-4 text-sm dark:border-zinc-800">
        <p className="font-medium">1. Add the webhook in WooCommerce</p>
        <p className="mt-1 text-zinc-600 dark:text-zinc-400">
          Settings, Advanced, Webhooks, Add webhook. Topic: <code>Order created</code> and again for <code>Order updated</code>. Delivery URL: your Boxtopus API address plus
        </p>
        <p className="mt-2 break-all rounded bg-zinc-100 px-2 py-1 font-mono text-xs dark:bg-zinc-900">{webhookPath}</p>
        <p className="mt-2 text-zinc-600 dark:text-zinc-400">Use the same secret you save below.</p>
      </div>

      <form onSubmit={save} className="flex flex-col gap-4" autoComplete="off">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Shop address</span>
          <input name="siteUrl" type="url" inputMode="url" placeholder="https://shop.example.com" defaultValue={siteUrl ?? ""} className={input} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Webhook secret {webhookConfigured ? <span className="font-normal text-zinc-500">(saved; type to replace)</span> : null}</span>
          <input name="webhookSecret" type="password" autoComplete="new-password" className={input} />
        </label>
        <fieldset className="flex flex-col gap-4 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
          <legend className="px-1 text-sm font-medium">
            REST API key {restConfigured ? <span className="font-normal text-zinc-500">(saved; type to replace)</span> : null}
          </legend>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">Create it in WooCommerce under Settings, Advanced, REST API, with Read permission. It lets Boxtopus catch up on orders a webhook missed.</p>
          <label className="flex flex-col gap-1 text-sm">
            <span>Consumer key</span>
            <input name="consumerKey" type="password" autoComplete="new-password" className={input} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span>Consumer secret</span>
            <input name="consumerSecret" type="password" autoComplete="new-password" className={input} />
          </label>
        </fieldset>

        <div className="flex items-center gap-4">
          <button type="submit" disabled={pending} className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900">
            {pending ? "Saving…" : "Save connection"}
          </button>
          <p role="status" aria-live="polite" className={`text-sm ${message?.ok ? "text-emerald-700 dark:text-emerald-300" : "text-red-700 dark:text-red-300"}`}>
            {message?.text}
          </p>
        </div>
      </form>
    </section>
  );
}
