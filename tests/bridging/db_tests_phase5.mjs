// tests/bridging/db_tests_phase5.mjs — Bridging Phase 5 database: monitoring, exports, teachers resetting passwords (5 checks, short on purpose)
// Run:  node tests/bridging/db_tests_phase5.mjs        (throwaway in-memory database; nothing real is touched)
import { openBridgingDb, bridgingRegisterStandIn } from "../../scripts/bridgingdemo/db.mjs";
import fs from "node:fs";
import { randomUUID } from "node:crypto";

let passed = 0, failed = 0;
const check = (name, ok, extra = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const db = await openBridgingDb();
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

// people: two approved teachers; four Grade 7 students at one school (three confirmed by the first teacher), one college student at another
const call = await bridgingRegisterStandIn(db);
const consent = { agreed: true, version: 1, under18: false, guardianName: "", guardianAgreed: false };
const school = async name => (await q("select id from bridging_schools where name = $1", [name]))[0].id;
const hs = await school("TEST National High School"), college = await school("TEST City College");
const register = async (username, extra) => (await call({ username, password: "Practice#2026", details: { lastName: username.split(".")[1], firstName: username.split(".")[0], middleName: "N/A", schoolId: hs, consent, ...extra } }, "10.0.0.5")).json;
const uid = async u => (await q("select id from auth.users where email = $1", [`${u}@bridging.cedo.local`]))[0].id;
for (const t of ["tina.teacher", "omar.other"]) await register(t, { role: "teacher", levels: ["g7"], subjects: ["math"], employeeId: "E1", teacher: null });
await q("update bridging_profiles set status = 'active' where username in ('tina.teacher', 'omar.other')");
const T = await uid("tina.teacher"), O = await uid("omar.other");
const students = ["ana.abad", "ben.bago", "cora.cruz", "dan.diaz"];
for (const s of students) await register(s, { role: "student", level: "g7", teacher: { id: T } });
await register("eve.enot", { role: "student", level: "c1", schoolId: college, teacher: null });
const [a1, a2, a3, a4] = await Promise.all(students.map(uid)), c1 = await uid("eve.enot");
const R = async (u, sql, p = []) => (await as("authenticated", u, sql, p))[0].r;
for (const s of [a1, a2, a3]) await R(T, "select bridging_teacher_decide($1, true) r", [s]);
await q("update bridging_profiles set created_at = now() - interval '10 days' where user_id = $1", [a4]);
const staff = randomUUID();
const admin = (await q("insert into auth.users (email) values ($1) returning id", [`staff-${staff}@bridging.cedo.local`]))[0].id;
await as("service_role", null, "select bridging_admin_session_open($1, $2, 'test.admin', 'Test Admin')", [admin, staff]);
const A = async (sql, p = []) => (await as("authenticated", admin, sql, p))[0].r;

// content: today's easy quest (3 questions) and an intermediate and a difficult quest (1 each); a weekly pre- and post-test
const question = async (body, tier) => {
  const id = await A("select bridging_admin_save_question($1) r", [JSON.stringify({ subject: "math", level: "g7", tier, topic: "Integers", body, choices: [{ key: "A", text: "right" }, { key: "B", text: "wrong" }], correct: "A", explanation: "x" })]);
  await A("select bridging_admin_question_status($1::uuid[], 'published') r", [`{${id}}`]);
  return id;
};
const qa = await question("QA", "easy"), qb = await question("QB", "easy"), qc = await question("QC", "easy"), qm = await question("QM", "intermediate"), qd = await question("QD", "difficult");
const day = (await q("select to_char((now() at time zone 'Asia/Manila')::date, 'YYYY-MM-DD') d"))[0].d;
const set = p => A("select bridging_admin_save_set($1) r", [JSON.stringify({ status: "published", ...p })]);
const quest = (tier, ids) => set({ kind: "quest", subject: "math", level: "g7", tier, setLabel: "Today", date: day, questionIds: ids });
const sEasy = await quest("easy", [qa, qb, qc]), sMid = await quest("intermediate", [qm]), sHard = await quest("difficult", [qd]);
const pre = await set({ kind: "test", level: "g7", testType: "weekly_pre", title: "Pre", closesAt: "2090-01-01T00:00:00Z", questionIds: [qa, qb, qc] });
const post = await set({ kind: "test", level: "g7", testType: "weekly_post", title: "Post", closesAt: "2090-01-01T00:00:00Z", questionIds: [qa, qb, qc] });
const play = async (s, setId, keys, submit = false) => {
  const id = await R(s, "select bridging_start($1) r", [setId]);
  for (let i = 0; i < keys.length; i++) await as("authenticated", s, "select bridging_answer($1, $2, $3)", [id, i + 1, keys[i]]);
  if (submit) await as("authenticated", s, "select bridging_submit($1)", [id]);
};
await play(a1, sEasy, ["A", "A", "A"]); await play(a1, sMid, ["A"]); await play(a1, sHard, ["A"]);
await play(a2, sEasy, ["B", "A", "A"]); await play(a2, sMid, ["A"]); await play(a2, sHard, ["A"]);
await play(a3, sEasy, ["B", "B", "A"]); await play(a3, sMid, ["B"]); await play(a3, sHard, ["B"]);
await play(a1, pre, ["B", "B", "A"], true); await play(a1, post, ["A", "A", "A"], true);
const dash = (f = {}) => R(admin, "select bridging_admin_dashboard($1) r", [JSON.stringify(f)]);

// 1. the figures and the filters
const all = await dash(), hsOnly = await dash({ school: hs }), byTeacher = await dash({ teacher: T }), college1 = await dash({ level: "c1" }), maths = await dash({ subject: "math" });
const refused = [await attempt("authenticated", a1, "select bridging_admin_dashboard('{}')"), await attempt("authenticated", T, "select bridging_admin_dashboard('{}')"), await attempt("anon", null, "select bridging_admin_dashboard('{}')"),
  await attempt("authenticated", admin, "select bridging_admin_dashboard($1)", [JSON.stringify({ from: "2027-02-01", to: "2027-01-01" })]), await attempt("authenticated", admin, "select bridging_admin_dashboard($1)", [JSON.stringify({ from: "2020-01-01", to: "2027-01-01" })])];
check("1 the dashboard counts active students, quests and tests done, averages, post-test against pre-test and daily activity, and follows the school, level, teacher and subject filters; only administrators, and sensible dates, are accepted",
  all.registered === 5 && all.active === 3 && all.questsDone === 9 && all.questAverage === 67 && all.testsDone === 2 && all.testAverage === 67 && all.days.length === 30 && all.days[29].answers === 21
  && all.subjects.length === 1 && all.subjects[0].quests === 9 && all.prePost.length === 1 && all.prePost[0].kind === "weekly" && all.prePost[0].pairs === 1 && all.prePost[0].pre === 33 && all.prePost[0].post === 100 && all.prePost[0].change === 67
  && hsOnly.registered === 4 && byTeacher.registered === 3 && college1.registered === 1 && college1.active === 0 && college1.questsDone === 0
  && maths.testsHidden === true && maths.testsDone === 0 && maths.prePost.length === 0 && maths.questsDone === 9 && refused.every(r => !r.ok),
  `${JSON.stringify({...all, days: all.days.length + " days, last " + JSON.stringify(all.days[29]), missed: undefined, help: undefined})} hs=${hsOnly.registered} t=${byTeacher.registered} c=${college1.registered}/${college1.active}/${college1.questsDone} maths=${maths.testsHidden},${maths.testsDone},${maths.prePost.length},${maths.questsDone}`);

// 2. most-missed questions and students who need help
const m = all.missed, h = all.help;
const topic = (await q("select id from bridging_topics where name = 'Integers' limit 1"))[0].id;
const byTopic = await dash({ topic }), otherTopic = await dash({ topic: randomUUID() });
check("2 most-missed questions use each student's first answer and need 3 students; students who need help are those with low scores or no activity for a week, with the reason",
  m.length === 4 && m[0].question === "QA" && m[0].answered === 3 && m[0].wrong === 2 && m[0].wrongPercent === 67 && m[0].answer === "right" && m[0].topic === "Integers" && m.every(x => x.question !== "QC")
  && byTopic.missed.length === 4 && otherTopic.missed.length === 0
  && all.helpCount === 2 && h.map(x => x.name).join("|") === "cruz, cora|diaz, dan" && h[0].reasons.join() === "low scores" && h[0].average === 11 && h[0].teacher === "teacher, tina" && h[1].reasons.join() === "no activity for 7 days" && h[1].lastActive === null,
  `${JSON.stringify(m.map(x => [x.question, x.answered, x.wrong]))} ${JSON.stringify(h)}`);

// 3. one student, and the exports (each written to the action log, once)
const one = await R(admin, "select bridging_admin_student($1) r", [a1]);
const notStudent = await attempt("authenticated", admin, "select bridging_admin_student($1)", [T]);
const logBefore = (await q("select count(*)::int c from bridging_audit_log where action like 'exported%'"))[0].c;
const exp = await R(admin, "select bridging_admin_export_students('{}', 1000, 0) r");
const page2 = await R(admin, "select bridging_admin_export_students('{}', 2, 2) r");
const qx = await R(admin, "select bridging_admin_export_questions('{}', 2000, 0) r");
await as("authenticated", admin, "select bridging_admin_note_export('students (people list)', 5)");
const logs = await q("select action, target from bridging_audit_log where action like 'exported%' order by id");
const row = exp.rows.find(r => r.username === "ana.abad");
const outsiders = [await attempt("authenticated", a1, "select bridging_admin_export_students('{}')"), await attempt("authenticated", T, "select bridging_admin_export_questions('{}')"), await attempt("authenticated", a1, "select bridging_admin_student($1)", [a1])];
check("3 one student's page shows activity per day and every quest and test; the exports carry the same figures, are refused to others, and are noted in the action log once each",
  one.name === "abad, ana" && one.days.length === 90 && one.days[89].answers === 11 && one.quests.length === 3 && one.tests.length === 2 && one.teacher === "teacher, tina (confirmed)" && !notStudent.ok
  && exp.total === 5 && exp.rows.length === 5 && row.quests === 3 && row.questAverage === 100 && row.tests === 2 && row.testAverage === 67 && row.school === "TEST National High School" && row.teacher === "teacher, tina"
  && page2.rows.length === 2 && qx.total === 5 && qx.rows[0].question === "QA" && qx.rows[0].wrongPercent === 67
  && logs.length - logBefore === 3 && logs.map(x => x.action).join("|") === "exported students|exported question analysis|exported students (people list)" && outsiders.every(r => !r.ok),
  `${one.days?.[89]?.answers} ${exp.total} ${JSON.stringify(row)} ${logs.length} ${JSON.stringify(logs)}`);

// 4. a teacher resets a confirmed student's password
await as("anon", null, "select bridging_forgot_password('ana.abad')");
const may = [await R(T, "select bridging_teacher_can_reset($1) r", [a1]), (await attempt("authenticated", T, "select bridging_teacher_can_reset($1) r", [a4])).rows?.[0].r, (await attempt("authenticated", O, "select bridging_teacher_can_reset($1) r", [a1])).rows?.[0].r];
const notTheirs = [await attempt("authenticated", O, "select bridging_teacher_after_reset($1)", [a1]), await attempt("authenticated", T, "select bridging_teacher_after_reset($1)", [a4]), await attempt("authenticated", a1, "select bridging_teacher_after_reset($1)", [a1]), await attempt("authenticated", a1, "select bridging_teacher_can_reset($1)", [a1])];
await as("authenticated", T, "select bridging_teacher_after_reset($1)", [a1]);
const me = await R(a1, "select bridging_me() r");
const entry = (await q("select admin_name, action, target from bridging_audit_log where action like 'reset a student%'"))[0];
check("4 a teacher can give a temporary password only to a student they confirmed: the student must choose a new one, the open request is closed, and the action log names the teacher; others are refused",
  may.join() === "true,false,false" && notTheirs.every(r => !r.ok) && me.mustChangePassword === true && !me.openRequests.includes("password_reset")
  && entry.admin_name === "Teacher tina teacher" && entry.target === "student ana.abad",
  `${may.join()} ${notTheirs.map(r => r.ok).join()} ${JSON.stringify(me.openRequests)} ${JSON.stringify(entry)}`);

// 5. undo order and running the file again
const again = await file("bridging_sql/bridging_phase5_setup.sql");
const tooSoon = await file("bridging_sql/undo_bridging_phase4_setup.sql");
const undo5 = await file("bridging_sql/undo_bridging_phase5_setup.sql");
const gone = (await q("select to_regprocedure('public.bridging_admin_dashboard(jsonb)') is null a, (select count(*)::int from bridging_quiz_attempts) n"))[0];
const undo4 = await file("bridging_sql/undo_bridging_phase4_setup.sql");
const redo = [await file("bridging_sql/bridging_phase4_setup.sql"), await file("bridging_sql/bridging_phase5_setup.sql")];
check("5 the file can be run again; Phase 4 cannot be undone before Phase 5; undoing Phase 5 keeps every result",
  again.ok && !tooSoon.ok && /phase5/.test(tooSoon.msg) && undo5.ok && gone.a && gone.n > 0 && undo4.ok && redo.every(r => r.ok),
  `${again.msg ?? ""} ${tooSoon.msg} ${undo5.msg ?? ""} ${undo4.msg ?? ""} ${redo.map(r => r.msg).join()}`);

console.log(`${passed} passed${failed ? `, ${failed} FAILED` : ""}`);
await db.close();
process.exit(failed ? 1 : 0);
