import { describe, expect, it } from "vitest";
import { demoLogin } from "./demo-login";

describe("demoLogin", () => {
  it("returns the seeded owner login when DEMO_LOGIN=1", () => {
    expect(demoLogin({ DEMO_LOGIN: "1" })).toEqual({ email: "owner1@boxtopus.test", password: "boxtopus-local-dev" });
  });

  it.each([undefined, "", "0", "true"])("stays hidden when DEMO_LOGIN is %j", (value) => {
    expect(demoLogin({ DEMO_LOGIN: value })).toBeNull();
  });
});
