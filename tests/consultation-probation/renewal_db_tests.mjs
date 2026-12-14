// tests/consultation-probation/renewal_db_tests.mjs — Probationary Monitoring: the Renewal status column and filter (supabase_migration_consultation_probation_renewal_status.sql)
// Run:  node tests/consultation-probation/renewal_db_tests.mjs
import { buildDb } from "../../localdemo/build.mjs";
import { seedDb, seedId } from "../../localdemo/seed.mjs";
import fs from "node:fs";

let passed = 0, failed = 0;
const check = (name, ok, extra = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const { db } = await buildDb({ dataDir: "memory://", writeReport: false });
await seedDb(db);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const read = f => fs.readFileSync(f, "utf8");
const FILE = "supabase_migration_consultation_probation_renewal_status.sql", UNDO = "undo_consultation_probation_renewal_status.sql";
async function as(uid, sql, params = []) {
  return db.transaction(async tx => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claims', $2, true)", [uid, JSON.stringify({ sub: uid, role: "authenticated" })]);
    return (await tx.query(sql, params)).rows;
  });
}
const attempt = async (uid, sql, params = []) => { try { return { ok: true, rows: await as(uid, sql, params) }; } catch (e) { return { ok: false, msg: String(e.message) }; } };
await db.exec(read(FILE)); await db.exec(read(FILE));      // twice: safe
const COUNSELOR = seedId("staff:demo.counselor"), PLAIN = seedId("staff:demo.plain");
const page = (uid, a = {}) => attempt(uid, "select * from public.scholar_probation_monitoring_renewal_page($1, $2, $3, $4, $5, $6, $7, $8)",
  [a.search ?? "PBR", a.attention ?? null, a.kind ?? null, a.renewal ?? null, "name", "asc", a.limit ?? 50, a.offset ?? 0]);

await q("delete from renewal_records"); await q("delete from renewal_windows");
const cur = (await q("insert into renewal_windows (school_year, term, opens_on, closes_on) values ('2026-2027', '1st Semester', '2026-10-01', '2026-12-31') returning id"))[0].id;
const prev = (await q("insert into renewal_windows (school_year, term, opens_on, closes_on) values ('2025-2026', '2nd Semester', '2026-03-01', '2026-04-30') returning id"))[0].id;
await q("set session_replication_role = replica");
await q(`insert into scholars (id, scholar_id_number, first_name, last_name, middle_name, birthday, email, contact_no, school, course, status, barangay, year_level, house_unit_no, street, city_municipality, province_region)
         select gen_random_uuid(), 'PBR-' || g, 'PBR', 'Name' || g, 'T', '2005-05-05', 'pbr' || g || '@demo.local', '09170000000', 'Test School', 'BS Test', 'Probationary', 'B', '2nd Year', '1', 'S', 'C', 'P' from generate_series(1, 5) g`);
const rec = (n, w, sy, term, stage, late = false) => q("insert into renewal_records (scholar_id_number, school_year, term, window_id, stage, is_late) values ($1, $2, $3, $4, $5, $6)", [`PBR-${n}`, sy, term, w, stage, late]);
await rec(1, cur, "2026-2027", "1st Semester", "renewed");
await rec(2, cur, "2026-2027", "1st Semester", "waiting_grades", true);
await rec(3, prev, "2025-2026", "2nd Semester", "renewed");                  // renewed LAST term only: for the current term this scholar has not applied
await rec(5, cur, "2026-2027", "1st Semester", "late_declined", true);
await q("set session_replication_role = origin");
const ids = r => r.rows.map(x => x.scholar_id_number);

const plain = await page(PLAIN);
check("1 only consultation staff can ask", !plain.ok && /Only consultation staff|Not authorized/i.test(plain.msg), plain.msg ?? "");
const all = await page(COUNSELOR);
const by = id => all.rows.find(x => x.scholar_id_number === id);
check("2 every row says where the renewal of the CURRENT term stands (a renewal of last term does not count), with the term", all.ok && all.rows.length === 5 && by("PBR-1").renewal_stage === "renewed" && by("PBR-2").renewal_stage === "waiting_grades" && by("PBR-2").renewal_late === true
  && by("PBR-3").renewal_stage === null && by("PBR-4").renewal_stage === null && by("PBR-5").renewal_stage === "late_declined" && all.rows.every(x => x.renewal_term === "1st Semester 2026-2027"), all.msg ?? JSON.stringify(all.rows));
const r = await page(COUNSELOR, { renewal: ["renewed"] }), p = await page(COUNSELOR, { renewal: ["in_progress"] }), n = await page(COUNSELOR, { renewal: ["not_applied"] }), two = await page(COUNSELOR, { renewal: ["renewed", "not_applied"], limit: 2 });
check("3 the filter works in the database (a declined late application is in none of the three), and the total follows it on every page", JSON.stringify(ids(r)) === '["PBR-1"]' && JSON.stringify(ids(p)) === '["PBR-2"]' && JSON.stringify(ids(n)) === '["PBR-3","PBR-4"]'
  && two.rows.length === 2 && Number(two.rows[0].total_count) === 3, JSON.stringify([ids(r), ids(p), ids(n), two.rows[0]?.total_count]));
const combo = await page(COUNSELOR, { renewal: ["renewed"], kind: "temporary" });
check("4 it combines with the other filters", combo.ok && combo.rows.length === 0, combo.msg ?? "");
await db.exec(read(UNDO));
check("5 the undo removes only the new function; the older list stays", (await q("select to_regprocedure('public.scholar_probation_monitoring_renewal_page(text,text[],text,text[],text,text,integer,integer,integer,integer)') a, to_regprocedure('public.scholar_probation_monitoring_page(text,text[],text,text,text,integer,integer,integer,integer)') b"))
  .every(x => x.a === null && x.b !== null));

console.log(`\n${passed} passed${failed ? `, ${failed} FAILED` : ""}`);
process.exit(failed ? 1 : 0);
