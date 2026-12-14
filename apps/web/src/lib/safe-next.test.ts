import { describe, expect, it } from "vitest";
import { DEFAULT_AFTER_LOGIN, safeNext } from "./safe-next";

describe("safeNext (open-redirect guard for ?next=)", () => {
  it("keeps ordinary same-site paths, including query strings", () => {
    expect(safeNext("/admin")).toBe("/admin");
    expect(safeNext("/admin/stores/42?tab=members")).toBe("/admin/stores/42?tab=members");
    expect(safeNext("/")).toBe("/");
  });

  it("falls back to the default when there is nothing usable", () => {
    for (const v of [null, undefined, "", "   ", "admin", "login"]) {
      expect(safeNext(v), String(v)).toBe(DEFAULT_AFTER_LOGIN);
    }
  });

  it("refuses anything that could leave this site", () => {
    const hostile = [
      "//evil.example",
      "//evil.example/path",
      "/\\evil.example",
      "\\\\evil.example",
      "https://evil.example",
      "http://evil.example/admin",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "/admin\r\nSet-Cookie: x=1",
      "/admin\u0000",
      "/\t/evil.example",
      "x".repeat(500),
    ];
    for (const v of hostile) expect(safeNext(v), JSON.stringify(v)).toBe(DEFAULT_AFTER_LOGIN);
  });

  it("does not loop back to the login page", () => {
    expect(safeNext("/login")).toBe(DEFAULT_AFTER_LOGIN);
    expect(safeNext("/login?next=/admin")).toBe(DEFAULT_AFTER_LOGIN);
  });
});
