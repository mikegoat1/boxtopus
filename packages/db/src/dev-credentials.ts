/**
 * LOCAL DEVELOPMENT ONLY. The password every seeded user (@boxtopus.test) logs in with.
 *
 * It is public on purpose: the seed refuses to run anywhere but a local dev database (see seed/guard.ts),
 * so these accounts can never exist in a real environment. The hash is a fixed, pre-computed argon2id
 * hash of the password, which keeps the seed deterministic and keeps password-hashing code out of this
 * package. If the hashing parameters ever change, regenerate it: a test in apps/api fails to remind you
 * (an outdated hash would still log in, and is upgraded on the first login).
 */
export const DEV_USER_PASSWORD = "boxtopus-local-dev";

export const DEV_USER_PASSWORD_HASH =
  "$argon2id$v=19$m=19456,t=2,p=1$wdMc7IHZL971+aUb2noMNw$e2ZzYX2n82l6+5kKtaDHr7ijAgqTqskCRKWGmgSAH5M";
