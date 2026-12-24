/** Only the server reads this setting. The API independently enforces demo access. */
export function demoLogin(env: Record<string, string | undefined>): boolean {
  return env.DEMO_LOGIN === "1";
}
