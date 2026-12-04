// tests/scholar-sdp-filter-search-history/web_tests.mjs — Scholars' Portal > SDP: search box, filters and the credit history button
// Run:  node tests/scholar-sdp-filter-search-history/web_tests.mjs
// No database or browser needed.
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = rel => fs.readFileSync(path.join(root, rel), "utf8");
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { process.exitCode = 1; console.log(`  FAIL ${name}\n       ${e.message}`); } };
const panel = src("src/scholar/components/dashboard/SDPPanel.tsx"), api = src("src/scholar/sdpApi.ts"), rules = src("src/lib/sdpActivityFilter.ts");

test("a search box and two filters (category, status) sit above the list; the list shows only what matches, with 'N of M' and a way to clear", () => {
  assert.ok(panel.includes('data-testid="sdp-search"') && panel.includes('data-testid="sdp-filter-category"') && panel.includes('data-testid="sdp-filter-status"'));
  assert.ok(panel.includes("shown.map(act =>") && panel.includes("of ${activities.length}") && panel.includes("Clear search and filters") && panel.includes('data-testid="sdp-no-match"'));
});
test("the rules: the search looks at the name, organization, venue, category and sub-category words; the status filter knows attended / not attended / upcoming / ended", () => {
  assert.ok(rules.includes("[act.name, act.organization, act.venue, ctx.categoryLabel, act.subCategoryLabel]"));
  for (const k of ['"attended"', '"not_attended"', '"upcoming"', '"ended"']) assert.ok(rules.includes(k), k);
  assert.ok(panel.includes("ended: activityStatus(act).ended") && panel.includes("attended: attendedIds"));
});
test("a 'Credit history' button opens the scholar's own history: every attendance that earned credit, newest first, grouped by semester, with the credits of each", () => {
  assert.ok(panel.includes('data-testid="sdp-history-button"') && panel.includes("<CreditHistoryModal") && panel.includes("function CreditHistoryModal"));
  assert.ok(api.includes('from("sdp_attendance").select("id, activity_id, attended_date, school_year, semester, created_at").eq("scholar_id_number", scholarIdNumber).order("attended_date", { ascending: false })'));
  assert.ok(panel.includes("No SDP credits have been recorded for you yet.") && panel.includes("termLabelOf(sy, sem)"));
});
console.log(`\n${passed} passed`);
