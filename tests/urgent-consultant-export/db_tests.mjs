// tests/urgent-consultant-export/db_tests.mjs — Bulk Add's Consultant column and the survey export (5 checks, short on purpose)
// Run:  node tests/urgent-consultant-export/db_tests.mjs        (throwaway in-memory database; nothing real is touched)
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

const COUNSELOR = seedId("staff:demo.counselor"), ADMIN = seedId("staff:demo.admin"), PLAIN = seedId("staff:demo.plain"), RESEARCH = seedId("staff:demo.sead");
const [s1, s2, s3] = await q("select id, scholar_id_number n from scholars where status = 'Regular' order by scholar_id_number limit 3");

// ── Consultant column ──
await q("update users set first_name = 'Maria', middle_name = 'Cruz', last_name = 'Santos' where id = $1", [ADMIN]);
const run1 = await file("supabase_migration_consultation_bulk_consultant.sql"), run2 = await file("supabase_migration_consultation_bulk_consultant.sql");
const older = await file("supabase_migration_consultation_bulk_records.sql");
const row = (consultant, finding, id = s1.n) => ({ id, date: "2026-09-15", consultant, status: "", visit_type: "", failed: "", findings: finding, recommendations: "" });
const bulk = async (rows, dry) => (await as(COUNSELOR, "select counseling_bulk_records($1::jsonb, $2) r", [JSON.stringify(rows), dry]))[0].r;
const rows = [row("", "C-1"), row("demo.admin", "C-2"), row("Maria C. Santos", "C-3"), row("santos, maria", "C-4"), row("Nobody Here", "C-5"), row("demo.plain", "C-6")];
const preview = await bulk(rows, true);
const before = Number((await q("select count(*)::int n from scholar_counseling_records where findings like 'C-%'"))[0].n);
check("1 the file runs twice and the older file refuses to run over it; the preview names the consultant (empty = the uploader; username, 'First M. Last' and 'Last, First' all work), refuses an unknown name or a non-consultation account, and saves nothing",
  run1.ok && run2.ok && !older.ok && /STOPPED/.test(older.msg) && preview.map(r => r.ok).join() === "true,true,true,true,false,false"
  && preview[0].consultant === "TEST Counselor" && preview.slice(1, 4).every(r => r.consultant === "Maria Santos") && /No consultation staff is named "Nobody Here"/.test(preview[4].error) && before === 0,
  `${run1.msg ?? ""} ${older.msg} ${JSON.stringify(preview.map(r => [r.ok, r.consultant, r.error]))}`);

await bulk(rows, false);
const saved = await q("select r.findings, r.consulted_by, e.encoded_by from scholar_counseling_records r left join counseling_bulk_encoded e on e.record_id = r.id where r.findings like 'C-%' order by r.findings");
const names = (await as(COUNSELOR, "select * from counseling_bulk_consultants()"));
const outsider = await attempt(PLAIN, "select * from counseling_bulk_consultants()");
check("2 saving records each one under its consultant, notes who uploaded, and only consultation staff see the list of names",
  saved.length === 4 && saved.map(r => r.consulted_by).join() === [COUNSELOR, ADMIN, ADMIN, ADMIN].join() && saved.every(r => r.encoded_by === COUNSELOR)
  && names.some(n => n.username === "demo.counselor") && names.some(n => n.username === "demo.admin") && !names.some(n => n.username === "demo.plain") && !outsider.ok,
  `${JSON.stringify(saved)} ${JSON.stringify(names.map(n => n.username))}`);

const undo = await file("undo_consultation_bulk_consultant.sql");
const old = await bulk([row("demo.admin", "C-7", s2.n)], false);
const after = await q("select consulted_by from scholar_counseling_records where findings = 'C-7'");
const kept = Number((await q("select count(*)::int n from scholar_counseling_records where findings like 'C-%'"))[0].n);
check("3 the undo file puts the old behaviour back (the uploader is the consultant) and keeps every record",
  undo.ok && old[0].ok && !("consultant" in old[0]) && after[0].consulted_by === COUNSELOR && kept === 5, `${undo.msg ?? ""} ${JSON.stringify(old)} ${kept}`);

// ── Survey export ──
const back = await file("undo_survey_export_scholar.sql");   // the demo database already has the newest version
const x1 = await file("supabase_migration_survey_export.sql"), x2 = await file("supabase_migration_survey_export.sql");
await q("update scholars set contact_email = 'one@example.test' where id = $1", [s1.id]);
const activity = (await q("insert into sdp_activities (name, category, activity_type, credits, all_year_levels, date_time) values ('EXP', 'community_service', 'one_time', 1, true, now()) returning id"))[0].id;
const S = (await as(RESEARCH, "select survey_save(null, 'Export me', '', true, 'Do you agree?', $1::jsonb) id", [JSON.stringify([{ type: "sdp", id: activity }])]))[0].id;
const question = async p => (await as(RESEARCH, "select survey_question_save($1, $2::jsonb, false) id", [S, JSON.stringify(p)]))[0].id;
const q1 = await question({ questionType: "multiple_choice", questionText: "2. Sex", choices: [{ choiceText: "Female" }, { choiceText: "Male" }] });
const q2 = await question({ questionType: "likert", questionText: "EFS1", likertScaleMin: 1, likertScaleMax: 7, likertMinLabel: "a", likertMaxLabel: "b" });
const q3 = await question({ questionType: "open_ended", questionText: "Why?", openEndedFormat: "short" });
await as(RESEARCH, "update research_surveys set is_active = true where id = $1", [S]);
const choice = (await q("select id from research_survey_choices where question_id = $1 and choice_text = 'Female'", [q1]))[0].id;
async function respond(s, finish, trigger = "qr") {
  const id = (await q("insert into research_survey_responses (survey_id, scholar_id_number, activity_type, activity_id, activity_name, ask_trigger, consented) values ($1, $2, 'sdp', $3, 'EXP', $4, true) returning id", [S, s.n, activity, trigger]))[0].id;
  await q("insert into research_survey_answers (response_id, question_id, choice_id) values ($1, $2, $3)", [id, q1, choice]);
  await q("insert into research_survey_answers (response_id, question_id, likert_value) values ($1, $2, 6)", [id, q2]);
  await q("insert into research_survey_answers (response_id, question_id, text_value) values ($1, $2, 'because')", [id, q3]);
  if (finish) await q("update research_survey_responses set status = 'completed', submitted_at = now() where id = $1", [id]);
  return id;
}
await respond(s1, true); await respond(s2, true, "manual"); await respond(s3, false);
const exp = async (...a) => (await as(RESEARCH, "select research_survey_export($1, $2, $3, $4, $5) r", [S, a[0] ?? null, a[1] ?? null, a[2] ?? 0, a[3] ?? 500]))[0].r;
const all = await exp();
const manual = await exp(null, "manual"), page2 = await exp(null, null, 1, 1);
const refused = [await attempt(PLAIN, "select research_survey_export($1)", [S]), await attempt(s1.id, "select research_survey_export($1)", [S])];
check("4 research staff get finished responses only, with the questions in order, choice text, scale numbers, written answers and the contact email; the filters and pages work; others are refused",
  x1.ok && x2.ok && all.total === 2 && all.survey.consentText === "Do you agree?" && all.questions.map(x => x.text).join("|") === "2. Sex|EFS1|Why?"
  && all.responses[0].answers[q1] === "Female" && all.responses[0].answers[q2] === 6 && all.responses[0].answers[q3] === "because"
  && all.responses.some(r => r.email === "one@example.test") && manual.total === 1 && page2.responses.length === 1 && page2.total === 2 && refused.every(r => !r.ok),
  `${x1.msg ?? ""} ${JSON.stringify(all).slice(0, 500)} ${manual.total}`);

// who answered: the newer file adds Scholar ID and name, and the older one then refuses to run over it
const n1 = await file("supabase_migration_survey_export_scholar.sql"), n2 = await file("supabase_migration_survey_export_scholar.sql");
const named = await exp();
const stale = await file("supabase_migration_survey_export.sql");
const who = await q("select scholar_id_number n, last_name || ', ' || first_name name from scholars where scholar_id_number = $1", [s1.n]);
const namedOk = back.ok && n1.ok && n2.ok && named.total === 2 && named.responses.some(r => r.scholarId === s1.n && r.scholarName === who[0].name) && !("scholarId" in all.responses[0])
  && !stale.ok && /newer version/.test(stale.msg) && !(await attempt(PLAIN, "select research_survey_export($1)", [S])).ok;

await as(RESEARCH, "select survey_delete_response($1, $2, $3, null)", [S, s1.n, activity]);
const afterDelete = await exp();
const undoName = await file("undo_survey_export_scholar.sql");
const unnamed = await exp();
const undoX = await file("undo_survey_export.sql");
check("5 the newer file adds Scholar ID and name (and can be undone); a deleted response leaves the export, and the undo file removes the function", namedOk && undoName.ok && !("scholarId" in unnamed.responses[0]) && afterDelete.total === 1 && undoX.ok && (await q("select to_regprocedure('public.research_survey_export(uuid,uuid,text,integer,integer)') is null x"))[0].x, `${namedOk} ${n1.msg ?? ""} ${stale.msg} ${JSON.stringify(named.responses)} ${afterDelete.total} ${undoX.msg ?? ""}`);

console.log(`${passed} passed${failed ? `, ${failed} FAILED` : ""}`);
await db.close();
process.exit(failed ? 1 : 0);
