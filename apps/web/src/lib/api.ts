import "server-only";
import { cookies } from "next/headers";
import { z } from "zod";

/**
 * Server-side access to the Boxtopus API. The web app never touches the database: every read goes through
 * the API, which is the single place that checks who you are and which store you may see.
 *
 * It forwards the visitor's cookie to the API, and the API decides. We trust nothing here beyond the shape.
 */
const API_URL = process.env.API_URL ?? "http://localhost:4000";

const Role = z.enum(["OWNER", "STAFF"]);
export type Role = z.infer<typeof Role>;

const MeSchema = z.object({
  user: z.object({ id: z.string(), email: z.string(), name: z.string().nullable() }),
  stores: z.array(z.object({ id: z.string(), name: z.string(), role: Role })),
});
export type Session = z.infer<typeof MeSchema>;

const MembersSchema = z.object({
  members: z.array(z.object({ userId: z.string(), email: z.string(), name: z.string().nullable(), role: Role })),
});
export type Member = z.infer<typeof MembersSchema>["members"][number];

export async function apiGet<S extends z.ZodType>(path: string, schema: S): Promise<{ status: number; data: z.output<S> | null }> {
  const cookie = (await cookies()).toString();
  const res = await fetch(`${API_URL}${path}`, {
    headers: { cookie, accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(5_000),
  });
  if (!res.ok) return { status: res.status, data: null };
  return { status: res.status, data: schema.parse(await res.json()) };
}

/** The signed-in user and their stores, or null when there is no valid session (never throws for "not logged in"). */
export async function getSession(): Promise<Session | null> {
  const { status, data } = await apiGet("/auth/me", MeSchema);
  if (status === 401) return null;
  if (!data) throw new Error(`Session check failed: the API answered HTTP ${status}`);
  return data;
}

/** Members of a store you OWN. Returns null if the API refuses (the caller decides how to show that). */
export async function getStoreMembers(storeId: string): Promise<Member[] | null> {
  const { data } = await apiGet(`/stores/${encodeURIComponent(storeId)}/members`, MembersSchema);
  return data?.members ?? null;
}
