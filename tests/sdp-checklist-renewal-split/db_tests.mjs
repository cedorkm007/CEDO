// tests/sdp-checklist-renewal-split/db_tests.mjs — the SDP Checklist's "Not complied" split into Renewed / Not renewed (supabase_migration_sdp_checklist_renewal_split.sql)
// Run:  node tests/sdp-checklist-renewal-split/db_tests.mjs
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
const FILE = "supabase_migration_sdp_checklist_renewal_split.sql", UNDO = "undo_sdp_checklist_renewal_split.sql";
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

const Y = "2031-2032", SEM = "1st Semester", NEXT = "2nd Semester";
await q("update grading_period_settings set current_school_year = $1, current_semester = $2 where id = true", [Y, SEM]);
// 41 has all the credits; everyone else has none (Not complied).
for (const cat of ["community_service", "community_volunteerism", "formation_program"]) {
  const a = (await q("insert into sdp_activities(category, credits, all_year_levels) values ($1, 1, true) returning id", [cat]))[0].id;
  await q("insert into sdp_attendance (activity_id, scholar_id_number, attended_date, occurrence_number, school_year, semester) select $1, $2, current_date, g, $3, $4 from generate_series(1, 3) g", [a, num(41), Y, SEM]);
}
for (const [n, year] of [[41, "1st Year"], [42, "2nd Year"], [43, "3rd Year"], [44, "2nd Year"], [45, "2nd Year"], [46, "2nd Year"]]) await q("update scholars set year_level = $2 where scholar_id_number = $1", [num(n), year]);
const win = async (y, t, testers = null) => (await q("insert into renewal_windows (school_year, term, opens_on, closes_on, late_allowed, created_by, testers) values ($1, $2, current_date - 3, current_date + 10, true, $3, $4) returning id", [y, t, seedId("staff:demo.evaluator"), testers]))[0].id;
const rec = (n, y, t, stage, windowId) => q("insert into renewal_records (scholar_id_number, school_year, term, stage, window_id) values ($1, $2, $3, $4, $5)", [num(n), y, t, stage, windowId]);
const real = await win(Y, NEXT), testWin = await win(Y, NEXT, [num(45)]), later = await win("2032-2033", "1st Semester");
// renewed for the next semester: 41 (but complied), 42, 43 (a record with no window); 44 only applied; 45 renewed in a TEST window; 46 renewed for ANOTHER semester
await rec(41, Y, NEXT, "renewed", real); await rec(42, Y, NEXT, "renewed", real); await rec(43, Y, NEXT, "renewed", null);
await rec(44, Y, NEXT, "submitted", real); await rec(45, Y, NEXT, "renewed", testWin); await rec(46, "2032-2033", "1st Semester", "renewed", later);
await win("2040-2041", "2nd Semester", [num(45)]);      // a semester whose only renewal is a test

const page = (filter, { search = "", sort = "default", dir = "asc", year = null, p = 1, size = 200, uid = SEAD, y = Y, sem = SEM } = {}) =>
  attempt(uid, `select * from public.scholars_sdp_checklist_page($1, $2, $3, $4, $5, $6, $7, $8${year ? ", $9" : ""})`, [y, sem, search, filter, sort, dir, p, size, ...(year ? [year] : [])]);
const split = (year = null, { uid = SEAD, y = Y, sem = SEM } = {}) => attempt(uid, `select * from public.scholars_sdp_not_complied_by_renewal($1, $2${year ? ", $3" : ""})`, year ? [y, sem, year] : [y, sem]);
const ids = r => (r.rows ?? []).map(x => x.scholar_id_number);

await db.exec(read(UNDO));      // the file may already be in the built database
const snapshot = async () => {
  const out = [];
  for (const [filter, opts] of [["all", {}], ["complied", {}], ["not_complied", {}], ["reconsidered", {}], ["all", { sort: "result", dir: "desc" }], ["not_complied", { year: "2nd Year" }]]) {
    const r = await page(filter, opts);
    if (!r.ok) throw new Error(`snapshot ${filter}: ${r.msg}`);
    out.push(r.rows);
  }
  return JSON.stringify(out);
};
const before = await snapshot();
await db.exec(read(FILE)); await db.exec(read(FILE));      // twice: safe
check("1 the filters that were there before give exactly the same rows", (await snapshot()) === before);

const noList = await page("not_complied_unrenewed", { uid: PLAIN }), noCount = await split(null, { uid: PLAIN });
check("2 only SDP Monitoring staff can ask", !noList.ok && /Not authorized/.test(noList.msg) && !noCount.ok && /Not authorized/.test(noCount.msg), `${noList.msg} | ${noCount.msg}`);

const all = await page("not_complied"), ren = await page("not_complied_renewed"), un = await page("not_complied_unrenewed");
check("3 Renewed = not complied AND renewal confirmed for the following semester (not the complied one)",
  ren.ok && ids(ren).sort().join() === [num(42), num(43)].join() && ren.rows.every(r => r.complied === false && Number(r.total_count) === 2), JSON.stringify(ids(ren)) + (ren.msg ?? ""));
check("4 Not renewed = every other not complied scholar: still applying, renewed only in a test window, or renewed for another semester",
  un.ok && [44, 45, 46].every(n => ids(un).includes(num(n))) && ![41, 42, 43].some(n => ids(un).includes(num(n))) && un.rows.every(r => r.complied === false), un.msg);
check("5 the two halves together are exactly the Not complied list, with nobody in both",
  [...ids(ren), ...ids(un)].sort().join() === ids(all).sort().join() && ids(all).length > 10, `${ids(ren).length} + ${ids(un).length} vs ${ids(all).length}`);

const c = await split(), c2 = await split("2nd Year"), un2 = await page("not_complied_unrenewed", { year: "2nd Year" }), ren2 = await page("not_complied_renewed", { year: "2nd Year" });
check("6 the numbers on the buttons match the lists, name the following semester, and follow the year level",
  c.rows?.length === 1 && c.rows[0].renewal_school_year === Y && c.rows[0].renewal_semester === NEXT && Number(c.rows[0].renewed) === ids(ren).length && Number(c.rows[0].not_renewed) === ids(un).length
  && Number(c2.rows[0].renewed) === ids(ren2).length && Number(c2.rows[0].renewed) === 1 && Number(c2.rows[0].not_renewed) === ids(un2).length, `${c.msg ?? ""} ${JSON.stringify([c.rows, c2.rows])}`);

const found = await page("not_complied_unrenewed", { search: num(44).toLowerCase() }), desc = await page("not_complied_renewed", { sort: "id", dir: "desc" }), p2 = await page("not_complied_renewed", { sort: "id", p: 2, size: 1 });
check("7 they combine with the search, the sort and the pages", ids(found).join() === num(44) && ids(desc).join() === [num(43), num(42)].join() && ids(p2).join() === num(43) && Number(p2.rows[0].total_count) === 2);

const none = await split(null, { y: "2029-2030" }), summer = await split(null, { sem: "Summer" }), testOnly = await split(null, { y: "2040-2041" });
check("8 no split where there is no renewal for the following semester (none at all, Summer, or only a test)",
  none.ok && none.rows.length === 0 && summer.ok && summer.rows.length === 0 && testOnly.ok && testOnly.rows.length === 0, `${none.msg} ${summer.msg} ${testOnly.msg} ${JSON.stringify([none.rows, testOnly.rows])}`);

await db.exec(read(UNDO));
const after = await page("not_complied_unrenewed"), gone = (await q("select to_regprocedure('public.scholars_sdp_not_complied_by_renewal(text,text,text)') f"))[0].f;
check("9 after the undo the two filters and the count are gone, the others are as before, and no renewal record changed",
  !after.ok && /Unknown filter/.test(after.msg) && gone === null && (await snapshot()) === before && Number((await q("select count(*)::int n from renewal_records where school_year in ($1, '2032-2033') and stage = 'renewed'", [Y]))[0].n) === 5, after.msg);

// ── the words in the downloaded file ──
const standIn = {
  name: "stand-in",
  setup(b) {
    b.onResolve({ filter: /^@\/lib\/supabase$/ }, () => ({ path: "db", namespace: "stand-in" }));
    b.onLoad({ filter: /.*/, namespace: "stand-in" }, () => ({ contents: "export const supabase = { rpc: (fn, args) => globalThis.__rpc(fn, args) };", loader: "js" }));
  },
};
const bundle = await build({ stdin: { contents: 'export * from "./src/lib/sdpChecklistExport"; export { fetchSdpNotCompliedSplit } from "./src/sead/sdpMonitorApi";', resolveDir: process.cwd(), loader: "ts" }, bundle: true, format: "esm", platform: "node", write: false, plugins: [standIn], alias: { "@": "./src" }, define: { "import.meta.env": "{}" }, logLevel: "silent" });
const X = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
const f = { semester: "1st Semester 2031-2032", yearLevel: "", search: "", renewalSemester: "2nd Semester 2031-2032" };
check("10 the file says which renewal it means, only for the two halves, and has a clear file name",
  X.checklistFilterSummary({ ...f, filter: "not_complied_unrenewed" }) === "Semester: 1st Semester 2031-2032 | SDP result: Not complied, not renewed for 2nd Semester 2031-2032 | Year level: All"
  && X.checklistFilterSummary({ ...f, filter: "not_complied_renewed" }).includes("Not complied, renewed for 2nd Semester 2031-2032")
  && X.checklistFilterSummary({ ...f, filter: "not_complied" }).includes("SDP result: Not complied | ")
  && X.checklistFilePrefix("2031-2032", "1st Semester", "not_complied_unrenewed") === "SDP_Checklist_2031-2032_1st_Semester_Not_complied_not_renewed");

globalThis.__rpc = async () => ({ data: [{ renewal_school_year: Y, renewal_semester: NEXT, renewed: "2", not_renewed: "7" }], error: null });
const got = await X.fetchSdpNotCompliedSplit({ schoolYear: Y, semester: SEM });
globalThis.__rpc = async () => ({ data: [], error: null });
const empty = await X.fetchSdpNotCompliedSplit({ schoolYear: Y, semester: SEM });
globalThis.__rpc = async () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
const missing = await X.fetchSdpNotCompliedSplit({ schoolYear: Y, semester: SEM });
check("11 the website offers the split only when the database gives an answer (not before the SQL is run)", got?.renewed === 2 && got?.notRenewed === 7 && got?.semester === NEXT && empty === null && missing === null);

console.log(`\n${passed} passed${failed ? `, ${failed} FAILED` : ""}`);
process.exit(failed ? 1 : 0);
