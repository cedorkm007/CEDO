// tests/sdp-checklist-owed-per-page/web_tests.mjs — the Checklist asks for the added credits of the scholars on the page only
// Run:  node tests/sdp-checklist-owed-per-page/web_tests.mjs
// No database or browser needed.
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = rel => fs.readFileSync(path.join(root, rel), "utf8");
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { process.exitCode = 1; console.log(`  FAIL ${name}\n       ${e.message}`); } };
const api = src("src/sead/sdpMonitorApi.ts"), tab = src("src/sead/pages/SDPMonitoringTab.tsx");

test("the call sends the scholars of the page, asks nothing for an empty page, and falls back to the earlier function before the database update", () => {
  assert.ok(api.includes('rpc("scholars_sdp_extra_required_for", { p_school_year: schoolYear, p_semester: semester, p_ids: ids })'));
  assert.ok(api.includes("if (ids.length === 0) return out;"));
  assert.ok(/if \(res\.error\) res = await supabase\.rpc\("scholars_sdp_extra_required", /.test(api));
});
test("the Checklist asks for the page's scholars again whenever the page or the semester changes", () => {
  assert.ok(tab.includes("fetchSdpOwed(chosen.schoolYear, chosen.term, pagedIds)") && tab.includes("}, [chosen, pagedIds]);"));
  assert.equal(/fetchSdpOwed\(chosen\.schoolYear, chosen\.term\)/.test(tab), false, "nobody asks for everyone at once any more");
});
test("the credit cells still show credits / (3 + added)", () => assert.ok(tab.includes("const goal = SDP_CATEGORY_CREDIT_GOAL + owed;") && tab.includes("owed.get(s.scholarIdNumber)?.communityVolunteerism")));
test("the SQL file and its undo exist", () => { for (const f of ["supabase_migration_sdp_checklist_owed_per_page.sql", "undo_sdp_checklist_owed_per_page.sql"]) assert.ok(fs.existsSync(path.join(root, f)), f); });
console.log(`\n${passed} passed`);
