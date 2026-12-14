// tests/renewal-direct-renew/web_tests.mjs — Scholar tagging: "Renew now" checks first and renews only after a confirmation
// Run:  node tests/renewal-direct-renew/web_tests.mjs     (no database or browser needed)
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = rel => fs.readFileSync(path.join(root, rel), "utf8");
const tab = src("src/sead/renewal/RenewalTaggingTab.tsx"), api = src("src/sead/renewalTaggingApi.ts");
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { process.exitCode = 1; console.log(`  FAIL ${name}\n       ${e.message.split("\n")[0]}`); } };

test("the button only checks; renewing uses the IDs that were checked", () => {
  assert.ok(tab.includes('directRenew(term.schoolYear, term.term, ids, "", true)'));
  assert.ok(tab.includes("directRenew(term.schoolYear, term.term, preview.ids, remarks, false)"));
});
test("changing the IDs or the term throws the check away", () => {
  assert.ok(tab.includes("setTypedIds(e.target.value); setPreview(null);"));
  assert.ok(tab.includes("setResult(null); setPreview(null); }}"));
});
test("only those who can tag see it, and a missing database update is explained", () => {
  assert.ok(tab.indexOf("{canManage && term && (") < tab.indexOf("Renew now, without the process"));
  assert.ok(tab.includes("supabase_migration_renewal_direct_renew.sql") && api.includes('rpc("renewal_direct_renew"'));
});
console.log(`\n${passed} passed`);
