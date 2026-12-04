// tests/consult-renewed-resubmission/web_tests.mjs — Renewal Cases: the "Renewed scholars" group
// Run:  node tests/consult-renewed-resubmission/web_tests.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = rel => fs.readFileSync(path.join(root, rel), "utf8");
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { process.exitCode = 1; console.log(`  FAIL ${name}\n       ${e.message}`); } };
const view = src("src/lib/consultCasesView.ts"), api = src("src/sead/consultRenewalApi.ts"), tab = src("src/sead/pages/ScholarCounselingRenewalCasesTab.tsx");

test("a fourth group 'Renewed scholars' exists, is remembered, and has its own count and colour", () => {
  assert.ok(view.includes('"" | "ready" | "work" | "sent" | "renewed"') && view.includes('key: "renewed", label: "Renewed scholars"') && view.includes('f.group === "renewed"'));
  assert.ok(api.includes("renewed: Number(r.renewed_count ?? 0)") && tab.includes("counts.renewed") === false && tab.includes("renewed: r.renewed") && tab.includes("renewed: \"border-emerald-400"));
});
test("'All open cases' does not include the renewed scholars' number (only the three open groups)", () => {
  assert.ok(tab.includes('k === "" ? counts.ready + counts.work + counts.sent : counts[k]'));
});
test("a renewed case says the renewal is not changed; the Approve / Return / Allow resubmission buttons are the same ones as for the other cases", () => {
  assert.ok(tab.includes('data-testid="renewed-case-note"') && tab.includes("does not change the renewal"));
  assert.ok(tab.includes("Allow resubmission") && tab.includes('current.status === "submitted"') && tab.includes('current.status === "accepted"'));
});
test("the SQL file and its undo exist", () => { for (const f of ["supabase_migration_consult_renewed_resubmission.sql", "undo_consult_renewed_resubmission.sql"]) assert.ok(fs.existsSync(path.join(root, f)), f); });
console.log(`\n${passed} passed`);
