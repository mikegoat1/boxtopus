import { SignJWT, jwtVerify } from "jose";
import { z } from "zod";
import { SESSION_AUDIENCE, SESSION_ISSUER, type AuthConfig } from "./config.js";

/**
 * Session tokens: HS256 JWTs carrying only WHO (sub) and WHICH VERSION (ver), never a role.
 * Per-store roles are read from the database on every request, so a demotion takes effect at once.
 * `ver` must equal users.token_version; logout and password changes bump it, revoking older tokens.
 */
const keys = new Map<string, Uint8Array>();

function keyFor(config: AuthConfig): Uint8Array {
  let key = keys.get(config.jwtSecret);
  if (!key) {
    key = new TextEncoder().encode(config.jwtSecret);
    keys.set(config.jwtSecret, key);
  }
  return key;
}

export interface SessionClaims {
  userId: string;
  tokenVersion: number;
}

const ClaimsSchema = z.object({
  sub: z.uuid(),
  ver: z.number().int().min(0),
});

export function signSession(config: AuthConfig, claims: SessionClaims): Promise<string> {
  return new SignJWT({ ver: claims.tokenVersion })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(claims.userId)
    .setIssuer(SESSION_ISSUER)
    .setAudience(config.demo ? "boxtopus-demo" : SESSION_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${config.sessionSeconds}s`)
    .sign(keyFor(config));
}

/** Returns the claims, or null for ANY problem (bad signature, expired, wrong audience, malformed...). Never throws. */
export async function verifySession(config: AuthConfig, token: string): Promise<SessionClaims | null> {
  try {
    const { payload } = await jwtVerify(token, keyFor(config), {
      // Pin the algorithm: never let the token choose how it is verified.
      algorithms: ["HS256"],
      issuer: SESSION_ISSUER,
      audience: config.demo ? "boxtopus-demo" : SESSION_AUDIENCE,
    });
    const parsed = ClaimsSchema.safeParse(payload);
    return parsed.success ? { userId: parsed.data.sub, tokenVersion: parsed.data.ver } : null;
  } catch {
    return null;
  }
}
