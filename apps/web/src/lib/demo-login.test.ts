import { describe, expect, it } from "vitest";
import { demoLogin } from "./demo-login";

describe("demoLogin", () => {
  it("enables the public demo only with an explicit flag", () => {
    expect(demoLogin({ DEMO_LOGIN: "1" })).toBe(true);
  });

  it.each([undefined, "", "0", "true"])("stays hidden when DEMO_LOGIN is %j", (value) => {
    expect(demoLogin({ DEMO_LOGIN: value })).toBe(false);
  });
});
