// tests/sdp-checklist-owed-per-page/db_tests.mjs — the SDP Checklist asks for the added credits of the scholars on the page only (supabase_migration_sdp_checklist_owed_per_page.sql), 5 checks
// Why: a big renewal gave about 2,400 scholars added credits; the database returns at most 1,000 rows per answer, so everyone after the first 1,000 showed "/3" instead of "/6".
// Run:  node tests/sdp-checklist-owed-per-page/db_tests.mjs
import { buildDb } from "../../localdemo/build.mjs";
import { seedDb, seedId } from "../../localdemo/seed.mjs";
import fs from "node:fs";

let passed = 0, failed = 0;
const check = (name, ok, extra = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const { db } = await buildDb({ dataDir: "memory://", writeReport: false });
await seedDb(db);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const read = f => fs.readFileSync(f, "utf8");
const FILE = "supabase_migration_sdp_checklist_owed_per_page.sql", UNDO = "undo_sdp_checklist_owed_per_page.sql";
async function as(uid, sql, params = []) {
  return db.transaction(async tx => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claims', $2, true)", [uid, JSON.stringify({ sub: uid, role: "authenticated" })]);
    return (await tx.query(sql, params)).rows;
  });
}
const attempt = async (uid, sql, params = []) => { try { return { ok: true, rows: await as(uid, sql, params) }; } catch (e) { return { ok: false, msg: String(e.message) }; } };
await db.exec(read(FILE)); await db.exec(read(FILE));      // twice: safe
const SEAD = seedId("staff:demo.sead"), PLAIN = seedId("staff:demo.plain");
const num = n => `TEST-${String(n).padStart(4, "0")}`;
const AY = "2031-2032", AS = "2nd Semester";               // the semester whose requirement grows (made-up years)
for (const n of [1, 2, 3, 4]) {
  const [req] = await q("insert into sdp_reconsideration_requests (scholar_id_number, school_year, term, basis_school_year, basis_term, status, lacking) values ($1, '2031-2032', $2, '2031-2032', '1st Semester', 'approved', '{}'::jsonb) on conflict (scholar_id_number, school_year, term) do update set status = 'approved' returning id", [num(n), `req-${n}`]);
  await q("insert into sdp_reconsideration_debts (request_id, scholar_id_number, category, amount, apply_school_year, apply_semester) values ($1, $2, 'community_service', 3, $3, $4), ($1, $2, 'community_volunteerism', $5, $3, $4) on conflict do nothing", [req.id, num(n), AY, AS, n === 1 ? 2 : 3]);
}
const ask = (uid, list, year = AY, term = AS) => attempt(uid, "select * from public.scholars_sdp_extra_required_for($1, $2, $3)", [year, term, list]);

const plain = await ask(PLAIN, [num(1)]);
check("1 only staff who may see the Checklist can ask", !plain.ok && /Not authorized/.test(plain.msg), plain.msg);
const r = await ask(SEAD, [num(1), num(2), num(9)]);
const by = Object.fromEntries((r.rows ?? []).map(x => [x.scholar_id_number, x]));
check("2 it gives the added credits of the scholars asked about, per category (here +3 Institutional and +2 Community for the first one) and nobody who has none",
  r.ok && Object.keys(by).sort().join() === [num(1), num(2)].join() && by[num(1)].community_service === 3 && by[num(1)].community_volunteerism === 2 && by[num(1)].formation_program === 0 && by[num(2)].community_volunteerism === 3, JSON.stringify(r.rows ?? r.msg));
const part = await ask(SEAD, [num(4)]), empty = await ask(SEAD, []), other = await ask(SEAD, [num(1)], AY, "1st Semester");
check("3 only the scholars on the page are looked at (page by page); an empty page gives nothing; another semester gives nothing",
  part.rows.map(x => x.scholar_id_number).join() === num(4) && empty.rows.length === 0 && other.rows.length === 0);
// same answer as the earlier all-at-once function for those scholars
const all = await attempt(SEAD, "select * from public.scholars_sdp_extra_required($1, $2)", [AY, AS]);
const same = (all.rows ?? []).filter(x => [num(1), num(2)].includes(x.scholar_id_number)).sort((a, b) => a.scholar_id_number.localeCompare(b.scholar_id_number));
check("4 for the scholars asked about it gives the same numbers as the earlier function that answers for everyone",
  all.ok && same.length === 2 && same.every((x, i) => x.community_service === r.rows.find(y => y.scholar_id_number === x.scholar_id_number).community_service && x.community_volunteerism === r.rows.find(y => y.scholar_id_number === x.scholar_id_number).community_volunteerism && i < 2));
const before = Number((await q("select count(*)::int n from sdp_reconsideration_debts"))[0].n);
await db.exec(read(UNDO));
const gone = (await q("select to_regprocedure('public.scholars_sdp_extra_required_for(text,text,text[])') f"))[0].f;
check("5 after the undo the new function is gone, the earlier one still works and no credits were touched",
  gone === null && Number((await q("select count(*)::int n from sdp_reconsideration_debts"))[0].n) === before && (await attempt(SEAD, "select * from public.scholars_sdp_extra_required($1, $2)", [AY, AS])).ok);
console.log(`\n${passed} passed${failed ? `, ${failed} FAILED` : ""}`);
process.exit(failed ? 1 : 0);
