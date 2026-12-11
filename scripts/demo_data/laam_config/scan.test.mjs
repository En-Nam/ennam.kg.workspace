import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sampleExport } from "./fixture.mjs";

const scan = new URL("./scan.mjs", import.meta.url).pathname;
const write = (o) => { const f = join(mkdtempSync(join(tmpdir(), "scan-")), "x.json"); writeFileSync(f, JSON.stringify(o)); return f; };

test("scan reports counts only, never the matched text", () => {
  const x = sampleExport();
  x.org.agents[0].system = "token=TOPSECRET99";
  const r = spawnSync("node", [scan, write(x)], { encoding: "utf8" });
  assert.equal(r.status, 1, "non-zero when anything secret-like is found");
  const out = JSON.parse(r.stdout);
  assert.equal(out.secretLike, 1);
  assert.ok(out.emails >= 3);
  assert.ok(!r.stdout.includes("TOPSECRET99") && !r.stderr.includes("TOPSECRET99"));
});

test("scan passes a clean export", () => {
  const out = JSON.parse(execFileSync("node", [scan, write(sampleExport())], { encoding: "utf8" }));
  assert.equal(out.secretLike, 0);
});
