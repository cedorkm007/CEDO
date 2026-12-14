// tests/renewal-wide-header/web_tests.mjs — on a wide screen Scholar Renewal is centred: same space left and right, and the table never reaches past the title and tabs
// Run:  node tests/renewal-wide-header/web_tests.mjs     (no database or browser needed)
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = rel => fs.readFileSync(path.join(root, rel), "utf8");
const app = src("src/app/App.tsx"), table = src("src/sead/renewal/RenewalListTable.tsx");
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { process.exitCode = 1; console.log(`  FAIL ${name}\n       ${e.message.split("\n")[0]}`); } };

test("Scholar Renewal gets a wide column with no left offset, so both sides get the same space", () => {
  assert.ok(app.includes('page==="scholarRenewal" ? "max-w-[94rem]" : `'));
  assert.ok(app.includes("className={`w-full mx-auto ${"));
});
test("the list table only narrows itself (a screen narrower than the column); it never widens past the column", () => {
  assert.ok(table.includes("const w = free < r.width ? Math.max(280, Math.floor(free)) : null;"));
  assert.ok(!table.includes("--tool-wide-extra"));
});
console.log(`\n${passed} passed`);
