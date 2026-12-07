// tests/renewal-change-staff/db_tests.mjs — the renewal evaluator changes the consultation staff of a booked consultation without returning the application
// (supabase_migration_renewal_change_consultation_staff.sql). Run:  node tests/renewal-change-staff/db_tests.mjs
import { buildDb } from "../../localdemo/build.mjs";
import { seedDb, seedId } from "../../localdemo/seed.mjs";
import { build } from "esbuild";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

let passed = 0, failed = 0;
const check = (name, ok, extra = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "chg-")), "a.mjs");
await build({ entryPoints: ["src/lib/renewalActions.ts"], bundle: true, format: "esm", platform: "node", outfile, logLevel: "error", alias: { "@": path.resolve("src") } });
const A = await import(pathToFileURL(outfile).href);
const { db } = await buildDb({ dataDir: "memory://", writeReport: false });
await seedDb(db);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const read = f => fs.readFileSync(f, "utf8");
const FILE = "supabase_migration_renewal_change_consultation_staff.sql", UNDO = "undo_renewal_change_consultation_staff.sql";
await db.exec(read(FILE)); await db.exec(read(FILE));      // twice: safe
async function as(uid, fn, role = "authenticated") {
  return db.transaction(async tx => {
    await tx.exec(`set local role ${role}`);
    await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', $2, true), set_config('request.jwt.claims', $3, true)", [uid ?? "", role, JSON.stringify(uid ? { sub: uid, role } : { role })]);
    return fn(tx);
  });
}
const attempt = async (uid, sql, params = []) => { try { return { ok: true, rows: await as(uid, async tx => (await tx.query(sql, params)).rows) }; } catch (e) { return { ok: false, msg: String(e.message) }; } };
const EVAL = seedId("staff:demo.evaluator"), COUNSELOR = seedId("staff:demo.counselor"), ADMIN = seedId("staff:demo.admin"), PLAIN = seedId("staff:demo.plain");
// a second and a third consultation staff member for the test (one with open time that morning, one without)
const DOCS = seedId("staff:demo.docs");
for (const id of [ADMIN, DOCS]) await q("insert into staff_account_tags (staff_id, tag_key) values ($1, 'scholar_counseling') on conflict do nothing", [id]);
const manilaDate = offset => new Date(Date.now() + 8 * 3600e3 + offset * 86400e3).toISOString().slice(0, 10);
const at = (day, hm) => new Date(`${day}T${hm}:00+08:00`).toISOString();
const D = manilaDate(14);
await attempt(COUNSELOR, "select public.counseling_availability_save(null, $1, $2, false)", [at(D, "09:00"), at(D, "11:00")]);
await attempt(ADMIN, "select public.counseling_availability_save(null, $1, $2, false)", [at(D, "09:00"), at(D, "10:00")]);
const two = (await q("select * from renewal_records where scholar_id_number = 'TEST-0044' order by created_at desc limit 1"))[0];
const options = async uid => attempt(uid, "select public.renewal_consult_staff_options($1) r", [two.id]);
const change = async (uid, staff, force = false) => attempt(uid, "select public.renewal_consult_change_staff($1, $2, $3) r", [two.id, staff, force]);

check("1 with nothing booked there is nothing to change", (await options(EVAL)).rows[0].r === null && !(await change(EVAL, ADMIN)).ok);
const book = await attempt(EVAL, "select public.renewal_refer_book($1, 'two_plus_failed', $2, 'AM', $3)", [two.id, D, COUNSELOR]);
const slot0 = (await q("select * from counseling_slots where record_id = $1 and state = 'booked'", [two.id]))[0];
check("2 (setup) a consultation is booked with the first staff member", book.ok && slot0?.staff_id === COUNSELOR, book.msg);

for (const [name, uid] of [["a plain staff member", PLAIN], ["a consultation staff member who is not the evaluator", COUNSELOR]]) {
  const o = await options(uid), c = await change(uid, ADMIN);
  check(`3 ${name} cannot see the choices or change it`, !o.ok && !c.ok && /Evaluator/.test(c.msg), c.msg);
}
const o = (await options(EVAL)).rows[0].r;
const adm = o.staff.find(s => s.staffId === ADMIN), none = o.staff.find(s => s.staffId === DOCS);
check("4 the evaluator sees who it is with now and the other consultation staff with their free minutes (no open time = null); the current one is not offered",
  o.staffId === COUNSELOR && !o.staff.some(s => s.staffId === COUNSELOR) && !o.staff.some(s => s.staffId === PLAIN) && adm.freeMinutes === 60 && none.freeMinutes === null, JSON.stringify(o.staff));
check("5 someone who is not consultation staff, or nobody, is refused; the same person changes nothing", !(await change(EVAL, PLAIN)).ok && !(await change(EVAL, null)).ok && (await change(EVAL, COUNSELOR)).rows[0].r.unchanged === true);

const before = (await q("select * from renewal_records where id = $1", [two.id]))[0];
const done = await change(EVAL, ADMIN);
const slot1 = (await q("select * from counseling_slots where record_id = $1 and state = 'booked'", [two.id]))[0];
const after = (await q("select * from renewal_records where id = $1", [two.id]))[0];
check("6 the change: same appointment, same day, time, type and minutes; only the staff member is new",
  done.ok && done.rows[0].r.ok === true && slot1.id === slot0.id && slot1.staff_id === ADMIN && +slot1.starts_at === +slot0.starts_at && +slot1.ends_at === +slot0.ends_at && slot1.consult_type === slot0.consult_type && slot1.minutes === slot0.minutes, done.msg);
check("7 the application is NOT reverted or changed", after.stage === before.stage && JSON.stringify(after.evaluation) === JSON.stringify(before.evaluation) && after.consultation_required === before.consultation_required);
check("8 the scholar is told, and both histories say who changed it",
  Number((await q("select count(*) n from scholar_notifications where scholar_id_number = 'TEST-0044' and title = 'Your consultation staff was changed'"))[0].n) === 1
  && Number((await q("select count(*) n from counseling_booking_history where record_id = $1 and action = 'staff_changed' and staff_id = $2 and note like 'From %'", [two.id, ADMIN]))[0].n) === 1
  && Number((await q("select count(*) n from renewal_history where record_id = $1 and note like '%changed the consultation staff%'", [two.id]))[0].n) === 1);
const calNew = await attempt(ADMIN, "select * from counseling_slots where id = $1", [slot0.id]), calOld = await attempt(COUNSELOR, "select * from counseling_slots where id = $1", [slot0.id]);
check("9 the appointment is now the new staff member's, not the old one's", calNew.rows?.length === 1 && calOld.rows?.length === 0);

const ask = await change(EVAL, DOCS);
check("10 a staff member with no open time then asks for a confirmation first, and nothing changes yet", ask.ok && ask.rows[0].r.needsConfirm === true && ask.rows[0].r.freeMinutes === null
  && (await q("select staff_id from counseling_slots where id = $1", [slot0.id]))[0].staff_id === ADMIN);
const forced = await change(EVAL, DOCS, true);
check("11 after confirming it is changed", forced.ok && forced.rows[0].r.ok === true && (await q("select staff_id from counseling_slots where id = $1", [slot0.id]))[0].staff_id === DOCS);
await q("update counseling_slots set state = 'cancelled' where id = $1", [slot0.id]).catch(async () => { await q("delete from counseling_slots where id = $1", [slot0.id]); });
check("12 once the booking is gone (cancelled or marked) it can no longer be changed", !(await change(EVAL, ADMIN)).ok);

check("13 the button: offered only for an application with a booked consultation, to the evaluator, and never together with Refer for Consultation",
  A.canChangeConsultationStaff({ recordId: "r", nextConsultation: "2026-12-20T01:00:00Z" }) === true && A.canChangeConsultationStaff({ recordId: "r", nextConsultation: null }) === false && A.canChangeConsultationStaff(null) === false
  && A.CHANGE_STAFF_ACTION.role === "evaluator" && A.canReferForConsultation({ failed: 2, drp: 0, inc: 0 }, { recordId: "r", stage: "x", consultationDoneAt: null, nextConsultation: "2026-12-20T01:00:00Z" }) === false);

let again = "";
try { await db.exec(read("supabase_migration_consultation_change_type.sql")); } catch (e) { again = String(e.message); await db.exec("rollback").catch(() => {}); }
check("13b running the older change-type file again still works with staff changes in the history, and keeps them allowed", again === ""
  && /staff_changed/.test((await q("select pg_get_constraintdef(oid) d from pg_constraint where conname = 'counseling_booking_history_action_check'"))[0].d), again);

await db.exec(read(UNDO)); await db.exec(read(UNDO));
check("14 the undo removes the two functions and keeps the history", (await q("select count(*)::int n from pg_proc where proname in ('renewal_consult_change_staff', 'renewal_consult_staff_options')"))[0].n === 0
  && Number((await q("select count(*) n from counseling_booking_history where action = 'staff_changed'"))[0].n) === 2);
await db.exec(read(FILE));
check("15 and it can be run again afterwards", (await options(EVAL)).ok);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
