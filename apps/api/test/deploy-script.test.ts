import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

const SCRIPT = resolve(import.meta.dirname, "../../../deploy/cloud-run/deploy.sh");
const REPO_ROOT = resolve(import.meta.dirname, "../../..");

/**
 * The deploy script is tested against a FAKE `gcloud` that only records what it was asked to do. Nothing here talks to
 * Google. It proves the script's logic (dry run by default, order of steps, safety limits), not that real Cloud Run accepts it.
 */
let dir: string;
let logFile: string;

function writeFakeGcloud(opts: { webUrl?: string } = {}) {
  const bin = join(dir, "bin");
  mkdirSync(bin, { recursive: true });
  const fake = `#!/usr/bin/env bash
echo "$*" >> "${logFile}"
case "$*" in
  "projects describe"*) echo 123456789 ;;
  *"run services describe boxtopus-api"*) echo "https://boxtopus-api-123456789.us-central1.run.app" ;;
  *"run services describe boxtopus-web"*) echo "${opts.webUrl ?? "https://boxtopus-web-123456789.us-central1.run.app"}" ;;
  *"artifacts repositories describe"*) exit 1 ;;
esac
exit 0
`;
  writeFileSync(join(bin, "gcloud"), fake);
  chmodSync(join(bin, "gcloud"), 0o755);
  return bin;
}

function runScript(args: string[], env: Record<string, string> = {}, fake = writeFakeGcloud()) {
  const result = spawnSync("bash", [SCRIPT, ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env: { PATH: `${fake}:${process.env["PATH"] ?? ""}`, HOME: dir, TAG: "abc1234", ...env },
  });
  let calls: string[] = [];
  try {
    calls = readFileSync(logFile, "utf8").split("\n").filter(Boolean);
  } catch {
    /* no calls */
  }
  return { status: result.status, out: `${result.stdout}${result.stderr}`, calls };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bx-deploy-"));
  logFile = join(dir, "calls.log");
});

describe("deploy.sh", () => {
  it("is a dry run by default: it prints the plan and makes no change", () => {
    const { status, out, calls } = runScript([], { PROJECT_ID: "demo-proj" });
    expect(status).toBe(0);
    expect(out).toContain("DRY RUN");
    expect(out).toContain("https://boxtopus-api-123456789.us-central1.run.app");
    // The only thing it may ask Google is a read: the project number.
    expect(calls).toEqual(["projects describe demo-proj --format=value(projectNumber)"]);
  });

  it("refuses to run without a project id", () => {
    const { status, out } = runScript([], {});
    expect(status).not.toBe(0);
    expect(out).toMatch(/PROJECT_ID/);
  });

  it("refuses a region outside the free tier unless forced", () => {
    const refused = runScript([], { PROJECT_ID: "p", REGION: "europe-west1" });
    expect(refused.status).toBe(2);
    expect(refused.out).toMatch(/free-tier/);
    const forced = runScript([], { PROJECT_ID: "p", REGION: "europe-west1", FORCE_REGION: "1" });
    expect(forced.status).toBe(0);
  });

  it("rejects an unknown flag instead of ignoring it", () => {
    expect(runScript(["--aply"], { PROJECT_ID: "p" }).status).toBe(2);
  });

  it("with --apply: migrates BEFORE the API starts, builds the web image only after the API is deployed", () => {
    const { status, calls } = runScript(["--apply"], { PROJECT_ID: "demo-proj" });
    expect(status).toBe(0);
    const index = (needle: string) => calls.findIndex((c) => c.includes(needle));
    const order = [
      index("services enable"),
      index("artifacts repositories create"),
      index("builds submit . --config deploy/cloud-run/cloudbuild.api.yaml"),
      index("run jobs deploy boxtopus-migrate"),
      index("run jobs execute boxtopus-migrate"),
      index("run deploy boxtopus-api"),
      index("builds submit . --config deploy/cloud-run/cloudbuild.web.yaml"),
      index("run deploy boxtopus-web"),
    ];
    expect(order.every((i) => i >= 0), JSON.stringify(order)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(calls.join("\n")).toContain("--wait"); // the migration must finish before the API deploy
  });

  it("with --apply: pins one instance on both services, sets production flags, and bakes in the right addresses", () => {
    const { calls } = runScript(["--apply"], { PROJECT_ID: "demo-proj" });
    const api = calls.find((c) => c.startsWith("run deploy boxtopus-api")) ?? "";
    const web = calls.find((c) => c.startsWith("run deploy boxtopus-web")) ?? "";
    for (const deploy of [api, web]) expect(deploy).toContain("--max-instances 1");
    expect(api).toContain("NODE_ENV=production");
    expect(api).toContain("LOG_FORMAT=gcp");
    expect(api).toContain("WOO_SYNC_INTERVAL_MINUTES=0");
    expect(api).toContain("ALLOWED_ORIGINS=https://boxtopus-web-123456789.us-central1.run.app");
    expect(api).toContain("--port 4000");
    expect(web).toContain("--port 3000");
    const webBuild = calls.find((c) => c.includes("cloudbuild.web.yaml")) ?? "";
    expect(webBuild).toContain("_API_URL=https://boxtopus-api-123456789.us-central1.run.app");
  });

  it("never puts a secret VALUE on a command line, only references to Secret Manager", () => {
    const { calls, out } = runScript(["--apply"], { PROJECT_ID: "demo-proj" });
    const text = `${calls.join("\n")}\n${out}`;
    expect(text).toContain("--set-secrets");
    expect(text).toContain("DATABASE_URL=boxtopus-database-url:latest");
    expect(text).not.toMatch(/secrets create|postgres(ql)?:\/\//);
  });

  it("stops if Cloud Run's address is not the one it predicted", () => {
    const fake = writeFakeGcloud({ webUrl: "https://boxtopus-web-xyz-uc.a.run.app" });
    const { status, out } = runScript(["--apply"], { PROJECT_ID: "demo-proj" }, fake);
    expect(status).toBe(1);
    expect(out).toMatch(/ALLOWED_ORIGINS/);
  });
});
