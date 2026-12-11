import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBundle } from "./build.mjs";
import { readFileSync } from "node:fs";

test("build refuses an import.js without the remap marker", () => {
  assert.throws(() => buildBundle({ importSrc: "async () => {}", remapSrc: readFileSync(new URL("./remap.mjs", import.meta.url), "utf8") }), /marker/);
});
