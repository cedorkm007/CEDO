// tests/sdp-activities-layout/web_tests.mjs — SDP Activities arranged like the SDP Checklist: sub-category tabs ("All" first) and the search box
// in the frozen top; the category cards themselves scroll with the page.
// Run:  node tests/sdp-activities-layout/web_tests.mjs        No database or browser needed.
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const tab = fs.readFileSync(path.join(root, "src/sead/pages/SDPMonitoringTab.tsx"), "utf8").split("\r\n").join("\n");
let passed = 0;
const check = (name, ok) => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { process.exitCode = 1; console.log(`  FAIL ${name}`); } };
const part = (a, b) => tab.slice(tab.indexOf(a), tab.indexOf(b, tab.indexOf(a)));
const section = part("function ActivitiesSection()", "const SDP_CATEGORY_CREDIT_GOAL");
const frozen = section.slice(section.indexOf("<ToolHeaderTabs>"), section.indexOf("</ToolHeaderTabs>"));

check("1 the sub-category tabs ('All' first) and the search box are on one line in the frozen top; the search box stays when there are no sub-categories",
  frozen.includes('label="Filter by sub-category"') && frozen.split("{searchBox}").length === 3 && section.indexOf('key: "all" as') < section.indexOf("...SDP_SUBCATEGORIES.map(sc => ({ key:"));
check("2 'All' always says how many; the other tabs say it while they are being viewed",
  section.includes("label: `All (${howMany(activities.length)})`") && section.includes("subFilter === sc.key ? `${sc.label} (${howMany("));
check("3 'New Approved Activity' stays beside the title",
  /<ToolHeaderAction>\s*<button[\s\S]{0,300}New Approved Activity/.test(section));
const group = part("function CategoryGroup(", "function ActivitiesSection()"), column = part("function SubCategoryColumn(", "function CategoryGroup(");
check("4 the category names (Institutional Volunteerism, Community Volunteerism, Formation Program) and their column headings scroll with the page",
  !group.includes("sticky") && !column.includes("sticky") && !tab.includes("UNDER_CATEGORY_NAME"));
check("5 the space under the tabs belongs to the frozen top",
  frozen.includes('<div className="pb-3">') && tab.includes('<div className={section === "activities" || section === "checklist" ? "" : "mt-4"}>'));
console.log(`\n${passed} passed`);
