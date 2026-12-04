// tests/consult-renewed-resubmission/db_tests.mjs — renewed scholars with a document opened for resubmission show in the consultation staff's Renewal Cases (supabase_migration_consult_renewed_resubmission.sql)
// Run:  node tests/consult-renewed-resubmission/db_tests.mjs
import { buildDb } from "../../localdemo/build.mjs";
import { seedDb, seedId } from "../../localdemo/seed.mjs";
import fs from "node:fs";

let passed = 0, failed = 0;
const check = (name, ok, extra = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const { db } = await buildDb({ dataDir: "memory://", writeReport: false });
await seedDb(db);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const read = f => fs.readFileSync(f, "utf8");
const NEW = "supabase_migration_consult_renewed_resubmission.sql", UNDO = "undo_consult_renewed_resubmission.sql", PREV = "supabase_migration_renewal_resubmission_renewed.sql";
async function as(uid, fn, role = "authenticated") {
  return db.transaction(async tx => {
    await tx.exec(`set local role ${role}`);
    await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', $2, true), set_config('request.jwt.claims', $3, true)", [uid ?? "", role, JSON.stringify(uid ? { sub: uid, role } : { role })]);
    return fn(tx);
  });
}
const attempt = async (uid, sql, params = []) => { try { return { ok: true, rows: await as(uid, async tx => (await tx.query(sql, params)).rows) }; } catch (e) { return { ok: false, msg: String(e.message) }; } };
await db.exec(read(PREV)); await db.exec(read(NEW)); await db.exec(read(NEW));      // twice: safe
await db.exec("drop function if exists public.renewal_approve_endorsement(uuid, text, text)");      // the later layer (one failure documents) is built into the demo database; this test is about its own layer
const EVAL = seedId("staff:demo.evaluator"), COUNSELOR = seedId("staff:demo.counselor"), PLAIN = seedId("staff:demo.plain");
const uidOf = s => seedId(`scholar:${Number(s.split("-")[1])}`);
const win = (await q(`select w.* from renewal_windows w order by (select count(*) from renewal_records r where r.window_id = w.id) desc limit 1`))[0];
await q("update renewal_windows set testers = null, school_ids = null, opens_on = current_date - 3, closes_on = current_date + 20, late_allowed = true where id = $1", [win.id]).catch(() => {});
const Y = win.school_year, T = win.term;
const basis = (await q("select * from public._renewal_basis($1, $2)", [Y, T]))[0];
const LETTERS = (await q("select id from schools where name like '%Letter-Grade%'"))[0].id;
await q("insert into academic_periods (school_year, term, status) values ($1, $2, 'open') on conflict (school_year, term) do nothing", [basis.basis_school_year, basis.basis_term]);
await q("delete from school_period_submissions where school_id = $1", [LETTERS]);
const [A] = (await q("select s.scholar_id_number s from scholars s where s.school_id = $1 and s.status not in ('Removed', 'On leave') and not exists (select 1 from renewal_records r where r.scholar_id_number = s.scholar_id_number and r.school_year = $2 and r.term = $3) order by 1 limit 1", [LETTERS, Y, T])).map(r => r.s);
const rec = async () => (await q("select * from renewal_records where scholar_id_number = $1 and school_year = $2 and term = $3", [A, Y, T]))[0];
await attempt(uidOf(A), "select public.renewal_apply($1, 'School', 'Program', '2nd Year', '', false, $2::jsonb, $3::jsonb, true, '[]'::jsonb) id",
  [win.id, JSON.stringify([{ code: "S1", subject: "Subject 1", units: 3, grade: "F" }, { code: "S2", subject: "Subject 2", units: 3, grade: "A" }]), JSON.stringify([{ path: `${A}/${win.id}/grade-entries/0-s.png`, name: "s.png", mime: "image/png", size: 1234 }])]);
const sub = (await q("select id from renewal_self_grade_submissions where record_id = $1 and status = 'pending'", [(await rec()).id]))[0].id;
await q("select public._eg_decide_core($1, true, 'ok', 'Test approver', null)", [sub]);
await q("update renewal_records set consultation_done_at = now() where id = $1", [(await rec()).id]); await q("select public._renewal_recheck($1)", [(await rec()).id]);
const R = (await rec()).id;
await attempt(COUNSELOR, "select public.renewal_endorse_status($1, 'Probationary', 'Failed one subject')", [R]);
await attempt(EVAL, "select public.renewal_approve_endorsement($1, 'ok')", [R]);      // -> awaiting_documents (study plan + clearance)
const addDoc = async (k, name = `${k}.pdf`) => { try { return { ok: true, id: (await q("insert into renewal_documents (record_id, scholar_id_number, kind, storage_path, file_name, mime_type, size_bytes) values ($1, $2, $3, $4, $5, 'application/pdf', 10) returning id", [R, A, k, `${A}/${R}/${k}/${name}`, name]))[0].id }; } catch (e) { return { ok: false, msg: String(e.message) }; } };
const review = (uid, id, ok = true, c = "") => attempt(uid, "select public.renewal_review_document($1, $2, $3)", [id, ok, c]);
const docRows = async k => q("select id, status, file_name, resubmission_allowed_at from renewal_documents where record_id = $1 and kind = $2 order by uploaded_at", [R, k]);
const plan = await addDoc("study_plan", "plan-v1.pdf"), clr = await addDoc("clearance");
await review(COUNSELOR, plan.id); await review(COUNSELOR, clr.id);
const renewed = await rec();
const statusOf = async () => (await q("select status from scholars where scholar_id_number = $1", [A]))[0].status;
const statusBefore = await statusOf();
const snap = x => JSON.stringify([x.stage, x.result, x.confirmed_at, x.endorsed_status]);
check("0 (setup) the scholar is renewed as Probationary with the study plan and the clearance approved", renewed.stage === "renewed" && renewed.result === "renewed_probationary" && (await docRows("study_plan"))[0].status === "accepted" && (await docRows("clearance"))[0].status === "accepted");

const cases = async (group = null, uid = COUNSELOR) => (await attempt(uid, "select * from public.renewal_consult_cases_page($1, $2, $3, '', 50, 0, null)", [Y, T, group]));
const mine = async (group = null) => { const r = await cases(group); return r.ok ? r.rows.filter(x => x.record_id === R) : null; };
const counts = async () => (await attempt(COUNSELOR, "select * from public.renewal_consult_case_counts($1, $2, '')", [Y, T])).rows?.[0];

// 1. a renewed scholar nobody opened a document for: not in the open lists, only under "Renewed scholars"
const c0 = await counts();
check("1 a renewed scholar with nothing opened is NOT in 'All open cases' or 'Documents and consultation', but is under 'Renewed scholars' (group 'renewed', counted there)",
  (await mine(null)).length === 0 && (await mine("work")).length === 0 && (await mine("renewed")).length === 1 && (await mine("renewed"))[0].grp === "renewed" && Number(c0.renewed_count) >= 1, JSON.stringify(c0));

// 2. the consultation staff open the approved study plan from there
const planDoc = (await docRows("study_plan"))[0];
const opened = await attempt(COUNSELOR, "select public.renewal_allow_resubmission($1)", [planDoc.id]);
const w1 = await mine("work"), all1 = await mine(null), c1 = await counts();
check("2 after the staff open the study planDoc for resubmission the case is listed under 'Documents and consultation' and 'All open cases' (and leaves 'Renewed scholars'); the counts follow; the renewal is untouched",
  opened.ok && w1.length === 1 && w1[0].grp === "work" && w1[0].stage === "renewed" && all1.length === 1 && (await mine("renewed")).length === 0
  && Number(c1.work_count) === Number(c0.work_count) + 1 && Number(c1.renewed_count) === Number(c0.renewed_count) - 1 && (await rec()).stage === "renewed" && (await rec()).result === renewed.result, JSON.stringify([opened.msg, c0, c1]));

// 3. the scholar uploads; the new file waits for the staff
const v2 = await addDoc("study_plan", "planDoc-v2.pdf");
const w2 = await mine("work");
check("3 the new file is marked as coming from a renewed scholar's resubmission, the case stays listed and shows 1 document waiting", v2.ok && w2.length === 1 && w2[0].docs_submitted === 1
  && (await q("select reopened_renewed from renewal_documents where id = $1", [v2.id]))[0].reopened_renewed === true, JSON.stringify([v2.msg, w2[0]?.docs_submitted]));

// 4. returned by the staff: still listed; the scholar can upload again (the returned file is replaced); then approved: the case leaves the open lists
const ret = await review(COUNSELOR, v2.id, false, "Please sign the last page");
const wRet = await mine("work");
const v3 = await addDoc("study_plan", "planDoc-v3.pdf");
const rows4 = await docRows("study_plan");
const appr = await review(COUNSELOR, v3.id, true);
const wDone = await mine("work"), rDone = await mine("renewed"), cDone = await counts();
check("4 a returned new file keeps the case listed, the scholar can upload again (the returned file is replaced), and when the staff approve it the case leaves the open lists and goes back under 'Renewed scholars'",
  ret.ok && wRet.length === 1 && v3.ok && rows4.length === 1 && rows4[0].file_name === "planDoc-v3.pdf" && appr.ok && wDone.length === 0 && rDone.length === 1 && Number(cDone.work_count) === Number(c0.work_count), `${ret.msg} ${v3.msg} ${appr.msg} ${JSON.stringify(rows4)}`);

// 5. other staff cannot see the cases; the renewal never changed
const byPlain = await cases(null, PLAIN);
check("5 staff without the consultation tag cannot read the cases; the renewal is still Renewed with the same result", !byPlain.ok && /consultation staff/i.test(byPlain.msg) && snap(await rec()) === snap(renewed), byPlain.msg);

// 6. the term list counts a renewed case with a document waiting
await attempt(COUNSELOR, "select public.renewal_allow_resubmission($1)", [(await docRows("study_plan"))[0].id]);
const terms = (await attempt(COUNSELOR, "select * from public.renewal_consult_case_terms()")).rows ?? [];
const t0 = terms.find(t => t.school_year === Y && t.term === T);
check("6 the term selector counts it as open while a document waits", !!t0 && Number(t0.open_count) >= 1, JSON.stringify(t0));

// 7. the undo
await db.exec(read(UNDO)); await db.exec(read(UNDO));
const cols = (await q("select column_name from information_schema.columns where table_name = 'renewal_documents' and column_name = 'reopened_renewed'")).length;
const afterUndo = (await cases(null)).rows?.filter(x => x.record_id === R) ?? [];
const cnt = (await attempt(COUNSELOR, "select * from public.renewal_consult_case_counts($1, $2, '')", [Y, T])).rows?.[0] ?? {};
check("7 after the undo the column and the group are gone, a renewed case is no longer listed, and the counts have their 3 numbers again", cols === 0 && afterUndo.length === 0 && !("renewed_count" in cnt) && "ready_count" in cnt, JSON.stringify([cols, afterUndo.length, cnt]));
await db.exec(read(NEW));
check("8 and the file can be run again after an undo", (await q("select to_regprocedure('public._renewal_has_reopened(uuid)') p"))[0].p !== null);
// 9. a function stored with Windows line endings and extra spaces (as when an earlier file was pasted from a Windows editor) is still recognised
await db.exec(read(UNDO));
for (const sig of ["public.renewal_consult_cases_page(text,text,text,text,integer,integer,uuid)", "public.renewal_consult_case_terms()"]) {
  const def = (await q("select pg_get_functiondef($1::regprocedure) d", [sig]))[0].d;
  await db.exec(def.split("\n").join("\r\n").split(" where r.stage").join("  where  r.stage"));
}
let mangledOk = true, mangledMsg = "";
try { await db.exec(read(NEW)); } catch (e) { mangledOk = false; mangledMsg = String(e.message); }
check("9 a stored function with Windows line endings and extra spaces is still changed by the file (and the file would name the change that did not match)", mangledOk && (await mine("renewed")).length === 1, mangledMsg);
console.log(`\n${passed} passed${failed ? `, ${failed} FAILED` : ""}`);
process.exit(failed ? 1 : 0);

