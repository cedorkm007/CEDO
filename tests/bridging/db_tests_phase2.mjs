// tests/bridging/db_tests_phase2.mjs — Bridging Phase 2 database: administrators, people, schools, question bank, schedules (5 checks, short on purpose)
// Run:  node tests/bridging/db_tests_phase2.mjs        (throwaway in-memory database; nothing real is touched)
import { openBridgingDb, bridgingRegisterStandIn } from "../../scripts/bridgingdemo/db.mjs";
import fs from "node:fs";
import { randomUUID } from "node:crypto";

let passed = 0, failed = 0;
const check = (name, ok, extra = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const db = await openBridgingDb({ install: false });
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const file = async f => { try { await db.exec(fs.readFileSync(f, "utf8")); return { ok: true }; } catch (e) { await db.exec("rollback").catch(() => {}); return { ok: false, msg: String(e.message) }; } };
async function as(role, uid, sql, p = []) {
  return db.transaction(async tx => {
    await tx.exec(`set local role ${role}`);
    await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', $2, true), set_config('request.jwt.claims', $3, true)", [uid ?? "", role, JSON.stringify(uid ? { sub: uid, role } : { role })]);
    return (await tx.query(sql, p)).rows;
  });
}
const attempt = async (...a) => { try { return { ok: true, rows: await as(...a) }; } catch (e) { return { ok: false, msg: String(e.message) }; } };

// 1. installing, and who may use the administrator functions
const early = await file("bridging_sql/bridging_phase2_setup.sql");
await file("bridging_sql/bridging_phase1_setup.sql");
await file("bridging_sql/bridging_phase1_test_schools.sql");
const run1 = await file("bridging_sql/bridging_phase2_setup.sql"), run2 = await file("bridging_sql/bridging_phase2_setup.sql");

const call = await bridgingRegisterStandIn(db);
const consent = { agreed: true, version: 1, under18: false, guardianName: "", guardianAgreed: false };
const register = async (username, details) => (await call({ username, password: "Practice#2026", details }, "10.0.0.9")).json;
const uidOf = async username => (await q("select id from auth.users where email = $1", [`${username}@bridging.cedo.local`]))[0]?.id;
const hs = (await q("select id from bridging_schools where name = 'TEST National High School'"))[0].id;
await register("test.teacher", { role: "teacher", lastName: "Reyes", firstName: "Ana", middleName: "N/A", schoolId: hs, levels: ["g7"], subjects: ["math"], employeeId: "E1", consent });
const tid = await uidOf("test.teacher");
await register("juan.cruz", { role: "student", lastName: "Cruz", firstName: "Juan", middleName: "N/A", schoolId: hs, level: "g7", teacher: null, consent });
await register("maria.lim", { role: "student", lastName: "Lim", firstName: "Maria", middleName: "N/A", otherSchool: "Unlisted School", level: "c1", teacher: null, consent });
const sid = await uidOf("juan.cruz"), mid = await uidOf("maria.lim");

const staff = randomUUID();
const adminUser = (await q("insert into auth.users (email) values ($1) returning id", [`staff-${staff}@bridging.cedo.local`]))[0].id;
const openByStudent = await attempt("authenticated", sid, "select bridging_admin_session_open($1, $2, 'x', 'X')", [sid, randomUUID()]);
const openByAnon = await attempt("anon", null, "select bridging_admin_session_open($1, $2, 'x', 'X')", [sid, randomUUID()]);
await as("service_role", null, "select bridging_admin_session_open($1, $2, 'test.admin', 'Test Admin')", [adminUser, staff]);
const admin = async (sql, p = []) => (await as("authenticated", adminUser, sql, p))[0];
const r = async (sql, p = []) => (await admin(sql, p)).r;
const outsiders = [
  await attempt("authenticated", sid, "select bridging_admin_overview()"),
  await attempt("authenticated", sid, "select bridging_admin_people('student')"),
  await attempt("authenticated", sid, "select bridging_admin_questions()"),
  await attempt("authenticated", sid, "select bridging_admin_save_school('{\"name\":\"Mine\",\"jhs\":true}')"),
  await attempt("anon", null, "select bridging_admin_overview()"),
  await attempt("authenticated", sid, "select * from bridging_questions"),
  await attempt("authenticated", sid, "select * from bridging_question_versions"),
  await attempt("authenticated", sid, "insert into bridging_admins (user_id, staff_id, username, display_name, verified_until) values ($1, $1, 'x', 'x', now() + interval '1 day')", [sid]),
  await attempt("authenticated", sid, "select _bridging_log('x')"),
  await attempt("authenticated", sid, "select bridging_admin_account('x')"),
  await attempt("authenticated", sid, "insert into storage.objects (bucket_id, name) values ('bridging-question-images', 'a.png')"),
];
await db.exec("update bridging_admins set verified_until = now() - interval '1 minute'");
const expired = await attempt("authenticated", adminUser, "select bridging_admin_overview()");
await as("service_role", null, "select bridging_admin_session_open($1, $2, 'test.admin', 'Test Admin')", [adminUser, staff]);
const picture = await attempt("authenticated", adminUser, "insert into storage.objects (bucket_id, name) values ('bridging-question-images', 'a.png')");
check("1 needs Phase 1 first and installs twice; only a staff member confirmed by the server function gets in, until the sign-in runs out; students and strangers cannot read the question bank, make themselves admin or add pictures",
  !early.ok && /phase1/.test(early.msg) && run1.ok && run2.ok && !openByStudent.ok && !openByAnon.ok && outsiders.every(o => !o.ok) && !expired.ok && /expired/.test(expired.msg) && picture.ok,
  `${early.msg} ${run1.msg ?? ""} ${run2.msg ?? ""} ${outsiders.map(o => o.ok).join()} ${expired.msg} ${picture.msg ?? ""}`);

// 2. people and requests
const students = await r("select bridging_admin_people('student', 'cru') r");
const level = await r("select bridging_admin_people('student', '', null, 'c1') r");
const teachers = await r("select bridging_admin_people('teacher', '', $1, 'g7', 'pending') r", [hs]);
await admin("select bridging_admin_decide_teacher($1, true)", [tid]);
const twice = await attempt("authenticated", adminUser, "select bridging_admin_decide_teacher($1, true)", [tid]);
await admin("select bridging_admin_set_active($1, false)", [sid]);
const off = (await as("authenticated", sid, "select bridging_my_announcements() r"))[0].r.length === 0 && (await attempt("authenticated", sid, "select bridging_request('delete_account', '{}')")).ok === false;
await admin("select bridging_admin_set_active($1, true)", [sid]);
const requests = await r("select bridging_admin_requests() r");
const listed = requests.find(x => x.kind === "school_not_listed");
const noSchool = await attempt("authenticated", adminUser, "select bridging_admin_handle_request($1, true)", [listed.id]);
const wrongSchool = await attempt("authenticated", adminUser, "select bridging_admin_handle_request($1, true, $2)", [listed.id, hs]);
const college = (await q("select id from bridging_schools where name = 'TEST City College'"))[0].id;
await admin("select bridging_admin_handle_request($1, true, $2)", [listed.id, college]);
await as("anon", null, "select bridging_forgot_password('juan.cruz')");
await admin("select bridging_admin_after_reset($1)", [sid]);
const must = (await as("authenticated", sid, "select bridging_me() r"))[0].r;
await as("authenticated", sid, "select bridging_password_changed()");
const changed = (await as("authenticated", sid, "select bridging_me() r"))[0].r.mustChangePassword;
await admin("select bridging_admin_before_delete($1)", [mid]);
await q("delete from auth.users where id = $1", [mid]);
const log = await r("select bridging_admin_log() r");
const mariaInLog = log.rows.some(x => x.action === "deleted account" && /maria|Lim/i.test(JSON.stringify(x)));
const overview = await r("select bridging_admin_overview() r");
check("2 lists search and filter; a teacher is approved once; a deactivated account is blocked; an unlisted school is fixed only with a school that offers the level; a password reset forces a new password; a deleted account leaves no name in the log",
  students.total === 1 && students.rows[0].username === "juan.cruz" && level.total === 1 && teachers.total === 1 && teachers.rows[0].subjects[0] === "Mathematics" && !twice.ok && off
  && !noSchool.ok && !wrongSchool.ok && /level/.test(wrongSchool.msg) && must.mustChangePassword === true && !must.openRequests.includes("password_reset") && changed === false
  && !mariaInLog && ["approved teacher", "deactivated account", "approved request", "reset password", "deleted account"].every(a => log.rows.some(x => x.action === a))
  && overview.students === 1 && overview.teachers === 1 && overview.requests === 0,
  `${students.total} ${level.total} ${teachers.total} ${twice.ok} ${off} ${wrongSchool.msg} ${JSON.stringify(must.openRequests)} ${mariaInLog} ${JSON.stringify(overview)}`);

// 3. schools, privacy, announcements
const newSchool = await r("select bridging_admin_save_school($1) r", [JSON.stringify({ name: "Gusa National High School", jhs: true, shs: true })]);
const dupName = await attempt("authenticated", adminUser, "select bridging_admin_save_school($1)", [JSON.stringify({ name: " gusa national high school ", jhs: true })]);
const noLevels = await attempt("authenticated", adminUser, "select bridging_admin_save_school($1)", [JSON.stringify({ name: "Empty School" })]);
await admin("select bridging_admin_save_school($1)", [JSON.stringify({ id: newSchool, name: "Gusa National High School", jhs: true, active: false })]);
await admin("select bridging_admin_save_settings($1)", [JSON.stringify({ dpoName: "DPO Person", dpoEmail: "dpo@example.com", retention: "Two years", under18Mode: "notice" })]);
const open = (await as("anon", null, "select bridging_options() r"))[0].r;
const shortNotice = await attempt("authenticated", adminUser, "select bridging_admin_publish_notice('x', 'y')");
const version = await r("select bridging_admin_publish_notice($1, $2) r", ["A new notice in English. ".repeat(4), "Bag-ong pahibalo sa Bisaya. ".repeat(4)]);
const needs = (await as("authenticated", sid, "select bridging_me() r"))[0].r.needsConsent;
const post = async p => r("select bridging_admin_post_announcement($1) r", [JSON.stringify(p)]);
await post({ title: "For all", audience: "everyone" });
await post({ title: "For the high school", audience: "school", schoolId: hs });
await post({ title: "For grade 7", audience: "level", level: "g7", urgent: true });
await post({ title: "For grade 8", audience: "level", level: "g8" });
const forTeachers = await post({ title: "For teachers", audience: "teachers" });
const seen = async u => (await as("authenticated", u, "select bridging_my_announcements() r"))[0].r.map(a => a.title);
const s = await seen(sid), t = await seen(tid);
await admin("select bridging_admin_archive_announcement($1)", [forTeachers]);
const t2 = await seen(tid);
check("3 schools are added, renamed once only and hidden when off; privacy settings and a new notice reach people; an announcement is seen only by the people it is for",
  !dupName.ok && !noLevels.ok && !open.schools.some(x => x.name === "Gusa National High School") && open.settings.under18Mode === "notice" && !shortNotice.ok && version === 2 && needs === true
  && s.length === 3 && s[0] === "For grade 7" && !s.includes("For teachers") && t.includes("For teachers") && t.includes("For grade 7") && !t.includes("For grade 8") && !t2.includes("For teachers"),
  `${dupName.ok} ${noLevels.ok} ${version} ${needs} ${s.join("|")} / ${t.join("|")}`);

// 4. question bank, versions, bulk upload
const question = (over = {}) => ({ subject: "math", level: "g7", tier: "easy", topic: "Integers", body: "What is 2 + 2?", choices: [{ key: "A", text: "3" }, { key: "B", text: "4" }], correct: "B", explanation: "Add the two.", ...over });
const save = p => attempt("authenticated", adminUser, "select bridging_admin_save_question($1) r", [JSON.stringify(p)]);
const bad = [await save(question({ level: null })), await save(question({ choices: [{ key: "A", text: "1" }] })), await save(question({ correct: "C" })), await save(question({ explanation: "" })),
  await save(question({ choices: [{ key: "A", text: "4" }, { key: "B", text: "4" }] }))];
const id = (await save(question())).rows[0].r;
const versions = async () => (await q("select count(*)::int c from bridging_question_versions where question_id = $1", [id]))[0].c;
await save(question({ id, tier: "intermediate" }));
const same = await versions();
await save(question({ id, tier: "easy", body: "What is 2 plus 2?" }));
const two = await versions();
const old = (await q("select body from bridging_question_versions where question_id = $1 and version = 1", [id]))[0].body;
const published = await r("select bridging_admin_question_status($1::uuid[], 'published') r", [`{${id}}`]);
const rows = [question({ body: "What is 3 + 3?", set: "Day 1" }), question({ body: "What is 4 + 4?", set: "Day 1" }), question({ body: "what is 2 PLUS 2?" }), question({ body: "No answer", correct: "Z" }), question({ body: "What is 3 + 3?" })];
const imp = async (list, dry) => r("select bridging_admin_import($1, $2) r", [JSON.stringify(list), dry]);
const dry = await imp(rows, true);
const countQ = async () => (await q("select count(*)::int c from bridging_questions where archived_at is null"))[0].c;
const afterDry = await countQ();
const done = await imp(rows, false);
const afterSave = await countQ();
const sets = await r("select bridging_admin_sets('quest', 'g7') r");
// quest dates: one per quest set, none in the past; without a set name the date names it
const dated = (body, set, date) => question({ body, set, date, level: "g9" });
const plan = [dated("Q1", "Week 1", "2090-01-05"), dated("Q2", "Week 1", "2090-01-06"), dated("Q3", "", "2090-01-07"), dated("Q4", "Week 1", ""), dated("Q5", "Old", "2020-01-01"), dated("Q6", "Bad", "2090-02-30")];
const planDry = await imp(plan, true);
await imp(plan.filter((_, i) => planDry.rows[i].ok), false);
const g9 = await r("select bridging_admin_sets('quest', 'g9') r");
const again = await imp([dated("Q7", "Week 1", "2090-03-01")], true);
const datesOk = planDry.rows.map(x => x.ok).join() === "true,false,true,true,false,false" && g9.map(x => `${x.setLabel}:${x.date}:${x.questionIds.length}`).join() === "2090-01-07:2090-01-07:1,Week 1:2090-01-05:2" && /another date/.test(again.rows[0].error);
const found = await r("select bridging_admin_questions($1) r", [JSON.stringify({ subject: "math", search: "3 + 3" })]);
check("4 an incomplete question is refused; changing the wording keeps the old version, changing only the tier does not add one; a bulk file is checked without saving, then only the ready rows are saved into their quest set, with its date",
  datesOk && bad.every(b => !b.ok) && same === 1 && two === 2 && old === "What is 2 + 2?" && published === 1 && dry.saved === 0 && afterDry === 1 && dry.rows.map(x => x.ok).join() === "true,true,false,false,false"
  && done.saved === 2 && afterSave === 3 && sets.length === 1 && sets[0].setLabel === "Day 1" && sets[0].questionIds.length === 2 && sets[0].drafts === 2 && found.total === 1 && found.topics[0].name === "Integers",
  `${datesOk} ${JSON.stringify(planDry.rows)} ${JSON.stringify(g9.map(x => [x.setLabel, x.date]))} ${bad.map(b => b.ok).join()} ${same} ${two} ${published} ${JSON.stringify(dry)} ${done.saved} ${afterSave} ${JSON.stringify(sets)}`);

// 5. quests and tests with open and close dates; deleting; undo
const saveSet = p => attempt("authenticated", adminUser, "select bridging_admin_save_set($1) r", [JSON.stringify(p)]);
const quest = { id: sets[0].id, kind: "quest", subject: "math", level: "g7", tier: "easy", setLabel: "Day 1", questionIds: sets[0].questionIds };
const drafts = await saveSet({ ...quest, status: "published", date: "2027-01-01" });
await r("select bridging_admin_question_status($1::uuid[], 'published') r", [`{${sets[0].questionIds.join()}}`]);
const noDate = await saveSet({ ...quest, status: "published" });
const backwards = await saveSet({ kind: "test", level: "g7", testType: "monthly_pre", opensAt: "2027-01-02T00:00:00Z", closesAt: "2027-01-01T00:00:00Z" });
const good = await saveSet({ ...quest, status: "published", date: "2027-01-01", opensAt: "2020-01-01T00:00:00Z" });
const day = (await r("select bridging_admin_sets('quest', 'g7') r"))[0];
// that one day, midnight to midnight in the Philippines, whatever else was sent
const oneDay = day.date === "2027-01-01" && new Date(day.opensAt).toISOString() === "2026-12-31T16:00:00.000Z" && new Date(day.closesAt).toISOString() === "2027-01-01T16:00:00.000Z";
const twin = await saveSet({ kind: "quest", subject: "math", level: "g7", tier: "easy", setLabel: " day 1", questionIds: [] });
const wrongTier = await saveSet({ kind: "quest", subject: "math", level: "g7", tier: "difficult", setLabel: "Day 1", questionIds: [id] });
const endless = await saveSet({ kind: "test", level: "g7", testType: "weekly_pre", title: "Week 1 pre-test", questionIds: [id], status: "published" });
const test = await saveSet({ kind: "test", level: "g7", testType: "weekly_pre", title: "Week 1 pre-test", questionIds: [id], status: "published", closesAt: "2090-01-01T00:00:00Z" });
const delPublished = await attempt("authenticated", adminUser, "select bridging_admin_delete_set($1)", [test.rows?.[0].r]);
await admin("select bridging_admin_delete_question($1)", [id]);
const afterDelete = await r("select bridging_admin_sets('test') r");
const versionsKept = await versions();
// several sets at once: drafts get published with their questions; sets without a date or already over are left out
const bulk = await r("select bridging_admin_sets('quest', 'g9') r");
const undated = (await saveSet({ kind: "quest", subject: "math", level: "g9", tier: "easy", setLabel: "No date", questionIds: [] })).rows[0].r;
const pub = await r("select bridging_admin_publish_sets($1::uuid[]) r", [`{${[...bulk.map(x => x.id), undated].join()}}`]);
const bulkNow = await r("select bridging_admin_sets('quest', 'g9') r");
const bulkByStudent = await attempt("authenticated", sid, "select bridging_admin_publish_sets($1::uuid[])", [`{${undated}}`]);
const bulkOk = pub.sets === 2 && pub.questions === 3 && pub.skipped.length === 1 && /no date/.test(pub.skipped[0].reason) && bulkNow.filter(x => x.status === "published" && x.drafts === 0).length === 2 && !bulkByStudent.ok;
const undo = await file("bridging_sql/undo_bridging_phase2_setup.sql");
const gone = (await q("select to_regclass('public.bridging_questions') is null a, to_regprocedure('public.bridging_admin_overview()') is null b, (select count(*)::int from bridging_profiles) c"))[0];
const meAfter = (await as("authenticated", sid, "select bridging_me() r"))[0].r;
const redo = await file("bridging_sql/bridging_phase2_setup.sql");
check("5 a quest publishes only with published questions and a date, and is open that day only; a test cannot close before it opens; several sets publish at once with their questions; deleting a question keeps its wording for old answers; undo removes Phase 2 and keeps the accounts",
  !endless.ok && /closing time/.test(endless.msg) && bulkOk && !drafts.ok && !noDate.ok && /date/.test(noDate.msg) && !backwards.ok && good.ok && oneDay && !twin.ok && !wrongTier.ok && test.ok && !delPublished.ok && afterDelete[0].questionIds.length === 0 && versionsKept === 2
  && undo.ok && gone.a && gone.b && gone.c === 2 && meAfter && meAfter.mustChangePassword === undefined && redo.ok,
  `${bulkOk} ${JSON.stringify(pub)} ${drafts.msg} ${good.msg ?? ""} ${twin.ok} ${wrongTier.ok} ${test.msg ?? ""} ${versionsKept} ${undo.msg ?? ""} ${JSON.stringify(gone)} ${redo.msg ?? ""}`);

console.log(`${passed} passed${failed ? `, ${failed} FAILED` : ""}`);
await db.close();
process.exit(failed ? 1 : 0);
