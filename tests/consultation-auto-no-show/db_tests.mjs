// tests/consultation-auto-no-show/db_tests.mjs — an unmarked booking becomes No-show by itself when its morning or afternoon ends, and a wrong one can be corrected
// (supabase_migration_consultation_auto_no_show.sql). Run:  node tests/consultation-auto-no-show/db_tests.mjs
import { buildDb } from "../../localdemo/build.mjs";
import { seedDb, seedId } from "../../localdemo/seed.mjs";
import fs from "node:fs";

let passed = 0, failed = 0;
const check = (name, ok, extra = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const { db } = await buildDb({ dataDir: "memory://", writeReport: false });
await seedDb(db);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const one = async (sql, params = []) => (await q(sql, params))[0];
const read = f => fs.readFileSync(f, "utf8");
const FILE = "supabase_migration_consultation_auto_no_show.sql", UNDO = "undo_consultation_auto_no_show.sql", PREVIEW = "check_consultation_auto_no_show_readonly.sql";
async function as(uid, fn, role = "authenticated") {
  return db.transaction(async tx => {
    await tx.exec(`set local role ${role}`);
    await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', $2, true), set_config('request.jwt.claims', $3, true)", [uid ?? "", role, JSON.stringify(uid ? { sub: uid, role } : { role })]);
    return fn(tx);
  });
}
const attempt = async (uid, sql, params = []) => { try { return { ok: true, rows: await as(uid, async tx => (await tx.query(sql, params)).rows) }; } catch (e) { return { ok: false, msg: String(e.message) }; } };
const COUNSELOR = seedId("staff:demo.counselor"), ADMIN = seedId("staff:demo.admin"), EVAL = seedId("staff:demo.evaluator");

// Everything the seed booked is moved far ahead, so only the bookings made here are in play.
await q("update counseling_slots set starts_at = starts_at + interval '300 days', ends_at = ends_at + interval '300 days' where state = 'booked'");
const manilaDate = offset => new Date(Date.now() + 8 * 3600e3 + offset * 86400e3).toISOString().slice(0, 10);
const at = (day, hm) => new Date(`${day}T${hm}:00+08:00`).toISOString();
const book = async (scholar, startsAt, { record = null, referral = null, staff = COUNSELOR } = {}) => (await one(
  `insert into counseling_slots (staff_id, starts_at, ends_at, state, record_id, referral_id, scholar_id_number, booked_at, minutes)
   values ($1, $2, $2::timestamptz + interval '10 minutes', 'booked', $3, $4, $5, now() - interval '9 days', 10) returning id`, [staff, startsAt, record, referral, scholar])).id;
const recordOf = async scholar => one("select * from renewal_records where scholar_id_number = $1 order by created_at desc limit 1", [scholar]);
const slot = id => one("select * from counseling_slots where id = $1", [id]);
const notices = async scholar => Number((await one("select count(*) n from scholar_notifications where scholar_id_number = $1 and kind like 'no_show%'", [scholar])).n);
const staffNotices = async () => Number((await one("select count(*) n from notifications")).n);

const recA = await recordOf("TEST-0044"), recB = await recordOf("TEST-0040");
await q("update renewal_records set consultation_done_at = null, no_show_flag = false, no_show_count = 0 where id = any($1)", [[recA.id, recB.id]]);
const referral = (await one(`insert into scholar_counseling_referrals (scholar_id_number, referred_by, referred_to, previous_semester_status, endorsed_for, status, failed_subjects, lacking_grades, remarks, reason)
  values ('TEST-0001', $1, $2, 'Retained', 'Renewal', 'booked', '[]'::jsonb, '[]'::jsonb, '', 'INC') returning id`, [EVAL, COUNSELOR])).id;

// ── old bookings, before the file is run ──
const oldRenewal = await book("TEST-0044", at(manilaDate(-10), "09:00"), { record: recA.id });
const oldReferral = await book("TEST-0001", at(manilaDate(-9), "13:00"), { referral });
const oldSelf = await book("TEST-0002", at(manilaDate(-8), "09:00"));
const oldWithRecord = await book("TEST-0003", at(manilaDate(-7), "09:00"));
await q("insert into scholar_counseling_records (scholar_id_number, status, consulted_by, date_visited) values ('TEST-0003', 'Regular', $1, $2)", [COUNSELOR, manilaDate(-7)]);
const ahead = await book("TEST-0004", at(manilaDate(5), "09:00"));
const preview = await q(read(PREVIEW));
check("1 the read-only check lists the past unmarked bookings and what will happen to each", preview.length === 4 && preview.filter(r => /^LEFT ALONE/.test(r.what_will_happen)).length === 1 && !preview.some(r => r.scholar_id_number === "TEST-0004"), JSON.stringify(preview.map(r => [r.scholar_id_number, r.what_will_happen])));

const before = { staff: await staffNotices(), a: await notices("TEST-0044"), r: await notices("TEST-0001"), s: await notices("TEST-0002") };
await db.exec(read(FILE));
check("2 old bookings become No-show, marked as automatic", (await q("select 1 from counseling_slots where id = any($1) and state = 'no_show' and auto_no_show", [[oldRenewal, oldReferral, oldSelf]])).length === 3);
check("3 quietly: no message to scholars or staff", await notices("TEST-0044") === before.a && await notices("TEST-0001") === before.r && await notices("TEST-0002") === before.s && await staffNotices() === before.staff);
check("4 a booking with a Daily Record for that day, and a future one, are left alone", (await slot(oldWithRecord)).state === "booked" && (await slot(ahead)).state === "booked");
let a = await recordOf("TEST-0044");
check("5 the renewal is flagged and counted, and its step does not change", a.no_show_flag === true && a.no_show_count === 1 && a.stage === recA.stage);
let f = await one("select * from scholar_counseling_referrals where id = $1", [referral]);
check("6 the referral waits for a new booking", f.status === "awaiting_booking" && f.referred_to === null);
check("7 the histories say it was the system", (await q("select 1 from counseling_booking_history where record_id = $1 and action = 'no_show' and actor_label = 'System' and note like 'Marked automatically%'", [recA.id])).length === 1
  && (await q("select 1 from renewal_history where record_id = $1 and actor_label = 'System' and note like '%marked automatically%'", [recA.id])).length === 1);

// ── the times ──
const due = async (day, hm) => (await one("select to_char(public._consult_no_show_due($1) at time zone 'Asia/Manila', 'HH24:MI') t", [at(day, hm)])).t;
const D = "2026-12-14";
check("8 due at noon for the morning and 5 PM for the afternoon; a late booking gets an hour", await due(D, "08:00") === "12:00" && await due(D, "13:00") === "17:00" && await due(D, "11:30") === "12:30" && await due(D, "16:40") === "17:40",
  [await due(D, "08:00"), await due(D, "13:00"), await due(D, "11:30"), await due(D, "16:40")].join(" "));
check("9 nobody signed in (or out) can run the job", !(await attempt(COUNSELOR, "select public.consultation_auto_no_show()")).ok && !(await attempt(null, "select public.consultation_auto_no_show()", [])).ok);

// ── from then on: with a message ──
const fresh = await book("TEST-0040", at(manilaDate(-1), "13:00"), { record: recB.id });
const n = Number((await one("select public.consultation_auto_no_show() n")).n);
check("10 the scheduled job marks the new one and tells the scholar once", n === 1 && (await slot(fresh)).state === "no_show" && await notices("TEST-0040") === 1, String(n));
check("11 running it again changes nothing", Number((await one("select public.consultation_auto_no_show() n")).n) === 0 && await notices("TEST-0040") === 1);

// ── two bookings on one day: one was attended, so the other is not called a No-show ──
const twin = await book("TEST-0007", at(manilaDate(-2), "09:00"));
const twinDone = await book("TEST-0007", at(manilaDate(-2), "09:10"), { staff: ADMIN });
await q("update counseling_slots set state = 'attended' where id = $1", [twinDone]);
const linked = await book("TEST-0008", at(manilaDate(-2), "09:20"));
const other = await book("TEST-0008", at(manilaDate(-2), "09:30"), { staff: ADMIN });
await q("update counseling_slots set state = 'attended' where id = $1", [other]);
await q("insert into scholar_counseling_records (scholar_id_number, status, consulted_by, date_visited, slot_id) values ('TEST-0008', 'Regular', $1, $2, $3)", [ADMIN, manilaDate(-2), other]);
await q("select public.consultation_auto_no_show()");
check("11b a second booking on a day the scholar attended (with or without its Daily Record yet) is left alone", (await slot(twin)).state === "booked" && (await slot(linked)).state === "booked" && await notices("TEST-0007") === 0 && await notices("TEST-0008") === 0);

// ── correcting a wrong one ──
const mark = (uid, id, outcome) => attempt(uid, "select public.counseling_mark_slot($1, $2) r", [id, outcome]);
check("12 another consultation staff member cannot correct it, and it cannot be marked No-show again", !(await mark(ADMIN, fresh, "attended")).ok && !(await mark(COUNSELOR, fresh, "no_show")).ok);
const fixed = await mark(COUNSELOR, fresh, "attended");
const b = await recordOf("TEST-0040");
check("13 the consultant corrects it to Attended and gets the Daily Record filled in", fixed.ok && fixed.rows[0].r.corrected === true && fixed.rows[0].r.scholar_id_number === "TEST-0040" && (await slot(fresh)).state === "attended" && (await slot(fresh)).auto_no_show === false, fixed.msg);
check("14 the renewal counts it as done: the flag and the count go back", b.consultation_done_at !== null && b.no_show_flag === false && b.no_show_count === 0);
check("15 the scholar is told about the correction", await notices("TEST-0040") === 2);
check("16 once corrected it cannot be changed again", !(await mark(COUNSELOR, fresh, "attended")).ok);

const rebooked = await book("TEST-0001", at(manilaDate(6), "09:00"), { referral });
await q("update scholar_counseling_referrals set status = 'booked', referred_to = $2 where id = $1", [referral, COUNSELOR]);
const fixedRef = await mark(COUNSELOR, oldReferral, "attended");
f = await one("select * from scholar_counseling_referrals where id = $1", [referral]);
check("17 correcting a referral puts it back to the consultant, and says another time was already booked", fixedRef.ok && f.status === "pending" && f.referred_to === COUNSELOR && fixedRef.rows[0].r.next_booking !== null && (await slot(rebooked)).state === "booked", fixedRef.msg ?? f.status);
const fixedSelf = await mark(COUNSELOR, oldSelf, "attended");
check("18 a scholar's own booking can be corrected too", fixedSelf.ok && (await slot(oldSelf)).state === "attended", fixedSelf.msg);

// ── by hand stays as before ──
const hand = await book("TEST-0005", at(manilaDate(-1), "09:00"));
const manual = await mark(COUNSELOR, hand, "no_show");
check("19 a No-show pressed by hand is not automatic and cannot be undone", manual.ok && (await slot(hand)).auto_no_show === false && !(await mark(COUNSELOR, hand, "attended")).ok, manual.msg);
const normal = await book("TEST-0006", at(manilaDate(1), "09:00"));
const att = await mark(COUNSELOR, normal, "attended");
check("20 pressing Attended on a normal booking works as before", att.ok && att.rows[0].r.corrected === false && (await slot(normal)).state === "attended", att.msg);
const mine = await attempt(COUNSELOR, "select auto_no_show from counseling_slots where id = $1", [oldRenewal]);
check("21 the consultant can see whether their appointment was marked automatically", mine.ok && mine.rows[0]?.auto_no_show === true, mine.msg);

await db.exec(read(FILE));
check("22 the file can be run twice", (await slot(ahead)).state === "booked");
await db.exec(read(UNDO)); await db.exec(read(UNDO));
check("23 the undo turns the automation off and keeps the marks", Number((await one("select count(*) n from pg_proc where proname = 'consultation_auto_no_show'")).n) === 0 && (await slot(oldRenewal)).state === "no_show");
check("24 and a wrong one can still be corrected after the undo", (await mark(COUNSELOR, oldRenewal, "attended")).ok);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
