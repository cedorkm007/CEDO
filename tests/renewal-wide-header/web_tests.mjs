// tests/renewal-wide-header/web_tests.mjs — on a wide screen the frozen top of the page is stretched to the table's right edge (rows never show beside it)
// Run:  node tests/renewal-wide-header/web_tests.mjs     (no database or browser needed)
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = rel => fs.readFileSync(path.join(root, rel), "utf8");
const header = src("src/app/components/ToolHeader.tsx"), table = src("src/sead/renewal/RenewalListTable.tsx");
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { process.exitCode = 1; console.log(`  FAIL ${name}\n       ${e.message.split("\n")[0]}`); } };

test("the frozen top has a background strip to its right, as wide as the variable says (nothing when the variable is not set)", () => {
  assert.ok(header.includes("before:left-full before:w-[var(--tool-wide-extra,0px)] before:bg-background"));
  assert.ok(header.includes("before:pointer-events-none"));
});
test("the list table sets the variable to how much wider than the page column it is, and removes it when the list is left", () => {
  assert.ok(table.includes('page?.style.setProperty("--tool-wide-extra", `${w && r.width > 0 && w > r.width ? Math.round(w - r.width) : 0}px`)'));
  assert.ok(table.includes('closest<HTMLElement>("[data-tool-page]")') && header.includes("data-tool-page"));
  assert.ok(table.includes('removeProperty("--tool-wide-extra")'));
});
console.log(`\n${passed} passed`);
