import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { BrandMark } from "@/components/brand/boxtopus-logo";
import { demoLogin } from "@/lib/demo-login";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Log in · Boxtopus" };

/** Waits for a request, so DEMO_LOGIN is read when the server runs and not baked in at build time. */
async function LoginSection() {
  await connection();
  const demo = demoLogin(process.env);
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">{demo ? "Explore Boxtopus" : "Log in to Boxtopus"}</h1>
      <LoginForm demo={demo} />
    </>
  );
}

export default function LoginPage() {
  return (
    <main className="mx-auto flex min-h-full w-full max-w-3xl flex-col items-center gap-6 px-6 py-24">
      <BrandMark size={72} className="text-accent" />
      {/* useSearchParams() (for ?next=) must sit inside a Suspense boundary under Cache Components. */}
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <LoginSection />
      </Suspense>
    </main>
  );
}
