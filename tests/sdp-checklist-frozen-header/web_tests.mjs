// tests/sdp-checklist-frozen-header/web_tests.mjs — SDP Checklist: Semester beside the view buttons, Year level and Search beside the tabs,
// the download buttons in the table header, and the table header frozen under the page's frozen top; the year-level number used for sorting
// Run:  node tests/sdp-checklist-frozen-header/web_tests.mjs        No database or browser needed.
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = rel => fs.readFileSync(path.join(root, rel), "utf8").split("\r\n").join("\n");
let passed = 0;
const check = (name, ok, extra = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { process.exitCode = 1; console.log(`  FAIL ${name} ${extra}`); } };
const tab = src("src/sead/pages/SDPMonitoringTab.tsx"), header = src("src/app/components/ToolHeader.tsx");
const section = tab.slice(tab.indexOf("function ChecklistSection()"), tab.indexOf("const SDP_VIEW_ICONS"));
const between = (a, b) => section.slice(section.indexOf(a), section.indexOf(b, section.indexOf(a)));

const line = tab.split("\n").find(l => l.startsWith("const yearNumber"));
const yearNumber = new Function(`return ${line.slice(line.indexOf("=") + 1).trim().replace("(y: string): number =>", "(y) =>").replace(/;$/, "")}`)();
check("1 the number of a year level is read for sorting ('1st Year' 1 … '5th Year' 5; no year level goes last)",
  [1, 2, 3, 4, 5].every((n, i) => yearNumber(["1st Year", "2nd Year", "3rd Year", "4th Year", "5th Year"][i]) === n) && yearNumber("") === 99);

check("2 the Semester choice is on the line of the view buttons",
  between("<ToolHeaderBesideViews>", "</ToolHeaderBesideViews>").includes('<PeriodSelect label="Semester"'));

const tabsPart = between("<ToolHeaderTabs>", "</ToolHeaderTabs>");
check("3 the tabs ('All' first), the Year level choice and the search box are on one line in the frozen top; the search box stays when there are no tabs (Summer)",
  tabsPart.indexOf('key: "all"') > 0 && tabsPart.indexOf('key: "all"') < tabsPart.indexOf('key: "complied"') && tabsPart.includes('aria-label="Filter by year level"')
  && tabsPart.split("{searchBox}").length === 3);

check("4 'All' always says how many; the other tabs say it while they are being viewed",
  tabsPart.includes("label: `All (${shown(counts.all)})`") && section.includes("(selectedTab === key ? `${name} (${shown(n)})` : name)")
  && ['tabLabel("Complied"', 'tabLabel("Not complied"', 'tabLabel("Reconsideration approved"'].every(k => tabsPart.includes(k)));

const thead = between("<thead", "</thead>");
check("5 the download buttons are in the table header (one cell for a wide list, one for a list without the Scholar ID column), and above the cards on a phone",
  thead.split("{downloadBar}").length === 3 && section.includes('<div className="mb-3 @min-[800px]:hidden">{downloadBar}</div>') && section.includes('data-testid="sdp-checklist-export"'));

check("6 the table header is frozen under the page's frozen top, and nothing around the table stops it",
  thead.includes("md:sticky") && thead.includes('top: "var(--tool-frozen-bottom, 0px)"') && section.includes("bg-white overflow-clip") && !section.includes("overflow-hidden")
  && header.includes('"--tool-frozen-bottom"') && header.includes('observe(frozen.current, { box: "border-box" })'));

check("7 only the checklist changes: the other views keep their space under the header, and tabs without extra content look as before",
  tab.includes('<div className={section === "activities" || section === "checklist" ? "" : "mt-4"}>') && header.includes('if (!children) return list("w-full border-b border-border");'));

// ── The renewal notices behind the announcement circle ──
const dot = src("src/sead/components/AnnouncementDot.tsx");
const behind = between("<AnnouncementDot", "</AnnouncementDot>");
check("8 the three renewal notices are behind the circle beside the 'SDP Checklist' button; the 'you are viewing another semester' warning stays on the page",
  ["sdp-renewal-ongoing-note", "sdp-renewal-semester-note", "sdp-before-renewal-note"].every(id => behind.includes(`data-testid="${id}"`)) && !behind.includes("You are viewing")
  && section.includes("You are viewing") && section.includes("<ToolHeaderByChosenView>") && header.includes("{view === v.key && <span ref={setByChosenViewSlot}"));
check("9 no circle when there is nothing to announce",
  section.includes("{renewal && (renewal.ongoing || effectiveKey === renewalKey || effectiveKey === currentKey) && ("));
check("10 the circle shines every 30 seconds, stops while it is open, and closes on Escape or a click elsewhere",
  dot.includes("animation: announce-shine 30s ease-in-out infinite") && dot.includes("data-shine={!open}") && dot.includes('e.key === "Escape"') && dot.includes('addEventListener("mousedown", away)'));
console.log(`\n${passed} passed`);
