import type { Db } from "@boxtopus/db";
import { hashPassword, verifyAgainstDummy, verifyPassword } from "./password.js";

export interface LoggedInUser {
  id: string;
  email: string;
  name: string | null;
  tokenVersion: number;
}

/**
 * Check an email and password. Returns the user, or null for ANY failure.
 *
 * Unknown emails AND accounts with no password (seeded or invited) are verified against a dummy hash made
 * with the same parameters, so "no such account" takes as long as "wrong password". Otherwise the response
 * time would reveal which emails have accounts.
 */
export async function authenticate(db: Db, email: string, password: string): Promise<LoggedInUser | null> {
  const user = await db.user.findUnique({
    where: { email },
    select: { id: true, email: true, name: true, tokenVersion: true, passwordHash: true },
  });

  if (!user?.passwordHash) {
    await verifyAgainstDummy(password);
    return null;
  }

  const result = await verifyPassword(password, user.passwordHash);
  if (!result.ok) return null;

  if (result.needsRehash) {
    // The hash was made with older or weaker parameters; upgrade it while we have the plain password.
    await db.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(password) } });
  }
  return { id: user.id, email: user.email, name: user.name, tokenVersion: user.tokenVersion };
}

/** Bump the version: every token issued so far stops working. Only if the caller's version is still current. */
export async function revokeSessions(db: Db, userId: string, currentVersion: number): Promise<void> {
  await db.user.updateMany({
    where: { id: userId, tokenVersion: currentVersion },
    data: { tokenVersion: { increment: 1 } },
  });
}
