// tests/sdp-added-credits-shrink/db_tests.mjs — the credits added to a requirement shrink as the scholar earns the missing credits (supabase_migration_sdp_added_credits_shrink.sql), 8 checks
// Run:  node tests/sdp-added-credits-shrink/db_tests.mjs
import { buildDb } from "../../localdemo/build.mjs";
import { seedDb } from "../../localdemo/seed.mjs";
import fs from "node:fs";

let passed = 0, failed = 0;
const check = (name, ok, extra = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const { db } = await buildDb({ dataDir: "memory://", writeReport: false });
await seedDb(db);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const read = f => fs.readFileSync(f, "utf8");
const FILE = "supabase_migration_sdp_added_credits_shrink.sql", UNDO = "undo_sdp_added_credits_shrink.sql";

const Y = "2031-2032", BASIS = "1st Semester", NEXT = "2nd Semester";     // made-up years: the semester that was lacking, and the one whose requirement grew
const A = "TEST-0041", B = "TEST-0042";
const acts = {};
for (const cat of ["community_service", "community_volunteerism", "formation_program"]) acts[cat] = (await q("insert into sdp_activities(category, credits, all_year_levels) values ($1, 1, true) returning id", [cat]))[0].id;
let occ = 1;
const credit = (id, cat, sem, n = 1) => { const from = occ; occ += n; return q("insert into sdp_attendance (activity_id, scholar_id_number, attended_date, occurrence_number, school_year, semester) select $1, $2, current_date, g, $3, $4 from generate_series($5::int, $6::int) g", [acts[cat], id, Y, sem, from, from + n - 1]); };
// two scholars with an approved reconsideration of the 1st Semester: both lacked 3 Institutional and 3 Community, so +3 and +3 were added to the 2nd Semester
for (const [n, id] of [[1, A], [2, B]]) {
  const [req] = await q("insert into sdp_reconsideration_requests (scholar_id_number, school_year, term, basis_school_year, basis_term, status, lacking) values ($1, $2, $3, $2, $4, 'approved', $5::jsonb) returning id", [id, Y, `req-${n}`, BASIS, JSON.stringify({ community_service: 3, community_volunteerism: 3, formation_program: 0 })]);
  await q("insert into sdp_reconsideration_debts (request_id, scholar_id_number, category, amount, apply_school_year, apply_semester) values ($1, $2, 'community_service', 3, $3, $4), ($1, $2, 'community_volunteerism', 3, $3, $4)", [req.id, id, Y, NEXT]);
}
await db.exec(read(FILE)); await db.exec(read(FILE));      // twice: safe
const debt = async (id) => Object.fromEntries((await q("select category, amount, original_amount from sdp_reconsideration_debts where scholar_id_number = $1", [id])).map(r => [r.category, r]));
const req = async id => (await q("select public._sdp_required_map($1, $2, $3) m", [id, Y, NEXT]))[0].m;

let d = await debt(A);
check("1 the approved amounts are kept as the original (3 and 3), and what counts starts there", d.community_service.original_amount === 3 && d.community_volunteerism.original_amount === 3 && d.community_service.amount === 3 && d.community_volunteerism.amount === 3);

// the case of the report: after the approval the scholar earns 3 Institutional and 1 Community in the semester that was lacking
await credit(A, "community_service", BASIS, 3); await credit(A, "community_volunteerism", BASIS, 1);
d = await debt(A); let m = await req(A);
check("2 credits recorded later for the lacking semester lower what is added: Institutional 3 -> 0, Community 3 -> 2, so the requirement is 3 / 5 / 3", d.community_service.amount === 0 && d.community_volunteerism.amount === 2 && m.community_service === 3 && m.community_volunteerism === 5 && m.formation_program === 3, JSON.stringify([d, m]));
check("3 the approved amount stays as it was", d.community_service.original_amount === 3 && d.community_volunteerism.original_amount === 3);

await credit(A, "community_volunteerism", BASIS, 5);
d = await debt(A);
check("4 credit above what was lacking brings it to 0, never below", d.community_volunteerism.amount === 0 && (await req(A)).community_volunteerism === 3, JSON.stringify(d));

await q("delete from sdp_attendance where scholar_id_number = $1 and activity_id = $2 and occurrence_number = (select min(occurrence_number) from sdp_attendance where scholar_id_number = $1 and activity_id = $2)", [A, acts.community_service]);
d = await debt(A);
check("5 a credit taken away raises it again (Institutional 0 -> 1), and it never goes above the approved amount", d.community_service.amount === 1 && d.community_volunteerism.amount === 0);
await q("delete from sdp_attendance where scholar_id_number = $1", [A]);
d = await debt(A);
check("6 with no credits left it is back to the approved amount (3 and 3), not more", d.community_service.amount === 3 && d.community_volunteerism.amount === 3);

await credit(A, "community_service", NEXT, 4);
check("7 credits earned in the semester it was added to do not lower it (that semester's own credits pay it later, as before); another scholar is untouched",
  (await debt(A)).community_service.amount === 3 && (await debt(B)).community_service.amount === 3 && (await debt(B)).community_volunteerism.amount === 3);

await credit(A, "community_service", BASIS, 2);
const before = await debt(A);
await db.exec(read(UNDO));
const cols = (await q("select column_name from information_schema.columns where table_name = 'sdp_reconsideration_debts' and column_name = 'original_amount'"));
const after = await q("select category, amount from sdp_reconsideration_debts where scholar_id_number = $1 order by category", [A]);
const trg = (await q("select count(*)::int n from pg_trigger where tgname in ('a_sdp_debts_refresh_on_attendance', 'a_sdp_debts_refresh_on_reserved', 'sdp_debts_set_original')"))[0].n;
check("8 the undo puts the approved amounts back (3 and 3), removes the extra column, the functions and the automatic update, and keeps the debts",
  before.community_service.amount === 1 && cols.length === 0 && trg === 0 && after.length === 2 && after.every(r => r.amount === 3), JSON.stringify([before, after, trg]));
console.log(`\n${passed} passed${failed ? `, ${failed} FAILED` : ""}`);
process.exit(failed ? 1 : 0);
