// tests/sdp-required-credits/web_tests.mjs — SDP Monitoring > Required Credits tab and the scholar's SDP tab
// Run:  node tests/sdp-required-credits/web_tests.mjs
// No database or browser needed.
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = rel => fs.readFileSync(path.join(root, rel), "utf8");
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { process.exitCode = 1; console.log(`  FAIL ${name}\n       ${e.message}`); } };
const tool = src("src/sead/pages/SDPMonitoringTab.tsx"), sec = src("src/sead/components/RequiredCreditsSection.tsx"), api = src("src/sead/sdpMonitorApi.ts"), scholar = src("src/scholar/sdpApi.ts"), panel = src("src/scholar/components/dashboard/SDPPanel.tsx");

test("SDP Monitoring has a fourth tab, 'Required Credits', that opens the new section", () => {
  assert.ok(tool.includes('{ key: "required" as const, label: "Required Credits" }') && tool.includes('{section === "required" && <RequiredCreditsSection />}'));
  assert.ok(tool.includes('["activities", "checklist", "required", "progress"]'));
});
test("the tab has the semester choice, the search, the year level / school / course filters and 'only changed'", () => {
  for (const t of ['label="Semester"', 'aria-label="Filter by year level"', 'aria-label="Filter by school"', 'aria-label="Filter by course"', "Only scholars whose requirement was changed here", "Search by name or Scholar ID"]) assert.ok(sec.includes(t), t);
  assert.ok(sec.includes('!/summer/i.test(p.term)'));      // Summer has no requirement
});
test("a change goes to everyone in the filter or only to the ticked scholars; the reason is required; it asks first; an empty box leaves a category alone", () => {
  assert.ok(sec.includes("fetchRequiredCreditsIds(") && sec.includes("[...selected]") && sec.includes("Please write the reason for the change.") && sec.includes('data-testid="required-confirm"'));
  assert.ok(sec.includes("This changes every scholar on the list.") && sec.includes('placeholder="no change"'));
});
test("the numbers are sent a few hundred scholars at a time, with one batch id, and the 'put back to 3' button resets", () => {
  assert.ok(api.includes("const APPLY_CHUNK = 250;") && api.includes("crypto.randomUUID()") && api.includes('rpc("sdp_required_apply"') && sec.includes("review(true)"));
});
test("every row has a history button and the list of recent changes", () => {
  assert.ok(sec.includes("View the required credits history of") && sec.includes("fetchRequiredCreditsBatches") && sec.includes('data-testid="required-batches"'));
});
test("the scholar's SDP tab accepts a requirement of 0, shows what CEDO changed and the reason, and the 'added after a reconsideration' note only when credits were really added", () => {
  assert.ok(scholar.includes("n >= 0") && scholar.includes('rpc("fetch_scholar_sdp_adjustment")'));
  assert.ok(panel.includes('data-testid="sdp-requirement-changed"') && panel.includes("CEDO changed the credits you need this semester:") && panel.includes("owedNow &&") && panel.includes("need > 0 ?"));
});
test("the SQL file and its undo exist", () => { for (const f of ["supabase_migration_sdp_required_credits.sql", "undo_sdp_required_credits.sql"]) assert.ok(fs.existsSync(path.join(root, f)), f); });
test("arranged like the SDP Checklist: Semester beside the view buttons; 'All' and 'Changed here' tabs with the filters and search in the frozen top; the upcoming note behind the circle; the table header frozen", () => {
  const s = sec.split("\r\n").join("\n"), between = (a, b) => s.slice(s.indexOf(a), s.indexOf(b, s.indexOf(a)));
  assert.ok(between("<ToolHeaderBesideViews>", "</ToolHeaderBesideViews>").includes('label="Semester"'));
  const top = between("<ToolHeaderTabs>", "</ToolHeaderTabs>");
  for (const k of ['{ key: "all"', '{ key: "changed"', "Filter by year level", "Filter by school", "Filter by course", "Search by name or Scholar ID", "Clear filters"]) assert.ok(top.includes(k), k);
  assert.ok(top.indexOf('{ key: "all"') < top.indexOf('{ key: "changed"'), "All is first");
  assert.ok(between("<AnnouncementDot", "</AnnouncementDot>").includes('data-testid="required-upcoming-note"'));
  const head = between("<thead", "</thead>");
  assert.ok(head.includes("@min-[960px]:sticky") && head.includes('top: "var(--tool-frozen-bottom, 0px)"') && head.includes("SDP credits needed") && s.includes("@min-[960px]:overflow-clip"));
});
test("the reason in the list is a dropdown: closed until clicked, then it opens in full under the scholar's row", () => {
  assert.ok(sec.includes('data-testid="required-reason-toggle"') && sec.includes("aria-expanded={openReasons.has(r.scholarIdNumber)}"));
  assert.ok(sec.includes("{r.reason && openReasons.has(r.scholarIdNumber) && (") && sec.includes('data-testid="required-reason-row"'));
});
console.log(`\n${passed} passed`);
