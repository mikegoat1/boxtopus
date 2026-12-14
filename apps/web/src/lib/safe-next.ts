export const DEFAULT_AFTER_LOGIN = "/stores";

/**
 * Validate the `?next=` value the login page redirects to after a successful login.
 * An unchecked value is an OPEN REDIRECT: an attacker mails a victim `/login?next=//evil.example`, the real
 * login page signs them in, then bounces them to a look-alike site. So only plain same-site paths are accepted.
 *
 * Accepted: starts with a single "/", no control characters, no backslash, not protocol-relative ("//"),
 * short, and not the login page itself (that would loop).
 */
export function safeNext(raw: string | null | undefined): string {
  if (!raw) return DEFAULT_AFTER_LOGIN;
  const value = raw.trim();
  if (value.length === 0 || value.length > 200) return DEFAULT_AFTER_LOGIN;
  if (!value.startsWith("/") || value.startsWith("//")) return DEFAULT_AFTER_LOGIN;
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return DEFAULT_AFTER_LOGIN;
  if (value === "/login" || value.startsWith("/login?") || value.startsWith("/login/")) return DEFAULT_AFTER_LOGIN;
  return value;
}
