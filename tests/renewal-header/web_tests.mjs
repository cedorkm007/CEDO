// tests/renewal-header/web_tests.mjs — Scholar Renewal: the shared tool header (three groups of tabs) and the small sizes of the lists
// Run:  node tests/renewal-header/web_tests.mjs
// No database or browser needed.
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = rel => fs.readFileSync(path.join(root, rel), "utf8");
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { process.exitCode = 1; console.log(`  FAIL ${name}\n       ${e.message.split("\n")[0]}`); } };
const page = src("src/sead/ScholarRenewalPage.tsx"), table = src("src/sead/renewal/RenewalListTable.tsx"), app = src("src/app/App.tsx");

test("the page uses the shared header: title with the (i), a view switch of three groups, the group's tabs under it, frozen", () => {
  assert.ok(page.includes('<ToolPage title="Scholar Renewal"') && page.includes("</ToolPage>") && page.includes("<ToolTabs"));
  for (const k of ['key: "lists"', 'key: "approvals"', 'key: "more"']) assert.ok(page.includes(k), k);
  assert.ok(!page.includes('<h1 className="text-xl font-bold text-foreground mb-1">'));
});
test("every one of the twelve tabs is in exactly one group", () => {
  const groups = page.slice(page.indexOf("const GROUPS"), page.indexOf("const visibleGroups"));
  for (const k of ["applications", "renewed", "notApplied", "enteredGrades", "sdpReconsideration", "documents", "divisionHead", "dashboard", "calendar", "windows", "certificate", "tagging"]) assert.equal(groups.split(`"${k}"`).length - 1, 1, k);
});
test("a group nobody may see anything in is left out; choosing a tab also leaves a scholar's detail page; the renewal term sits beside the views", () => {
  assert.ok(page.includes(".filter(g => g.tabs.length > 0)") && page.includes("setTab(k); setDetailId(null);") && page.includes("<ToolHeaderBesideViews>") && page.includes('id="renewal-term"'));
});
test("the lists' heading row stays frozen under the page header, and the table has no scroll box of its own", () => {
  assert.ok(table.includes("--tool-frozen-bottom") && table.includes("overflow-clip") && !/max-h-\[calc\(100vh/.test(table));
});
test("the page is wider for Scholar Renewal, like SDP Monitoring", () => assert.ok(/page==="sdpMonitoring" \|\| page==="scholarRenewal" \? "max-w-\[75rem\]"/.test(app)));

test("the sentence under the list tabs is behind a small (i) beside the tabs, not on the page", () => {
  const tab = src("src/sead/renewal/RenewalListTab.tsx");
  assert.ok(page.includes("<InfoNote") && page.includes("INTRO[listKind]") && page.includes("About "));
  assert.ok(tab.includes("export const INTRO") && !tab.includes("{INTRO[tab]}</p>"));
});

console.log(`\n${passed} passed`);
