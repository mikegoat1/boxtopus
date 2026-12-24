"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { safeNext } from "@/lib/safe-next";

function messageFor(status: number): string {
  if (status === 401) return "That email and password don't match.";
  if (status === 429) return "Too many attempts. Wait a few minutes and try again.";
  if (status === 400) return "Enter your email and your password.";
  return "Something went wrong. Please try again.";
}

export function LoginForm({ demo }: { demo: boolean }) {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function signIn(email: unknown, password: unknown) {
    setError(null);
    setPending(true);
    try {
      // Same origin: Next forwards /api/* to the Express API, and the browser keeps the HttpOnly session cookie.
      const res = await fetch(demo ? "/api/auth/demo" : "/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(demo ? {} : { email, password }),
      });
      if (res.ok) {
        router.replace(demo ? "/stores" : safeNext(params.get("next")));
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

  if (demo) {
    return (
      <section className="flex w-full max-w-sm flex-col gap-4 text-center">
        <p className="text-muted">Explore a sample store. Filter orders and open a receipt. All customers and orders are fictional.</p>
        {error ? <p role="alert">{error}</p> : null}
        <button type="button" disabled={pending} onClick={() => void signIn(null, null)} className="btn btn-primary">
          {pending ? "Opening…" : "Open the demo"}
        </button>
        <p className="text-sm text-muted">Read-only access · No account needed</p>
      </section>
    );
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
    </form>
  );
}
