// tests/bridging/db_tests_phase4.mjs — Bridging Phase 4 database: the teacher side and the switches (5 checks, short on purpose)
// Run:  node tests/bridging/db_tests_phase4.mjs        (throwaway in-memory database; nothing real is touched)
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

// two approved teachers, one waiting, six students of one school
const call = await bridgingRegisterStandIn(db);
const consent = { agreed: true, version: 1, under18: false, guardianName: "", guardianAgreed: false };
const hs = (await q("select id from bridging_schools where name = 'TEST National High School'"))[0].id;
const register = async (username, extra) => (await call({ username, password: "Practice#2026", details: { lastName: username.split(".")[1] ?? username, firstName: username.split(".")[0], middleName: "N/A", schoolId: hs, consent, ...extra } }, "10.0.0.4")).json;
const uid = async u => (await q("select id from auth.users where email = $1", [`${u}@bridging.cedo.local`]))[0].id;
const teacherForm = { role: "teacher", levels: ["g7"], subjects: ["math"], employeeId: "E1", teacher: null };
for (const t of ["tina.teacher", "omar.other", "pia.pending"]) await register(t, teacherForm);
await q("update bridging_profiles set status = 'active' where username in ('tina.teacher', 'omar.other')");
const T = await uid("tina.teacher"), O = await uid("omar.other"), P = await uid("pia.pending");
const names = ["ana.abad", "ben.bago", "cora.cruz", "dan.diaz", "eve.enot", "fe.flores"];
for (const n of names) await register(n, { role: "student", level: "g7", teacher: n === "fe.flores" ? { id: O } : { id: T } });
const [ana, ben, cora, dan, eve, fe] = await Promise.all(names.map(uid));
const R = async (u, sql, p = []) => (await as("authenticated", u, sql, p))[0].r;
const home = u => R(u, "select bridging_teacher_home() r");

const staff = randomUUID();
const admin = (await q("insert into auth.users (email) values ($1) returning id", [`staff-${staff}@bridging.cedo.local`]))[0].id;
await as("service_role", null, "select bridging_admin_session_open($1, $2, 'test.admin', 'Test Admin')", [admin, staff]);
const toggle = (key, on) => attempt("authenticated", admin, "select bridging_admin_set_teacher_view($1, $2)", [key, on]);

// 1. linking
const h0 = await home(T);
const notMine = [await attempt("authenticated", O, "select bridging_teacher_decide($1, true)", [ana]), await attempt("authenticated", T, "select bridging_teacher_decide($1, true)", [fe]),
  await attempt("authenticated", T, "select bridging_teacher_student($1)", [ana]), await attempt("authenticated", P, "select bridging_teacher_home()"),
  await attempt("authenticated", ana, "select bridging_teacher_home()"), await attempt("anon", null, "select bridging_teacher_home()")];
for (const s of [ana, ben, cora, eve]) await as("authenticated", T, "select bridging_teacher_decide($1, true)", [s]);
await as("authenticated", T, "select bridging_teacher_decide($1, false)", [dan]);
await as("authenticated", O, "select bridging_teacher_decide($1, true)", [fe]);
const twice = await attempt("authenticated", T, "select bridging_teacher_decide($1, true)", [ana]);
await as("authenticated", T, "select bridging_teacher_remove($1)", [eve]);
const h1 = await home(T), other = await home(O);
const danSees = (await R(dan, "select bridging_me() r")).teacher.status;
check("1 an approved teacher confirms or declines only the students who chose them, can remove one, and sees only their own; waiting teachers, students and strangers see nothing",
  h0.requests.length === 5 && h0.students.length === 0 && notMine.every(x => !x.ok) && !twice.ok && h1.requests.length === 0 && h1.students.map(s => s.name).join("|") === "abad, ana|bago, ben|cruz, cora"
  && other.students.length === 1 && danSees === "declined",
  `${h0.requests.length} ${notMine.map(x => x.ok).join()} ${JSON.stringify(h1.students)} ${danSees}`);

// quests and a test, answered
const A = async (sql, p = []) => (await as("authenticated", admin, sql, p))[0].r;
const question = async body => {
  const id = await A("select bridging_admin_save_question($1) r", [JSON.stringify({ subject: "math", level: "g7", tier: "easy", body, choices: [{ key: "A", text: "right" }, { key: "B", text: "wrong" }], correct: "A", explanation: "x" })]);
  await A("select bridging_admin_question_status($1::uuid[], 'published') r", [`{${id}}`]);
  return id;
};
const q1 = await question("hard one"), q2 = await question("easy one"), q3 = await question("still open");
const day = (await q("select to_char((now() at time zone 'Asia/Manila')::date, 'YYYY-MM-DD') d"))[0].d;
const set = p => A("select bridging_admin_save_set($1) r", [JSON.stringify({ status: "published", ...p })]);
const over = await set({ kind: "quest", subject: "math", level: "g7", tier: "easy", setLabel: "Over", date: day, questionIds: [q1, q2] });
const openTest = await set({ kind: "test", level: "g7", testType: "weekly_pre", title: "Open test", closesAt: "2090-01-01T00:00:00Z", questionIds: [q3] });
const play = async (s, setId, keys) => {
  const id = await R(s, "select bridging_start($1) r", [setId]);
  for (let i = 0; i < keys.length; i++) await as("authenticated", s, "select bridging_answer($1, $2, $3)", [id, i + 1, keys[i]]);
  return id;
};
await play(ana, over, ["B", "A"]); await play(ana, over, ["A", "A"]);   // first try misses question one, the second gets everything
await play(ben, over, ["B", "A"]);
await play(cora, over, ["A", "B"]);
const t = await play(ana, openTest, ["B"]);
await as("authenticated", ana, "select bridging_submit($1)", [t]);
await play(fe, over, ["A", "A"]);

// 2. everything starts off
const off = await home(T), offStudent = await R(T, "select bridging_teacher_student($1) r", [ana]), offClass = await R(T, "select bridging_teacher_class() r");
const refused = [await attempt("authenticated", T, "select bridging_teacher_export()"), await attempt("authenticated", T, "select * from bridging_teacher_view"),
  await attempt("authenticated", T, "update bridging_teacher_view set enabled = true"), await attempt("authenticated", T, "select bridging_admin_set_teacher_view('quest_scores', true)"),
  await attempt("authenticated", T, "select _bridging_summary(p) from bridging_profiles p"), await toggle("everything", true)];
check("2 all eight switches start off: a teacher sees only names and levels, no results, no class figures and no export, and cannot switch anything on",
  Object.keys(off.switches).length === 8 && Object.values(off.switches).every(v => v === false) && Object.keys(off.students[0]).sort().join() === "level,name,studentId"
  && !offStudent.questList && !offStudent.testList && Object.keys(offClass).join() === "switches" && refused.every(x => !x.ok),
  `${JSON.stringify(off.students[0])} ${Object.keys(offClass).join()} ${refused.map(x => x.ok).join()}`);

// 3. results
for (const k of ["quest_scores", "test_scores", "activity", "time_spent"]) await toggle(k, true);
const on = await home(T), oneStudent = await R(T, "select bridging_teacher_student($1) r", [ana]);
const a = on.students.find(s => s.studentId === ana), b = on.students.find(s => s.studentId === ben);
await toggle("quest_scores", false);
const gone = await home(T), goneStudent = await R(T, "select bridging_teacher_student($1) r", [ana]);
await toggle("quest_scores", true);
check("3 switched on, the teacher sees best quest scores, test scores, activity and time; switched off, it is gone at once",
  a.quests.count === 1 && a.quests.average === 100 && b.quests.average === 50 && a.tests.count === 1 && a.tests.average === 0 && a.activity.quests === 1 && a.activity.tests === 1 && a.activity.days === 1 && !!a.activity.lastActive
  && typeof a.minutes === "number" && oneStudent.questList.length === 1 && oneStudent.questList[0].tries === 2 && oneStudent.questList[0].correct === 2 && oneStudent.testList[0].title === "Open test"
  && !("quests" in gone.students[0]) && !goneStudent.questList && !!goneStudent.testList,
  `${JSON.stringify(a)} ${JSON.stringify(oneStudent.questList)} ${Object.keys(gone.students[0])}`);

// 4. class figures
for (const k of ["missed", "ranking", "compare", "export"]) await toggle(k, true);
const stillOpen = await R(T, "select bridging_teacher_class() r");
await db.query("update bridging_sets set closes_at = now() - interval '1 second' where id = $1", [over]);
const cls = await R(T, "select bridging_teacher_class() r");
await toggle("quest_scores", false);
const noScores = await R(T, "select bridging_teacher_class() r");
const exported = await R(T, "select bridging_teacher_export() r");
await toggle("export", false);
const noExport = await attempt("authenticated", T, "select bridging_teacher_export()");
const m = cls.missed;
check("4 most-missed questions come only from quizzes that are over and count first answers; the ranking is by best scores; small groups are not averaged; export carries only what is on",
  stillOpen.missed.length === 0 && m.length === 2 && m[0].question === "hard one" && m[0].wrong === 2 && m[0].answered === 3 && m[0].answer === "right" && !m.some(x => x.question === "still open")
  && cls.ranking[0].name === "abad, ana" && cls.ranking[0].average === 100 && cls.ranking.length === 3
  && cls.compare[0].class === 67 && cls.compare[0].school === null && cls.compare[0].city === null
  && !("average" in noScores.ranking[0]) && noScores.compare[0].class === null
  && exported.length === 3 && !("quests" in exported[0]) && "tests" in exported[0] && !noExport.ok,
  `${stillOpen.missed.length} ${JSON.stringify(m)} ${JSON.stringify(cls.ranking)} ${JSON.stringify(cls.compare)} ${JSON.stringify(noScores.compare)}`);

// 5. a deactivated teacher, a deleted student, undo
await q("update bridging_profiles set status = 'deactivated' where user_id = $1", [T]);
const blocked = await attempt("authenticated", T, "select bridging_teacher_home()");
await q("update bridging_profiles set status = 'active' where user_id = $1", [T]);
await q("delete from auth.users where id = $1", [cora]);
const afterDelete = (await home(T)).students.length;
const again = await file("bridging_sql/bridging_phase4_setup.sql");
const keptSetting = (await home(T)).switches.ranking;
await file("bridging_sql/undo_bridging_phase5_setup.sql");
const undo = await file("bridging_sql/undo_bridging_phase4_setup.sql");
const left = (await q("select to_regclass('public.bridging_teacher_view') is null a, (select count(*)::int from bridging_links where status = 'confirmed') c"))[0];
const redo = await file("bridging_sql/bridging_phase4_setup.sql");
await file("bridging_sql/bridging_phase5_setup.sql");
check("5 a deactivated teacher is shut out; running the file again keeps the switches; undo removes the teacher side but keeps the links",
  !blocked.ok && afterDelete === 2 && again.ok && keptSetting === true && undo.ok && left.a && left.c === 3 && redo.ok,
  `${blocked.ok} ${afterDelete} ${again.msg ?? ""} ${keptSetting} ${undo.msg ?? ""} ${left.c} ${redo.msg ?? ""}`);

console.log(`${passed} passed${failed ? `, ${failed} FAILED` : ""}`);
await db.close();
process.exit(failed ? 1 : 0);
