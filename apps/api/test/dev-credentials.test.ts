import request from "supertest";
import { DEV_USER_PASSWORD, DEV_USER_PASSWORD_HASH } from "@boxtopus/db";
import { describe, expect, it } from "vitest";
import { verifyPassword } from "../src/modules/auth/password.js";
import { createUser } from "./helpers/factories.js";
import { useTestApp } from "./helpers/app.js";

describe("local dev credentials used by the seed", () => {
  const ctx = useTestApp();

  it("the fixed hash verifies the documented dev password with CURRENT hashing parameters", async () => {
    // needsRehash: false is the reminder: if the argon2 parameters change, regenerate DEV_USER_PASSWORD_HASH.
    expect(await verifyPassword(DEV_USER_PASSWORD, DEV_USER_PASSWORD_HASH)).toEqual({ ok: true, needsRehash: false });
    expect((await verifyPassword("not-the-dev-password", DEV_USER_PASSWORD_HASH)).ok).toBe(false);
  });

  it("a user carrying that hash can really log in through the API", async () => {
    const user = await createUser(ctx.db, { email: "owner1@boxtopus.test", name: "Seeded", passwordHash: DEV_USER_PASSWORD_HASH });
    const res = await request(ctx.app).post("/auth/login").send({ email: user.email, password: DEV_USER_PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe("owner1@boxtopus.test");
  });
});
