// Step 3 helper: node scan.mjs <export.json> -> counts only (never the matched text); exit 1 when anything secret-like is found.
import { readFileSync } from "node:fs";
import { findSecrets } from "./remap.mjs";

const file = process.argv[2];
if (!file) { console.error("usage: node scan.mjs <export.json>"); process.exit(2); }
const data = JSON.parse(readFileSync(file, "utf8"));
const text = JSON.stringify(data);
const secretLike = findSecrets(data).length;
const emails = (text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g) || []).length;
console.log(JSON.stringify({ secretLike, emails, bytes: text.length }));
process.exit(secretLike ? 1 : 0);
