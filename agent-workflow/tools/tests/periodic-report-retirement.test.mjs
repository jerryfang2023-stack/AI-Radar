import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const controller = fileURLToPath(new URL("../run-periodic-automation-controller.mjs", import.meta.url));
function sandbox(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "periodic-retirement-"));
  t.after(() => {
    const base = path.resolve(os.tmpdir()) + path.sep;
    assert.ok(path.resolve(dir).startsWith(base));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  fs.writeFileSync(path.join(dir, "accepted-evidence.json"), '{"preserve":true}\n');
  return dir;
}
function invoke(dir, args) {
  return spawnSync(process.execPath, [controller, "--date=2026-12-15", ...args], {
    cwd: dir, encoding: "utf8", timeout: 15000,
    env: { ...process.env, DEEPSEEK_API_KEY: "" },
  });
}
for (const phase of ["weekly-report", "monthly"]) {
  for (const flags of [["--dry-run=true"], ["--worker=true", "--force=true"]]) {
    test("paused " + phase + " refuses " + flags.join(" "), (t) => {
      const dir = sandbox(t);
      const result = invoke(dir, ["--phase=" + phase, ...flags]);
      assert.equal(result.status, 2, result.stdout + result.stderr);
      const receipt = JSON.parse(result.stderr.trim());
      assert.equal(receipt.status, "paused_legacy_multisignal_report");
      assert.equal(receipt.generated, false);
      assert.equal(receipt.phase, phase);
      assert.deepEqual(fs.readdirSync(dir), ["accepted-evidence.json"]);
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "accepted-evidence.json"))), { preserve: true });
    });
  }
}
test("default remains operations health without provider credentials", (t) => {
  const dir = sandbox(t);
  const result = invoke(dir, ["--dry-run=true"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).status, "dry_run");
  const receipt = JSON.parse(fs.readFileSync(path.join(dir, "agent-workflow/reports/2026-12-15-periodic-automation-weekly-health.json")));
  assert.equal(receipt.phase, "weekly-health");
});
test("health worker flag cannot route into monthly content production", (t) => {
  const dir = sandbox(t);
  const tools = path.join(dir, "agent-workflow", "tools");
  fs.mkdirSync(tools, { recursive: true });
  fs.writeFileSync(path.join(tools, "write-weekly-health-report.mjs"), [
    'import fs from "node:fs";',
    'fs.mkdirSync("agent-workflow/reports", { recursive: true });',
    'fs.writeFileSync("agent-workflow/reports/2026-12-15-weekly-health.json", JSON.stringify({loopEscalations: []}));',
    'fs.writeFileSync("health-executed.txt", "operations only");',
  ].join("\n"));
  const result = invoke(dir, ["--phase=weekly-health", "--worker=true"]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(JSON.parse(result.stdout).status, "passed");
  assert.equal(fs.readFileSync(path.join(dir, "health-executed.txt"), "utf8"), "operations only");
  assert.deepEqual(fs.readdirSync(path.join(dir, "agent-workflow", "reports")).sort(), [
    "2026-12-15-periodic-automation-weekly-health.json",
    "2026-12-15-periodic-automation-weekly-health.md",
    "2026-12-15-weekly-health.json",
  ]);
});
