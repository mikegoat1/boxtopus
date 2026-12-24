export type NodeEnv = "development" | "test" | "production";

/** Claims every session token must carry; jwtVerify rejects tokens minted for anything else. */
export const SESSION_ISSUER = "boxtopus";
export const SESSION_AUDIENCE = "boxtopus-api";

export interface AuthConfig {
  demo?: boolean;
  /** HS256 signing secret (at least 32 bytes, enforced by the env schema). */
  jwtSecret: string;
  nodeEnv: NodeEnv;
  /** `__Host-` in production: only sent over HTTPS, to this exact host, with Path=/ and no Domain. */
  cookieName: string;
  secureCookies: boolean;
  /** Access token and cookie lifetime. Short on purpose: revocation is via users.token_version. */
  sessionSeconds: number;
}

export function buildAuthConfig(input: { nodeEnv: NodeEnv; jwtSecret: string }): AuthConfig {
  const production = input.nodeEnv === "production";
  return {
    jwtSecret: input.jwtSecret,
    nodeEnv: input.nodeEnv,
    // The __Host- prefix requires Secure, so it cannot be used over plain http://localhost in development.
    cookieName: production ? "__Host-bt_session" : "bt_session",
    secureCookies: production,
    sessionSeconds: 15 * 60,
  };
}
