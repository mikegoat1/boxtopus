import request from "supertest";
import type { Express } from "express";
import type { Response } from "supertest";

export type Agent = ReturnType<typeof request.agent>;

/** A Supertest agent that has logged in and keeps the session cookie for later requests. */
export async function loginAgent(app: Express, creds: { email: string; password: string | null }): Promise<Agent> {
  const agent = request.agent(app);
  const res = await agent.post("/auth/login").send({ email: creds.email, password: creds.password });
  if (res.status !== 200) {
    throw new Error(`test login failed for ${creds.email}: HTTP ${res.status} ${JSON.stringify(res.body)}`);
  }
  return agent;
}

/** The raw Set-Cookie header line for a cookie name, or undefined. */
export function setCookieLine(res: Response, name: string): string | undefined {
  const header = res.headers["set-cookie"];
  const lines = Array.isArray(header) ? header : header ? [header] : [];
  return lines.find((line) => line.startsWith(`${name}=`));
}

/** Just the `name=value` part, ready to send back in a Cookie header. */
export function cookiePair(line: string): string {
  return line.split(";")[0] ?? "";
}
