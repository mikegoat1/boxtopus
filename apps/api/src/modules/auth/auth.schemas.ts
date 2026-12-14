import { z } from "zod";
import { MAX_PASSWORD_LENGTH } from "./password.js";

export const LoginBody = z.object({
  // Normalize here so every later step (lookup, uniqueness) sees one canonical form.
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  // No minimum length on LOGIN (an old account may predate today's rules); the maximum caps hashing work.
  password: z.string().min(1).max(MAX_PASSWORD_LENGTH),
});
