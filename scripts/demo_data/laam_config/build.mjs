// Inlines remap.mjs into import.js -> import.bundle.js, the single function expression pasted into the browser page.
// Why a build step and not a hand-inlined copy: remap.mjs stays a plain ES module the node tests import, and the
// page script is generated from it, so the code that is tested is the code that runs (a test pins the bundle to this build).
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (f) => new URL(f, import.meta.url);
export const MARKER = "// @@REMAP@@";

export function buildBundle({ importSrc = readFileSync(here("./import.js"), "utf8"), remapSrc = readFileSync(here("./remap.mjs"), "utf8") } = {}) {
  if (!importSrc.includes(MARKER)) throw new Error(`import.js has no ${MARKER} marker`);
  if (/^\s*import\s/m.test(remapSrc)) throw new Error("remap.mjs must not import anything: it is inlined into a page script");
  const inlined = remapSrc.replace(/^export \{[^}]*\};?\s*$/m, "").trimEnd();
  if (/^\s*export\s/m.test(inlined)) throw new Error("remap.mjs may only export through the final `export { ... }` line");
  return importSrc.replace(MARKER, () => inlined);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(here("./import.bundle.js"), buildBundle());
  console.log("wrote scripts/demo_data/laam_config/import.bundle.js");
}
