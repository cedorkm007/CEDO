// tests/consultation-change-type/db_tests.mjs — staff change the type of a referral / appointment (5 checks, short on purpose)
// Run:  node tests/consultation-change-type/db_tests.mjs        (throwaway in-memory database; nothing real is touched)
import { buildDb } from "../../localdemo/build.mjs";
import { seedDb, seedId } from "../../localdemo/seed.mjs";
import fs from "node:fs";

let passed = 0, failed = 0;
const check = (name, ok, extra = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const { db } = await buildDb({ dataDir: "memory://", writeReport: false });
await seedDb(db);
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const file = async f => { try { await db.exec(fs.readFileSync(f, "utf8")); return { ok: true }; } catch (e) { await db.exec("rollback").catch(() => {}); return { ok: false, msg: String(e.message) }; } };
async function as(uid, sql, p = []) {
  return db.transaction(async tx => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claims', $2, true)", [uid, JSON.stringify({ sub: uid, role: "authenticated" })]);
    return (await tx.query(sql, p)).rows;
  });
}
const attempt = async (uid, sql, p = []) => { try { return { ok: true, rows: await as(uid, sql, p) }; } catch (e) { return { ok: false, msg: String(e.message) }; } };

const EVALUATOR = seedId("staff:demo.evaluator"), COUNSELOR = seedId("staff:demo.counselor"), PLAIN = seedId("staff:demo.plain");
const D = new Date(Date.now() + 8 * 3600e3 + 14 * 86400e3).toISOString().slice(0, 10);
const free = (await q(`select s.id, s.scholar_id_number n from scholars s where s.status not in ('Removed', 'On leave') and not exists (select 1 from scholar_counseling_referrals f where f.scholar_id_number = s.scholar_id_number)
  and not exists (select 1 from renewal_records r where r.scholar_id_number = s.scholar_id_number) and not exists (select 1 from counseling_slots x where x.scholar_id_number = s.scholar_id_number) order by 2 limit 2`));
const [R1, R2] = free;
await as(COUNSELOR, "select public.counseling_availability_save(null, $1, $2, false)", [new Date(`${D}T09:00:00+08:00`).toISOString(), new Date(`${D}T09:30:00+08:00`).toISOString()]);   // 30 minutes only
const refer = async s => (await as(EVALUATOR, "select public.create_consultation_referral($1, 'one_failed', 'Retained', '[]'::jsonb, '[]'::jsonb, 'Renewal', current_date) id", [s.n]))[0].id;
const run1 = await file("supabase_migration_consultation_change_type.sql"), run2 = await file("supabase_migration_consultation_change_type.sql");
const f1 = await refer(R1), f2 = await refer(R2);
const info = async (uid, args) => (await as(uid, "select consultation_type_info($1, $2, $3) r", [args.record ?? null, args.slot ?? null, args.referral ?? null]))[0].r;
const change = (uid, type, args, force = false) => attempt(uid, "select consultation_change_type($1, $2, $3, $4) r", [type, args.slot ?? null, args.referral ?? null, force]);
const reason = async f => (await q("select reason, status from scholar_counseling_referrals where id = $1", [f]))[0];
const notes = async s => Number((await q("select count(*)::int c from scholar_notifications where scholar_id_number = $1 and title = 'Your consultation type was changed'", [s.n]))[0].c);

// 1. a referral waiting to be booked
const before = await info(EVALUATOR, { referral: f1 });
const c1 = await change(EVALUATOR, "inc", { referral: f1 });
const mine = (await as(R1.id, "select * from consultation_my_referrals()"))[0];
check("1 the file runs twice; the evaluator changes the reason of a referral that is not booked yet, the scholar sees the new reason and is told",
  run1.ok && run2.ok && before.items.length === 1 && before.items[0].typeKey === "one_failed" && before.items[0].slotId === null && before.types.length === 7
  && c1.ok && c1.rows[0].r.ok && (await reason(f1)).reason === "inc" && mine.reason === "inc" && mine.minutes === 8 && await notes(R1) === 1,
  `${run1.msg ?? ""} ${c1.msg ?? ""} ${JSON.stringify(before.items)} ${JSON.stringify(mine)}`);

// 2. a booked appointment: same day, half and staff; minutes and the referral follow
await as(R1.id, "select referral_book_consultation($1, $2, 'AM')", [f1, D]);
const slot = async f => (await q("select id, consult_type, minutes, starts_at, staff_id, ends_at, state from counseling_slots where referral_id = $1 and state = 'booked'", [f]))[0];
const s0 = await slot(f1);
const c2 = await change(COUNSELOR, "two_plus_failed", { slot: s0.id });
const s1 = await slot(f1);
const history = await q("select action, note from counseling_booking_history where scholar_id_number = $1 and action = 'type_changed'", [R1.n]);
check("2 consultation staff change a booked appointment: it keeps its day and staff, takes the new minutes, the referral follows, and it is noted in the history",
  c2.ok && c2.rows[0].r.ok && s1.id === s0.id && s1.consult_type === "two_plus_failed" && s1.minutes === 15 && +s1.starts_at === +s0.starts_at && s1.staff_id === s0.staff_id
  && (s1.ends_at - s1.starts_at) / 60000 === 15 && (await reason(f1)).reason === "two_plus_failed" && history.length === 1 && /From INC .* to 2 or more Failed/.test(history[0].note) && await notes(R1) === 2,
  `${c2.msg ?? ""} ${JSON.stringify(s1)} ${JSON.stringify(history)}`);

// 3. more minutes than are left: ask first (30 available; 15 used by R1, 10 by R2; Personal needs 25)
await as(R2.id, "select referral_book_consultation($1, $2, 'AM')", [f2, D]);
const s2 = await slot(f2);
const ask = await change(COUNSELOR, "personal", { slot: s2.id });
const unchanged = await slot(f2);
const forced = await change(COUNSELOR, "personal", { slot: s2.id }, true);
check("3 a longer type that does not fit is not saved until confirmed, and says by how many minutes",
  ask.ok && ask.rows[0].r.needsConfirm === true && ask.rows[0].r.over === 10 && unchanged.minutes === 10 && forced.ok && forced.rows[0].r.ok && (await slot(f2)).minutes === 25,
  `${JSON.stringify(ask.rows?.[0]?.r ?? ask.msg)} ${unchanged.minutes} ${forced.msg ?? ""}`);

// a booking that belongs to a renewal application is found through the application, changed, and noted in its history
const record = (await q("select r.id, r.scholar_id_number n from renewal_records r where not exists (select 1 from counseling_slots x where x.record_id = r.id and x.state = 'booked') limit 1"))[0];
const staffId = (await slot(f1)).staff_id;
await q("insert into counseling_slots (staff_id, starts_at, ends_at, state, record_id, scholar_id_number, booked_at, consult_type, minutes) values ($1, $2, $2::timestamptz + interval '8 minutes', 'booked', $3, $4, now(), 'inc', 8)", [staffId, new Date(`${D}T13:00:00+08:00`).toISOString(), record.id, record.n]);
const byRecord = (await info(EVALUATOR, { record: record.id })).items.find(i => i.startsAt && i.typeKey === "inc");
const c3 = await change(EVALUATOR, "gwa", { slot: byRecord?.slotId }, true);
const noted = await q("select note from renewal_history where record_id = $1 and note like '%changed the consultation type%'", [record.id]);
check("a renewal application shows its booked consultation, the evaluator changes it, and the application's history says so",
  !!byRecord && c3.ok && c3.rows[0].r.ok && noted.length === 1 && /from INC .* to GWA/.test(noted[0].note), `${JSON.stringify(byRecord)} ${c3.msg ?? ""} ${JSON.stringify(noted)}`);

// 4. who may not, and what may not; undo
const refused = [await change(PLAIN, "inc", { slot: s2.id }), await change(R2.id, "inc", { slot: s2.id }), await attempt(PLAIN, "select consultation_type_info(null, $1, null)", [s2.id]), await change(COUNSELOR, "nonsense", { slot: s2.id })];
await q("update counseling_slots set state = 'attended' where id = $1", [s2.id]);
const marked = await change(COUNSELOR, "inc", { slot: s2.id });
const undo = await file("undo_consultation_change_type.sql");
check("4 other staff and scholars are refused, an appointment already marked cannot be changed, and the undo file removes the option",
  refused.every(r => !r.ok) && !marked.ok && /still booked/.test(marked.msg) && undo.ok && (await q("select to_regprocedure('public.consultation_change_type(text,uuid,uuid,boolean)') is null x"))[0].x,
  `${refused.map(r => r.ok).join()} ${marked.msg} ${undo.msg ?? ""}`);

console.log(`${passed} passed${failed ? `, ${failed} FAILED` : ""}`);
await db.close();
process.exit(failed ? 1 : 0);
