// tests/sdp-checklist-export-contacts/tests.mjs — the SDP Checklist downloads can include contact numbers, email addresses, both, or neither (no SQL: reads the scholars table)
// Run:  node tests/sdp-checklist-export-contacts/tests.mjs
import { buildDb } from "../../localdemo/build.mjs";
import { seedDb, seedId } from "../../localdemo/seed.mjs";
import { build } from "esbuild";

let passed = 0, failed = 0;
const check = (name, ok, extra = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const load = async (contents, plugins = []) => {
  const out = await build({ stdin: { contents, resolveDir: process.cwd(), loader: "ts" }, bundle: true, format: "esm", platform: "node", write: false, plugins, alias: { "@": "./src" }, define: { "import.meta.env": "{}" }, logLevel: "silent" });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString("base64")}`);
};

// ── the file itself ──
const X = await load('export * from "./src/lib/sdpChecklistExport"; export { buildXlsx, readXlsx } from "./src/lib/xlsxLite";');
const people = [
  { scholarIdNumber: "A-1", name: "Made Up One", yearLevel: "1st Year", communityService: 3, communityVolunteerism: 3, formationProgram: 3, applicable: true, complied: true, missing: "" },
  { scholarIdNumber: "A-2", name: "Made Up Two", yearLevel: "2nd Year", communityService: 0, communityVolunteerism: 0, formationProgram: 0, applicable: true, complied: false, missing: "x" },
];
const byId = new Map([["A-1", { contactNo: "09170000001", contactEmail: "made.up.one@example.test" }], ["A-2", { contactNo: "", contactEmail: "" }]]);
const ctx = include => ({ reconsidered: new Set(), owed: new Map(), ...(include ? { contacts: { include, byId } } : {}) });
const labels = include => X.checklistColumns(include).map(c => c.label);
const BASE = [...X.CHECKLIST_EXPORT_COLUMNS];

const none = X.checklistExportRows(people, ctx()), noneChosen = X.checklistExportRows(people, ctx("none"));
check("1 without contact details the columns and rows are the same as before",
  labels("none").join() === BASE.join() && X.checklistColumns("none").map(c => c.weight).join() === X.CHECKLIST_EXPORT_WEIGHTS.join()
  && JSON.stringify(none) === JSON.stringify(noneChosen) && none[0].join("|") === "1|A-1|Made Up One|1st Year|3/3|3/3|3/3|Complied|", JSON.stringify(none));

const withNames = extra => [...BASE.slice(0, 3), ...extra, ...BASE.slice(3)].join();
check("2 the chosen columns come right after the name: numbers, emails, or both",
  labels("numbers").join() === withNames(["Contact number"]) && labels("emails").join() === withNames(["Email address"]) && labels("both").join() === withNames(["Contact number", "Email address"]),
  `${labels("numbers")} | ${labels("emails")} | ${labels("both")}`);

const both = X.checklistExportRows(people, ctx("both")), nums = X.checklistExportRows(people, ctx("numbers")), mails = X.checklistExportRows(people, ctx("emails"));
check("3 each row has only what was chosen, and an empty cell when a scholar has none on record",
  both[0].slice(2, 6).join("|") === "Made Up One|09170000001|made.up.one@example.test|1st Year" && both[1].slice(2, 6).join("|") === "Made Up Two|||2nd Year"
  && nums[0].join("|").includes("09170000001") && !nums[0].join("|").includes("@") && mails[0].join("|").includes("@") && !mails[0].join("|").includes("0917")
  && [["both", both], ["numbers", nums], ["emails", mails]].every(([inc, rows]) => rows.every(r => r.length === labels(inc).length)), JSON.stringify([both, nums, mails]));

const say = contacts => X.checklistFilterSummary({ semester: "S", filter: "all", yearLevel: "", search: "", contacts });
check("4 the line under the title says which contact details the file has, and says nothing when it has none",
  say("none") === "Semester: S | SDP result: All | Year level: All" && say(undefined) === say("none") && say("numbers").endsWith("| Includes contact numbers")
  && say("emails").endsWith("| Includes email addresses") && say("both").endsWith("| Includes contact numbers and email addresses"), say("both"));

const sheet = X.checklistSheet(both, say("both"), "today", "both"), plain = X.checklistSheet(none, say("none"), "today");
const grid = await X.readXlsx(await X.buildXlsx(sheet));
check("5 the spreadsheet widens its title rows and columns with the table, and keeps the leading 0 of a number",
  sheet.merges.join() === "A1:K1,A2:K2,A3:K3" && plain.merges.join() === "A1:I1,A2:I2,A3:I3" && sheet.widths.length === 11 && plain.widths.join() === "6,14,34,11,13,13,13,22,42"
  && grid[4].join() === labels("both").join() && grid[5][3] === "09170000001" && grid[5][4] === "made.up.one@example.test", JSON.stringify(grid));

// ── reading the details: the website's own code, with the real database and its access rules behind it ──
const { db } = await buildDb({ dataDir: "memory://", writeReport: false });
await seedDb(db);
const SEAD = seedId("staff:demo.sead"), PLAIN = seedId("staff:demo.plain");
const num = n => `TEST-${String(n).padStart(4, "0")}`;
await db.query("update scholars set contact_no = '  09170000041 ', contact_email = 'forty.one@example.test' where scholar_id_number = $1", [num(41)]);
await db.query("update scholars set contact_no = null, contact_email = null where scholar_id_number = $1", [num(42)]);
let who = SEAD;
const asked = [];
globalThis.__select = async (table, columns, column, values) => {
  asked.push({ table, columns, column, n: values.length });
  try {
    const rows = await db.transaction(async tx => {
      await tx.exec("set local role authenticated");
      await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claims', $2, true)", [who, JSON.stringify({ sub: who, role: "authenticated" })]);
      return (await tx.query(`select ${columns} from public.${table} where ${column} = any($1)`, [values])).rows;
    });
    return { data: rows, error: null };
  } catch (e) { return { data: null, error: { message: String(e.message) } }; }
};
const Api = await load('export * from "./src/sead/sdpMonitorApi";', [{
  name: "stand-in",
  setup(b) {
    b.onResolve({ filter: /^@\/lib\/supabase$/ }, () => ({ path: "db", namespace: "stand-in" }));
    b.onLoad({ filter: /.*/, namespace: "stand-in" }, () => ({ contents: "export const supabase = { from: t => ({ select: c => ({ in: (col, v) => globalThis.__select(t, c, col, v) }) }) };", loader: "js" }));
  },
}]);
const ids = [num(41), num(42)];

const all = await Api.fetchSdpExportContacts(ids, "both");
check("6 SDP staff get the scholar's own number and email (spaces trimmed; blank when none), not the made-up sign-in address",
  all.ok && all.contacts.get(num(41)).contactNo === "09170000041" && all.contacts.get(num(41)).contactEmail === "forty.one@example.test"
  && all.contacts.get(num(42)).contactNo === "" && all.contacts.get(num(42)).contactEmail === "" && asked.every(a => a.table === "scholars" && !/\bemail\b/.test(a.columns)), JSON.stringify([all.error, asked]));

asked.length = 0;
await Api.fetchSdpExportContacts(ids, "numbers"); await Api.fetchSdpExportContacts(ids, "emails");
const skipped = await Api.fetchSdpExportContacts(ids, "none");
check("7 only what was chosen is read from the database; nothing at all for a list without contact details",
  asked.map(a => a.columns).join(" / ") === "scholar_id_number, contact_no / scholar_id_number, contact_email" && skipped.ok && skipped.contacts.size === 0, JSON.stringify(asked));

asked.length = 0;
const everyone = (await db.query("select scholar_id_number from scholars order by 1")).rows.map(r => r.scholar_id_number);
const long = [...everyone, ...Array.from({ length: 450 - everyone.length }, (_, i) => `NOBODY-${i}`)];
await Api.fetchSdpExportContacts(long, "both");
check("8 a long list is read in parts of 200", asked.map(a => a.n).join() === "200,200,50", asked.map(a => a.n).join());

who = PLAIN;
const refused = await Api.fetchSdpExportContacts(ids, "both");
check("9 an account that may not read scholars gets no file with empty columns, but a message", !refused.ok && /2 scholars could not be read/.test(refused.error) && /no file was made/.test(refused.error), JSON.stringify(refused));

await db.query("insert into staff_account_tags (staff_id, tag_key) values ($1, 'sdp_monitoring')", [PLAIN]);
const tagged = await Api.fetchSdpExportContacts(ids, "both");
check("10 the SDP Monitoring tag alone is enough to read them", tagged.ok && tagged.contacts.get(num(41)).contactEmail === "forty.one@example.test", JSON.stringify(tagged.error));

globalThis.__select = async () => ({ data: null, error: { message: "connection lost" } });
const broken = await Api.fetchSdpExportContacts(ids, "both");
check("11 if the database cannot answer, the download stops with the reason", !broken.ok && /connection lost/.test(broken.error), JSON.stringify(broken));

console.log(`\n${passed} passed${failed ? `, ${failed} FAILED` : ""}`);
process.exit(failed ? 1 : 0);
