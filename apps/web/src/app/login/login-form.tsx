"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { DemoLogin } from "@/lib/demo-login";
import { safeNext } from "@/lib/safe-next";

function messageFor(status: number): string {
  if (status === 401) return "That email and password don't match.";
  if (status === 429) return "Too many attempts. Wait a few minutes and try again.";
  if (status === 400) return "Enter your email and your password.";
  return "Something went wrong. Please try again.";
}

export function LoginForm({ demo }: { demo: DemoLogin | null }) {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function signIn(email: unknown, password: unknown) {
    setError(null);
    setPending(true);
    try {
      // Same origin: Next forwards /api/* to the Express API, and the browser keeps the HttpOnly session cookie.
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (res.ok) {
        router.replace(safeNext(params.get("next")));
        router.refresh();
        return;
      }
      setError(messageFor(res.status));
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void signIn(form.get("email"), form.get("password"));
  }

  return (
    <form onSubmit={onSubmit} className="flex w-full max-w-sm flex-col gap-3" noValidate>
      <div className="flex flex-col gap-1">
        <label htmlFor="email" className="text-sm font-medium">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          required
          className="field"
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="password" className="text-sm font-medium">
          Password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className="field"
        />
      </div>
      {error ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={pending}
        className="btn btn-primary"
      >
        {pending ? "Signing in…" : "Sign in"}
      </button>
      {demo ? (
        <section aria-labelledby="demo-heading" className="mt-3 flex flex-col gap-3 border-t border-line pt-5 text-sm">
          <h2 id="demo-heading" className="font-medium">
            Just looking around?
          </h2>
          <p className="text-muted">This is a demo with made-up orders and customers. Use this login, or open it in one click.</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-muted">Email</dt>
            <dd className="font-mono break-all select-all">{demo.email}</dd>
            <dt className="text-muted">Password</dt>
            <dd className="font-mono break-all select-all">{demo.password}</dd>
          </dl>
          <button type="button" disabled={pending} onClick={() => void signIn(demo.email, demo.password)} className="btn">
            Open the demo
          </button>
        </section>
      ) : null}
    </form>
  );
}
