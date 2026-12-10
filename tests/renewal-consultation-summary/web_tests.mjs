// tests/renewal-consultation-summary/web_tests.mjs — the renewal page shows the consultation summary (failed subjects / INC, findings, remarks)
// Run:  node tests/renewal-consultation-summary/web_tests.mjs     (no database or browser needed)
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = rel => fs.readFileSync(path.join(root, rel), "utf8");
const sql = src("supabase_migration_renewal_consultation_summary.sql"), undo = src("undo_renewal_consultation_summary.sql"), view = src("src/sead/renewal/RenewalDetailView.tsx"), api = src("src/sead/renewalApi.ts");
const code = s => s.replace(/--.*$/gm, "");
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { process.exitCode = 1; console.log(`  FAIL ${name}\n       ${e.message.split("\n")[0]}`); } };

test("the SQL adds one reading function only (no table, no other function), checked for the people who may view renewals; the undo drops it", () => {
  assert.equal((code(sql).match(/create or replace function/g) ?? []).length, 1);
  assert.ok(code(sql).includes("can_view_renewals()") && !/\b(delete|truncate|alter table|insert|update)\b/i.test(code(sql).replace(/information_schema[^;]*;/g, "")));
  for (const k of ["failed_subjects", "findings", "staff_recommendations", "days_given", "renewal_record_id = p_record_id"]) assert.ok(sql.includes(k), k);
  assert.ok(code(undo).includes("drop function if exists public.renewal_consultation_summary(uuid)"));
});
test("the page reads it (an empty list before the SQL is run) and shows failed subjects / INC, findings and remarks for each consultation", () => {
  assert.ok(api.includes('rpc("renewal_consultation_summary"') && api.includes("if (error || !Array.isArray(data)) return [];"));
  assert.ok(view.includes('<Section title="Consultation summary">'));
  for (const k of ["Failed subjects / INC", "Findings", "Remarks of the staff", "Days given to comply"]) assert.ok(view.includes(k), k);
});
console.log(`\n${passed} passed`);
