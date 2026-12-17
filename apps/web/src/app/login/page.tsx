import type { Metadata } from "next";
import { Suspense } from "react";
import { BrandMark } from "@/components/brand/boxtopus-logo";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Log in · Boxtopus" };

export default function LoginPage() {
  return (
    <main className="mx-auto flex min-h-full w-full max-w-3xl flex-col items-center gap-6 px-6 py-24">
      <BrandMark size={72} className="text-accent" />
      <h1 className="text-2xl font-semibold tracking-tight">Log in to Boxtopus</h1>
      {/* useSearchParams() (for ?next=) must sit inside a Suspense boundary under Cache Components. */}
      <Suspense fallback={<p className="text-zinc-500">Loading…</p>}>
        <LoginForm />
      </Suspense>
    </main>
  );
}
