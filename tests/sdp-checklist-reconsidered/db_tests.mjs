// tests/sdp-checklist-reconsidered/db_tests.mjs — the SDP Checklist's "Reconsideration approved" filter (supabase_migration_sdp_checklist_reconsidered_filter.sql) and the rows of its downloads
// Run:  node tests/sdp-checklist-reconsidered/db_tests.mjs
import { buildDb } from "../../localdemo/build.mjs";
import { seedDb, seedId } from "../../localdemo/seed.mjs";
import { build } from "esbuild";
import fs from "node:fs";

let passed = 0, failed = 0;
const check = (name, ok, extra = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const { db } = await buildDb({ dataDir: "memory://", writeReport: false });
await seedDb(db);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const read = f => fs.readFileSync(f, "utf8");
const FILE = "supabase_migration_sdp_checklist_reconsidered_filter.sql", UNDO = "undo_sdp_checklist_reconsidered_filter.sql";
async function as(uid, sql, params = []) {
  return db.transaction(async tx => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claims', $2, true)", [uid, JSON.stringify({ sub: uid, role: "authenticated" })]);
    return (await tx.query(sql, params)).rows;
  });
}
const attempt = async (uid, sql, params = []) => { try { return { ok: true, rows: await as(uid, sql, params) }; } catch (e) { return { ok: false, msg: String(e.message) }; } };
const SEAD = seedId("staff:demo.sead"), PLAIN = seedId("staff:demo.plain");
const num = n => `TEST-${String(n).padStart(4, "0")}`;

const Y = "2031-2032", SEM = "1st Semester";
await q("update grading_period_settings set current_school_year = $1, current_semester = $2 where id = true", [Y, SEM]);
// 41..46 are the made-up scholars looked at. 41 has all the credits; the others have none.
for (const [n, year] of [[41, "1st Year"], [42, "2nd Year"], [43, "3rd Year"], [44, "2nd Year"], [45, "2nd Year"], [46, "2nd Year"]]) await q("update scholars set year_level = $2 where scholar_id_number = $1", [num(n), year]);
for (const cat of ["community_service", "community_volunteerism", "formation_program"]) {
  const a = (await q("insert into sdp_activities(category, credits, all_year_levels) values ($1, 1, true) returning id", [cat]))[0].id;
  await q("insert into sdp_attendance (activity_id, scholar_id_number, attended_date, occurrence_number, school_year, semester) select $1, $2, current_date, g, $3, $4 from generate_series(1, 3) g", [a, num(41), Y, SEM]);
}
const mk = (n, status, basisTerm = SEM) => q("insert into sdp_reconsideration_requests (scholar_id_number, school_year, term, basis_school_year, basis_term, status, lacking) values ($1, $2, $3, $2, $4, $5, '{}'::jsonb)", [num(n), Y, `req-${n}`, basisTerm, status]);
// 41 approved (and has the credits by now), 42 and 43 approved, 44 pending, 45 denied, 46 approved for ANOTHER semester
await q("delete from sdp_reconsideration_requests");
await mk(41, "approved"); await mk(42, "approved"); await mk(43, "approved"); await mk(44, "pending"); await mk(45, "denied"); await mk(46, "approved", "2nd Semester");

const page = (filter, { search = "", sort = "default", dir = "asc", year = null, p = 1, size = 200, uid = SEAD } = {}) =>
  attempt(uid, `select * from public.scholars_sdp_checklist_page($1, $2, $3, $4, $5, $6, $7, $8${year ? ", $9" : ""})`, [Y, SEM, search, filter, sort, dir, p, size, ...(year ? [year] : [])]);
const count = (year = null, uid = SEAD) => attempt(uid, `select public.scholars_sdp_reconsidered_count($1, $2${year ? ", $3" : ""}) n`, year ? [Y, SEM, year] : [Y, SEM]);
const ids = r => (r.rows ?? []).map(x => x.scholar_id_number);

// What the other filters gave before the file (the file may already be in the built database, so it is undone first)
await db.exec(read(UNDO));
const snapshot = async () => {
  const out = [];
  for (const [filter, opts] of [["all", {}], ["complied", {}], ["not_complied", {}], ["all", { sort: "result", dir: "desc" }], ["all", { year: "2nd Year" }], ["not_complied", { search: "test-004" }]]) {
    const r = await page(filter, opts);
    if (!r.ok || r.rows.length === 0) throw new Error(`snapshot ${filter}: ${r.msg ?? "no rows"}`);
    out.push(r.rows);
  }
  return JSON.stringify(out);
};
const before = await snapshot();
await db.exec(read(FILE)); await db.exec(read(FILE));      // twice: safe

const forms = (await q("select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'scholars_sdp_checklist_page' and p.pronargs = 9"))[0].n;
check("0 there is one page function with the year level question", forms === 1, String(forms));
check("1 the other filters, sorts, searches and the year level give exactly the same rows as before the file", (await snapshot()) === before);

const plainList = await page("reconsidered", { uid: PLAIN }), plainCount = await count(null, PLAIN);
check("2 only SDP Monitoring staff can ask for the list or the count", !plainList.ok && /Not authorized/.test(plainList.msg) && !plainCount.ok && /Not authorized/.test(plainCount.msg), `${plainList.msg} | ${plainCount.msg}`);

const list = await page("reconsidered");
check("3 the filter lists EVERY scholar whose reconsideration for this semester is approved, also one who has the credits by now; not pending, denied or approved for another semester",
  list.ok && ids(list).sort().join() === [41, 42, 43].map(num).join() && list.rows.every(r => Number(r.total_count) === 3)
  && list.rows.find(r => r.scholar_id_number === num(41)).community_service === 3, JSON.stringify(list.rows ?? list.msg));

const second = await page("reconsidered", { year: "2nd Year" }), found = await page("reconsidered", { search: num(43).toLowerCase() });
const byId = await page("reconsidered", { sort: "id", dir: "desc" }), p2 = await page("reconsidered", { sort: "id", dir: "asc", p: 2, size: 2 });
check("4 it combines with the year level, the search, the sort and the pages",
  ids(second).join() === num(42) && ids(found).join() === num(43) && ids(byId).join() === [43, 42, 41].map(num).join() && ids(p2).join() === num(43) && Number(p2.rows[0].total_count) === 3,
  `${ids(second)} | ${ids(found)} | ${ids(byId)} | ${ids(p2)} ${second.msg ?? ""} ${byId.msg ?? ""}`);

const cAll = await count(), c2 = await count("2nd Year"), c4 = await count("4th Year");
check("5 the count on the button is the number of scholars in the list, and follows the year level", Number(cAll.rows?.[0].n) === 3 && Number(c2.rows?.[0].n) === 1 && Number(c4.rows?.[0].n) === 0, `${cAll.msg ?? ""} ${JSON.stringify([cAll.rows, c2.rows, c4.rows])}`);

const bad = await page("nonsense");
check("6 an unknown filter is still refused", !bad.ok && /Unknown filter/.test(bad.msg), bad.msg);

await db.exec(read(UNDO));
const afterUndo = await page("reconsidered"), gone = (await q("select to_regprocedure('public.scholars_sdp_reconsidered_count(text,text,text)') f"))[0].f;
check("7 after the undo the filter and the count are gone, the others are as before, and the reconsiderations are untouched",
  !afterUndo.ok && /Unknown filter/.test(afterUndo.msg) && gone === null && (await snapshot()) === before && Number((await q("select count(*)::int n from sdp_reconsideration_requests"))[0].n) === 6, afterUndo.msg);

// ── the rows of the downloads ──
const bundle = await build({ stdin: { contents: 'export * from "./src/lib/sdpChecklistExport"; export { buildXlsx } from "./src/lib/xlsxLite";', resolveDir: process.cwd(), loader: "ts" }, bundle: true, format: "esm", platform: "node", write: false });
const X = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
const people = [
  { scholarIdNumber: "A-1", name: "Made Up One", yearLevel: "1st Year", communityService: 3, communityVolunteerism: 3, formationProgram: 3, applicable: true, complied: true, missing: "" },
  { scholarIdNumber: "A-2", name: "Made Up Two", yearLevel: "2nd Year", communityService: 1, communityVolunteerism: 0, formationProgram: 4, applicable: true, complied: false, missing: "x" },
  { scholarIdNumber: "A-3", name: "Made Up Three", yearLevel: "", communityService: 0, communityVolunteerism: 0, formationProgram: 0, applicable: false, complied: null, missing: "" },
];
const rows = X.checklistExportRows(people, { reconsidered: new Set(["A-1"]), owed: new Map([["A-2", { communityService: 2, communityVolunteerism: 0, formationProgram: 0 }]]), advanced: new Map([["A-1", "2nd Semester 2031-2032"]]) });
check("8 download rows: numbered in the order given, credits as earned/needed (added credits included), the result in words, and the remarks",
  rows.length === 3 && rows.every(r => r.length === X.CHECKLIST_EXPORT_COLUMNS.length)
  && rows[0].join("|") === "1|A-1|Made Up One|1st Year|3/3|3/3|3/3|Complied|Reconsideration approved; Renewed, showing 2nd Semester 2031-2032"
  && rows[1].join("|") === "2|A-2|Made Up Two|2nd Year|1/5|0/3|4/3|Not complied|" && rows[2][7] === "Not required (Summer)"
  && X.checklistExportRows(people, { reconsidered: new Set(), owed: new Map(), hasResult: false })[0][7] === "", JSON.stringify(rows));

const summary = X.checklistFilterSummary({ semester: "1st Semester 2031-2032", filter: "reconsidered", yearLevel: "", search: " cruz " });
const bytes = await X.buildXlsx(X.checklistSheet(rows, summary, "today"));
check("9 the file says what it contains, has a safe file name, and the spreadsheet is a real .xlsx (zip) file",
  summary === 'Semester: 1st Semester 2031-2032 | SDP result: Reconsideration approved | Year level: All | Search: "cruz"'
  && X.checklistFilePrefix("2031-2032", "1st Semester", "reconsidered") === "SDP_Checklist_2031-2032_1st_Semester_Reconsideration_approved"
  && X.checklistFilePrefix("2031-2032", "1st Semester", "all") === "SDP_Checklist_2031-2032_1st_Semester"
  && bytes.length > 500 && bytes[0] === 0x50 && bytes[1] === 0x4b, summary);

// ── a download longer than one database page (200) ── the website's own reading code, with a stand-in for the database
const standIn = {
  name: "stand-in",
  setup(b) {
    b.onResolve({ filter: /^@\/lib\/supabase$/ }, () => ({ path: "db", namespace: "stand-in" }));
    b.onLoad({ filter: /.*/, namespace: "stand-in" }, () => ({ contents: "export const supabase = { rpc: (fn, args) => globalThis.__rpc(fn, args) };", loader: "js" }));
  },
};
const apiBundle = await build({ stdin: { contents: 'export * from "./src/sead/sdpMonitorApi";', resolveDir: process.cwd(), loader: "ts" }, bundle: true, format: "esm", platform: "node", write: false, plugins: [standIn], alias: { "@": "./src" }, define: { "import.meta.env": "{}" }, logLevel: "silent" });
const Api = await import(`data:text/javascript;base64,${Buffer.from(apiBundle.outputFiles[0].text).toString("base64")}`);
const everyone = Array.from({ length: 450 }, (_, i) => `M-${String(i + 1).padStart(4, "0")}`);
const asked = [];
globalThis.__rpc = async (fn, args) => {
  asked.push([fn, args]);
  if (fn === "scholars_sdp_checklist_page") {
    const from = (args.p_page - 1) * args.p_page_size;
    return { data: everyone.slice(from, from + args.p_page_size).map(id => ({ scholar_id_number: id, name: id, community_service: 0, community_volunteerism: 0, formation_program: 0, applicable: true, complied: false, missing: "", year_level: "1st Year", total_count: everyone.length })), error: null };
  }
  if (fn === "scholars_sdp_reconsidered") return { data: args.p_ids.filter(id => id.endsWith("0")).map(id => ({ scholar_id_number: id })), error: null };
  return { data: [], error: null };
};
const progress = [];
const whole = await Api.fetchSdpChecklistAll({ schoolYear: Y, semester: SEM, search: "", filter: "reconsidered", sortKey: null, sortDir: "asc" }, done => progress.push(done));
const extras = await Api.fetchSdpExportExtras(Y, SEM, (whole.rows ?? []).map(r => r.scholarIdNumber));
const pages = asked.filter(a => a[0] === "scholars_sdp_checklist_page");
check("10 a download reads every page (not only the one on screen), in order, with the chosen filter; added credits and reconsiderations are asked in parts of 500 or fewer",
  whole.ok && whole.rows.map(r => r.scholarIdNumber).join() === everyone.join() && pages.map(a => a[1].p_page).join() === "1,2,3" && pages.every(a => a[1].p_filter === "reconsidered") && progress.join() === "200,400,450"
  && extras.ok && extras.reconsidered.size === 45 && asked.filter(a => a[0] === "scholars_sdp_reconsidered").every(a => a[1].p_ids.length <= 500), JSON.stringify({ ok: whole.ok, error: whole.error, n: whole.rows?.length, progress, extras: extras.error }));
globalThis.__rpc = async () => ({ data: null, error: { code: "XX000", message: "connection lost" } });
const broken = await Api.fetchSdpExportExtras(Y, SEM, ["M-0001"]);
check("11 if the database cannot answer, the download stops with the reason instead of making a file with wrong numbers", !broken.ok && /connection lost/.test(broken.error), JSON.stringify(broken));

console.log(`\n${passed} passed${failed ? `, ${failed} FAILED` : ""}`);
process.exit(failed ? 1 : 0);
