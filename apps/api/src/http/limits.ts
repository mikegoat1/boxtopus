/** One rate-limit rule: at most `limit` hits per `windowMs`. */
export interface LimitRule {
  windowMs: number;
  limit: number;
}

export interface Limits {
  /** Every API request, per IP. A blunt ceiling against floods. Health probes are exempt. */
  general: LimitRule;
  /** Every login attempt, per IP, whatever the email. Stops one machine from trying many accounts. */
  loginPerIp: LimitRule;
  /** FAILED login attempts per IP + email pair. Stops password guessing without letting anyone lock a victim out from another IP. */
  loginPerEmail: LimitRule;
}

export const DEFAULT_LIMITS: Limits = {
  general: { windowMs: 60_000, limit: 300 },
  loginPerIp: { windowMs: 15 * 60_000, limit: 30 },
  loginPerEmail: { windowMs: 15 * 60_000, limit: 5 },
};
