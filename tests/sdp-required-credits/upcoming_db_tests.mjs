// tests/sdp-required-credits/upcoming_db_tests.mjs — Required Credits for the semester AFTER the current one (website change only: the database already takes it)
// Run:  node tests/sdp-required-credits/upcoming_db_tests.mjs
import { buildDb } from "../../localdemo/build.mjs";
import { seedDb, seedId } from "../../localdemo/seed.mjs";
import { build } from "esbuild";

let passed = 0, failed = 0;
const check = (name, ok, extra = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };

// ── which semester the screen adds ──
const bundle = await build({ stdin: { contents: 'export * from "./src/lib/academicPeriods";', resolveDir: process.cwd(), loader: "ts" }, bundle: true, format: "esm", platform: "node", write: false, alias: { "@": "./src" }, logLevel: "silent" });
const P = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
const next = (y, s) => { const r = P.nextRegularSemester(y, s); return r ? `${r.term} ${r.schoolYear}` : null; };
check("1 after the 1st Semester comes the 2nd of the same school year; after the 2nd (or Summer) comes the 1st of the next; unreadable values add nothing",
  next("2026-2027", "1st Semester") === "2nd Semester 2026-2027" && next("2025-2026", "2nd Semester") === "1st Semester 2026-2027" && next("2025-2026", "Summer") === "1st Semester 2026-2027"
  && next("", "1st Semester") === null && next("2026-2027", "") === null);

const { db } = await buildDb({ dataDir: "memory://", writeReport: false });
await seedDb(db);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
async function as(uid, sql, params = []) {
  return db.transaction(async tx => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claims', $2, true)", [uid, JSON.stringify({ sub: uid, role: "authenticated" })]);
    return (await tx.query(sql, params)).rows;
  });
}
const SEAD = seedId("staff:demo.sead");
const SID = "TEST-0041", Y = "2031-2032", CUR = "1st Semester", NXT = "2nd Semester";
await q("update grading_period_settings set current_school_year = $1, current_semester = $2 where id = true", [Y, CUR]);
const dbNext = (await q("select * from public._sdp_next_semester($1, $2)", [Y, CUR]))[0];
check("2 the screen and the database agree on which semester is next", next(Y, CUR) === `${dbNext.semester} ${dbNext.school_year}`);

const required = async sem => (await as(SEAD, "select required_cs, required_cv, required_fp from public.sdp_required_page($1, $2, $3)", [Y, sem, SID]))[0];
const before = await required(CUR);
let applied;
try { applied = (await as(SEAD, "select public.sdp_required_apply($1, $2, $3::text[], 0, 1, null, false, 'test of the upcoming semester') r", [Y, NXT, [SID]]))[0].r; }
catch (e) { applied = { error: e.message }; }
const nxt = await required(NXT), cur = await required(CUR);
check("3 requirements can be set for the upcoming semester before it is on record; the current semester is not touched",
  applied.scholars_changed === 1 && nxt.required_cs === 0 && nxt.required_cv === 1 && nxt.required_fp === 3 && JSON.stringify(cur) === JSON.stringify(before) && cur.required_cs === 3, JSON.stringify({ applied, nxt, cur }));

const map = (await q("select public._sdp_required_map($1, $2, $3) m", [SID, Y, NXT]))[0].m;
check("4 the SDP rules read the new numbers for that semester (so they count when it begins)", map.community_service === 0 && map.community_volunteerism === 1 && map.formation_program === 3, JSON.stringify(map));

console.log(`\n${passed} passed${failed ? `, ${failed} FAILED` : ""}`);
process.exit(failed ? 1 : 0);
