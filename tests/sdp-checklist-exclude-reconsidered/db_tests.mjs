// tests/sdp-checklist-exclude-reconsidered/db_tests.mjs — "Not complied" without the SDP-reconsidered scholars (supabase_migration_sdp_checklist_exclude_reconsidered.sql)
// Run:  node tests/sdp-checklist-exclude-reconsidered/db_tests.mjs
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
const FILE = "supabase_migration_sdp_checklist_exclude_reconsidered.sql", UNDO = "undo_sdp_checklist_exclude_reconsidered.sql";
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
for (const [n, year] of [[42, "2nd Year"], [43, "3rd Year"], [44, "2nd Year"], [45, "2nd Year"]]) await q("update scholars set year_level = $2 where scholar_id_number = $1", [num(n), year]);
await q("delete from sdp_reconsideration_requests");
// a reconsideration of the semester before, approved, that added 1 credit to the semester `apply`
const owe = async (n, applyYear, applySem) => {
  const id = (await q("insert into sdp_reconsideration_requests (scholar_id_number, school_year, term, basis_school_year, basis_term, status, lacking) values ($1, $2, $3, '2030-2031', '2nd Semester', 'approved', '{}'::jsonb) returning id", [num(n), Y, `req-${n}`]))[0].id;
  await q("insert into sdp_reconsideration_debts (request_id, scholar_id_number, category, amount, apply_school_year, apply_semester) values ($1, $2, 'community_service', 1, $3, $4)", [id, num(n), applyYear, applySem]);
};
// 42 and 43 owe credits in the viewed semester; 44 owes them in ANOTHER semester; 45 has a request still waiting; none of them has credits
await owe(42, Y, SEM); await owe(43, Y, SEM); await owe(44, Y, "2nd Semester");
await q("insert into sdp_reconsideration_requests (scholar_id_number, school_year, term, basis_school_year, basis_term, status, lacking) values ($1, $2, 'req-45', $2, $3, 'pending', '{}'::jsonb)", [num(45), Y, SEM]);

const page = (filter, { search = "", sort = "default", dir = "asc", year = null, p = 1, size = 200, uid = SEAD } = {}) =>
  attempt(uid, `select * from public.scholars_sdp_checklist_page($1, $2, $3, $4, $5, $6, $7, $8${year ? ", $9" : ""})`, [Y, SEM, search, filter, sort, dir, p, size, ...(year ? [year] : [])]);
const count = (year = null, uid = SEAD) => attempt(uid, `select * from public.scholars_sdp_not_complied_reconsidered($1, $2${year ? ", $3" : ""})`, year ? [Y, SEM, year] : [Y, SEM]);
const ids = r => (r.rows ?? []).map(x => x.scholar_id_number);

await db.exec(read(UNDO));      // the file may already be in the built database
const snapshot = async () => {
  const out = [];
  for (const [filter, opts] of [["all", {}], ["complied", {}], ["not_complied", {}], ["reconsidered", {}], ["not_complied_unrenewed", {}], ["not_complied", { year: "2nd Year" }]]) {
    const r = await page(filter, opts);
    if (!r.ok) throw new Error(`snapshot ${filter}: ${r.msg}`);
    out.push(r.rows);
  }
  return JSON.stringify(out);
};
const before = await snapshot();
await db.exec(read(FILE)); await db.exec(read(FILE));      // twice: safe
check("1 the filters that were there before give exactly the same rows", (await snapshot()) === before);

const noList = await page("not_complied_no_recon", { uid: PLAIN }), noCount = await count(null, PLAIN);
check("2 only SDP Monitoring staff can ask", !noList.ok && /Not authorized/.test(noList.msg) && !noCount.ok && /Not authorized/.test(noCount.msg), `${noList.msg} | ${noCount.msg}`);

const all = await page("not_complied"), left = await page("not_complied_no_recon");
check("3 it leaves out exactly the scholars whose reconsideration added credits to the viewed semester",
  left.ok && [42, 43].every(n => ids(all).includes(num(n)) && !ids(left).includes(num(n))) && ids(left).length === ids(all).length - 2 && left.rows.every(r => r.complied === false), `${ids(left).length} vs ${ids(all).length} ${left.msg ?? ""}`);
check("4 it keeps those who owe credits in another semester and those whose request is still waiting", [44, 45].every(n => ids(left).includes(num(n))));

const c = await count(), c3 = await count("3rd Year"), left3 = await page("not_complied_no_recon", { year: "3rd Year" });
check("5 the numbers match the list and follow the year level",
  Number(c.rows?.[0].reconsidered_before) === 2 && Number(c.rows[0].others) === ids(left).length && Number(c3.rows[0].reconsidered_before) === 1 && Number(c3.rows[0].others) === ids(left3).length, `${c.msg ?? ""} ${JSON.stringify([c.rows, c3.rows])}`);

const found = await page("not_complied_no_recon", { search: num(44).toLowerCase() }), gone42 = await page("not_complied_no_recon", { search: num(42).toLowerCase() }), p2 = await page("not_complied_no_recon", { sort: "id", p: 2, size: 1 });
check("6 it combines with the search, the sort and the pages", ids(found).join() === num(44) && gone42.rows.length === 0 && p2.rows.length === 1 && Number(p2.rows[0].total_count) === ids(left).length);

await db.exec(read(UNDO));
const after = await page("not_complied_no_recon"), fnGone = (await q("select to_regprocedure('public.scholars_sdp_not_complied_reconsidered(text,text,text)') f"))[0].f;
check("7 after the undo the filter and the count are gone, the others are as before, and nothing about the reconsiderations changed",
  !after.ok && /Unknown filter/.test(after.msg) && fnGone === null && (await snapshot()) === before && Number((await q("select count(*)::int n from sdp_reconsideration_debts"))[0].n) === 3, after.msg);

// ── the website's words and answers ──
const standIn = {
  name: "stand-in",
  setup(b) {
    b.onResolve({ filter: /^@\/lib\/supabase$/ }, () => ({ path: "db", namespace: "stand-in" }));
    b.onLoad({ filter: /.*/, namespace: "stand-in" }, () => ({ contents: "export const supabase = { rpc: (fn, args) => globalThis.__rpc(fn, args) };", loader: "js" }));
  },
};
const bundle = await build({ stdin: { contents: 'export * from "./src/lib/sdpChecklistExport"; export { fetchSdpNotCompliedRecon } from "./src/sead/sdpMonitorApi";', resolveDir: process.cwd(), loader: "ts" }, bundle: true, format: "esm", platform: "node", write: false, plugins: [standIn], alias: { "@": "./src" }, define: { "import.meta.env": "{}" }, logLevel: "silent" });
const X = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
check("8 the downloaded file says the reconsidered scholars were left out, and has a clear file name",
  X.checklistFilterSummary({ semester: "1st Semester 2031-2032", filter: "not_complied_no_recon", yearLevel: "", search: "" }) === "Semester: 1st Semester 2031-2032 | SDP result: Not complied, without SDP-reconsidered scholars | Year level: All"
  && X.checklistFilePrefix("2031-2032", "1st Semester", "not_complied_no_recon") === "SDP_Checklist_2031-2032_1st_Semester_Not_complied_without_SDP-reconsidered_scholars");

globalThis.__rpc = async () => ({ data: [{ reconsidered_before: "2", others: "7" }], error: null });
const got = await X.fetchSdpNotCompliedRecon({ schoolYear: Y, semester: SEM });
globalThis.__rpc = async () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
const missing = await X.fetchSdpNotCompliedRecon({ schoolYear: Y, semester: SEM });
check("9 the website offers the choice only when the database gives an answer (not before the SQL is run)", got?.reconsideredBefore === 2 && got?.others === 7 && missing === null);

console.log(`\n${passed} passed${failed ? `, ${failed} FAILED` : ""}`);
process.exit(failed ? 1 : 0);
