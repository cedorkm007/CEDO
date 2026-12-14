// tests/renewal-direct-renew/db_tests.mjs — Scholar tagging: RENEW NOW without the process (supabase_migration_renewal_direct_renew.sql)
// Run:  node tests/renewal-direct-renew/db_tests.mjs
import { buildDb } from "../../localdemo/build.mjs";
import { seedDb, seedId } from "../../localdemo/seed.mjs";
import fs from "node:fs";

let passed = 0, failed = 0;
const check = (name, ok, extra = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const { db } = await buildDb({ dataDir: "memory://", writeReport: false });
await seedDb(db);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const read = f => fs.readFileSync(f, "utf8");
async function as(uid, fn, role = "authenticated") {
  return db.transaction(async tx => {
    await tx.exec(`set local role ${role}`);
    await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', $2, true), set_config('request.jwt.claims', $3, true)", [uid ?? "", role, JSON.stringify(uid ? { sub: uid, role } : { role })]);
    return fn(tx);
  });
}
const attempt = async (uid, sql, params = [], role) => { try { return { ok: true, rows: await as(uid, async tx => (await tx.query(sql, params)).rows, role) }; } catch (e) { return { ok: false, msg: String(e.message) }; } };
const ITADMIN = seedId("staff:it.admin1"), PLAIN = seedId("staff:demo.plain"), EVAL = seedId("staff:demo.evaluator");
await db.exec(read("supabase_migration_renewal_direct_renew.sql"));
await db.exec(read("supabase_migration_renewal_direct_renew.sql"));      // safe to run twice

// one application in progress, and scholars who have not applied
const open = (await q("select r.id, r.scholar_id_number s, r.school_year y, r.term t, r.stage from renewal_records r where r.stage in ('needs_study_plan_consultation', 'needs_inc_letter_consultation', 'ready_to_endorse', 'needs_consultation_division_head') and r.division_head_decision is null order by r.scholar_id_number limit 1"))[0];
if (!open) throw new Error("the demo needs an application in progress");
const [a, b] = await q(`select s.scholar_id_number s, s.status from scholars s where s.status in ('Regular','Probationary')
  and not exists (select 1 from renewal_records r where r.scholar_id_number = s.scholar_id_number and r.school_year = $1 and r.term = $2)
  and exists (select 1 from renewal_windows w where w.school_year = $1 and w.term = $2 and public._renewal_window_has_scholar(w.id, s.scholar_id_number)) order by (s.status = 'Probationary') desc, 1 limit 2`, [open.y, open.t]);
if (!a || !b) throw new Error("the demo needs two scholars who have not applied");
await q("update scholars set status = 'On leave' where scholar_id_number = $1", [b.s]);
const run = (uid, ids, checkOnly, remarks = "") => attempt(uid, "select public.renewal_direct_renew($1, $2, $3::text[], $4, $5) r", [open.y, open.t, ids, remarks, checkOnly]);
const rec = async id => (await q("select * from renewal_records where scholar_id_number = $1 and school_year = $2 and term = $3", [id, open.y, open.t]))[0];
const statusOf = async id => (await q("select status from scholars where scholar_id_number = $1", [id]))[0].status;

const denied = await run(PLAIN, [a.s], false), evalDenied = await run(EVAL, [a.s], false), anon = await attempt(null, "select public.renewal_direct_renew($1, $2, $3::text[])", [open.y, open.t, [a.s]], "anon");
check("1 accounts without the tag (the evaluator too) and signed-out callers are refused", !denied.ok && !evalDenied.ok && !anon.ok && !(await rec(a.s)));

const ids = [a.s.toLowerCase(), a.s, open.s, b.s, "NOT-A-SCHOLAR-1"];
const pre = await run(ITADMIN, ids, true);
const p = pre.ok ? pre.rows[0].r : {};
check("2 the check says who would be renewed (a repeated ID once, the application's step named), who is skipped and who is not found", pre.ok && p.scholars.length === 2 && !!p.scholars.find(x => x.id === open.s).application && p.scholars.find(x => x.id === a.s).application === null
  && p.skipped.length === 1 && p.skipped[0].id === b.s && /On leave/.test(p.skipped[0].reason) && p.not_found.length === 1, pre.msg ?? JSON.stringify(p));
check("3 the check changes nothing", !(await rec(a.s)) && (await rec(open.s)).stage === open.stage);

const statusBefore = [await statusOf(a.s), await statusOf(open.s)], tempBefore = (await rec(open.s)).temp_probation;
const done = await run(ITADMIN, ids, false, "Approved by the office.");
const d = done.ok ? done.rows[0].r : {};
const ra = await rec(a.s), ro = await rec(open.s);
check("4 both are renewed, with who did it and the remarks kept", done.ok && d.scholars.length === 2 && d.skipped.length === 1 && ra?.stage === "renewed" && ro.stage === "renewed" && ra.confirmed_by === ITADMIN && /without the renewal process/.test(ro.evaluator_comment) && /Approved by the office/.test(ra.evaluator_comment), done.msg ?? JSON.stringify(d));
check("5 the scholarship status stays (a temporary INC probation is lifted) and the result matches it", (await statusOf(a.s)) === statusBefore[0] && ((await statusOf(open.s)) === statusBefore[1] || tempBefore)
  && ra?.result === (statusBefore[0] === "Probationary" ? "renewed_probationary" : "renewed") && ro.temp_probation === false);
check("6 nothing of the finished application is left waiting; history and the scholar's message are written", (await q("select 1 from renewal_inc_items where record_id = $1 and state = 'open'", [ro.id])).length === 0
  && (await q("select 1 from renewal_self_grade_submissions where record_id = $1 and status = 'pending'", [ro.id])).length === 0 && (await q("select 1 from sdp_reconsideration_requests where record_id = $1 and status = 'pending'", [ro.id])).length === 0
  && (await q("select 1 from counseling_slots where record_id = $1 and state = 'booked' and starts_at > now()", [ro.id])).length === 0
  && (await q("select 1 from renewal_history where record_id = $1 and to_stage = 'renewed'", [ra?.id])).length === 1 && (await q("select 1 from scholar_notifications where record_id = $1 and kind = 'renewal_confirmed'", [ra?.id])).length === 1);

const again = await run(ITADMIN, [a.s, open.s], false);
check("7 running it again reports them as already renewed and adds nothing", again.ok && again.rows[0].r.already.length === 2 && again.rows[0].r.scholars.length === 0 && (await q("select 1 from scholar_notifications where record_id = $1 and kind = 'renewal_confirmed'", [ra?.id])).length === 1, again.msg ?? "");

const revert = await attempt(EVAL, "select public.renewal_revert_application($1, $2)", [ra?.id, "Renewed by mistake"]);
check("8 the evaluator can revert a direct renewal made by mistake", revert.ok && !(await rec(a.s)), revert.msg ?? "");

await db.exec(read("undo_renewal_direct_renew.sql"));
check("9 the undo removes the function and keeps the renewals", (await q("select to_regprocedure('public.renewal_direct_renew(text,text,text[],text,boolean)') f"))[0].f === null && (await rec(open.s)).stage === "renewed");

console.log(`\n${passed} passed${failed ? `, ${failed} FAILED` : ""}`);
process.exit(failed ? 1 : 0);
