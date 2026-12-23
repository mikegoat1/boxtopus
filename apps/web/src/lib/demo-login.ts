export type DemoLogin = { email: string; password: string };

/**
 * The public login of the seeded demo data (packages/db seed; also in the README). Shown on the login page only when
 * DEMO_LOGIN=1, so a deployment with real stores never advertises it.
 */
export function demoLogin(env: Record<string, string | undefined>): DemoLogin | null {
  if (env.DEMO_LOGIN !== "1") return null;
  return { email: "owner1@boxtopus.test", password: "boxtopus-local-dev" };
}
