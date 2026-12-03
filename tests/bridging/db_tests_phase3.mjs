// tests/bridging/db_tests_phase3.mjs — Bridging Phase 3 database: students take quests and tests (5 checks, short on purpose)
// Run:  node tests/bridging/db_tests_phase3.mjs        (throwaway in-memory database; nothing real is touched)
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

// people
const call = await bridgingRegisterStandIn(db);
const consent = { agreed: true, version: 1, under18: false, guardianName: "", guardianAgreed: false };
const hs = (await q("select id from bridging_schools where name = 'TEST National High School'"))[0].id;
const register = async (username, extra) => (await call({ username, password: "Practice#2026", details: { lastName: "Cruz", firstName: username, middleName: "N/A", schoolId: hs, teacher: null, consent, ...extra } }, "10.0.0.3")).json;
await register("juan.cruz", { role: "student", level: "g7" });
await register("ana.lim", { role: "student", level: "g7" });
await register("mr.santos", { role: "teacher", levels: ["g7"], subjects: ["math"], employeeId: "E9" });
const uid = async u => (await q("select id from auth.users where email = $1", [`${u}@bridging.cedo.local`]))[0].id;
const juan = await uid("juan.cruz"), ana = await uid("ana.lim"), teacher = await uid("mr.santos");
const staff = randomUUID();
const admin = (await q("insert into auth.users (email) values ($1) returning id", [`staff-${staff}@bridging.cedo.local`]))[0].id;
await as("service_role", null, "select bridging_admin_session_open($1, $2, 'test.admin', 'Test Admin')", [admin, staff]);
const A = async (sql, p = []) => (await as("authenticated", admin, sql, p))[0].r;

// content
const day = async offset => (await q("select to_char((now() at time zone 'Asia/Manila')::date + $1::int, 'YYYY-MM-DD') d", [offset]))[0].d;
const question = async (body, over = {}) => {
  const id = await A("select bridging_admin_save_question($1) r", [JSON.stringify({ subject: "math", level: "g7", tier: "easy", body, choices: [{ key: "A", text: "right" }, { key: "B", text: "wrong" }], correct: "A", explanation: `because ${body}`, ...over })]);
  await A("select bridging_admin_question_status($1::uuid[], 'published') r", [`{${id}}`]);
  return id;
};
const set = async p => A("select bridging_admin_save_set($1) r", [JSON.stringify({ status: "published", ...p })]);
const q1 = await question("one"), q2 = await question("two"), q3 = await question("three"), g8 = await question("eight", { level: "g8" });
const quest = { kind: "quest", subject: "math", level: "g7", tier: "easy" };
const today = await set({ ...quest, setLabel: "Today", date: await day(0), questionIds: [q1, q2] });
const yesterday = await set({ ...quest, setLabel: "Yesterday", date: await day(-1), questionIds: [q3] });
const tomorrow = await set({ ...quest, setLabel: "Tomorrow", date: await day(1), questionIds: [q3] });
const draft = await set({ ...quest, setLabel: "Draft", date: await day(0), questionIds: [q3], status: "draft" });
const otherLevel = await set({ ...quest, level: "g8", setLabel: "Today", date: await day(0), questionIds: [g8] });
const iso = hours => new Date(Date.now() + hours * 3600000).toISOString();
const test = await set({ kind: "test", level: "g7", testType: "weekly_pre", title: "Week 1", opensAt: iso(-1), closesAt: iso(48), questionIds: [q1, q2, q3] });
const later = await set({ kind: "test", level: "g7", testType: "weekly_post", opensAt: iso(24), closesAt: iso(48), questionIds: [q1] });

const S = async (u, sql, p = []) => (await as("authenticated", u, sql, p))[0].r;
const home = u => S(u, "select bridging_home() r");
const view = (u, id) => S(u, "select bridging_attempt($1) r", [id]);
const start = (u, setId) => attempt("authenticated", u, "select bridging_start($1) r", [setId]);
const answer = (u, id, pos, key) => attempt("authenticated", u, "select bridging_answer($1, $2, $3) r", [id, pos, key]);

// 1. what a student may see
const h = await home(juan);
const refusedStarts = [await start(juan, yesterday), await start(juan, tomorrow), await start(juan, draft), await start(juan, otherLevel), await start(juan, later), await start(teacher, today)];
const a1 = (await start(juan, today)).rows[0].r;
const fresh = await view(juan, a1);
const spying = [await attempt("authenticated", ana, "select bridging_attempt($1)", [a1]), await answer(ana, a1, 1, "A"), await attempt("authenticated", juan, "select * from bridging_quiz_attempts"),
  await attempt("authenticated", juan, "update bridging_quiz_items set is_correct = true"), await attempt("authenticated", juan, "select _bridging_grade($1, now())", [a1]),
  await attempt("anon", null, "select bridging_home()"), await attempt("authenticated", teacher, "select bridging_home()"), await attempt("authenticated", juan, "select correct from bridging_question_versions")];
check("1 a student sees only today's published quests for their level; yesterday, tomorrow, drafts and other levels cannot be started; no answer or explanation is sent before answering, and nobody else's tries can be read or changed",
  h.quests.length === 1 && h.quests[0].setId === today && h.quests[0].questions === 2 && h.tests.length === 1 && h.tests[0].setId === test && refusedStarts.every(r => !r.ok)
  && fresh.items.length === 2 && !/because|"answer"|isCorrect/.test(JSON.stringify(fresh)) && spying.every(r => !r.ok),
  `${h.quests.length} ${h.tests.length} ${refusedStarts.map(r => r.ok).join()} ${spying.map(r => r.ok).join()} ${JSON.stringify(fresh).slice(0, 200)}`);

// 2. answering a quest, retaking it, best score
const bad = await answer(juan, a1, 1, "Z");
const f1 = (await answer(juan, a1, 1, "B")).rows[0].r;
const again = (await answer(juan, a1, 1, "A")).rows[0].r;
const half = await view(juan, a1);
const resume = (await start(juan, today)).rows[0].r;
const f2 = (await answer(juan, a1, 2, "A")).rows[0].r;
const a2 = (await start(juan, today)).rows[0].r;
await answer(juan, a2, 1, "A"); await answer(juan, a2, 2, "A");
const a3 = (await start(juan, today)).rows[0].r;
await answer(juan, a3, 1, "B"); await answer(juan, a3, 2, "B");
// the question is edited afterwards: what was answered stays as it was
await A("select bridging_admin_save_question($1) r", [JSON.stringify({ id: q1, subject: "math", level: "g7", tier: "easy", body: "one, rewritten", choices: [{ key: "A", text: "wrong now" }, { key: "B", text: "right now" }], correct: "B", explanation: "new" })]);
const old = await view(juan, a2);
const after = await home(juan);
const mine = after.quests[0];
check("2 each answer gets its result and explanation at once and cannot be changed; an unfinished try is continued; the quest can be retaken and the best score is kept; editing a question later does not change earlier results",
  !bad.ok && f1.isCorrect === false && f1.answer === "A" && f1.explanation === "because one" && again.chosen === "B" && again.isCorrect === false
  && half.items[0].explanation === "because one" && half.items[1].answer === undefined && resume === a1 && f2.finished === true && f2.correct === 1 && a2 !== a1 && a3 !== a2
  && old.items[0].body === "one" && old.items[0].isCorrect === true && mine.tries === 3 && mine.best.correct === 2 && mine.best.total === 2 && mine.resume === null
  && after.subjects[0].average === 100 && after.month.find(d => d.date === after.today).done === 1 && after.recent.length === 3,
  `${f1.isCorrect} ${JSON.stringify(again)} ${JSON.stringify(f2)} ${JSON.stringify(mine)} ${JSON.stringify(after.subjects)} ${JSON.stringify(after.month)}`);

// 3. the day ends
const b1 = (await start(ana, today)).rows[0].r;
await answer(ana, b1, 1, "B");
await db.query("update bridging_sets set opens_at = now() - interval '2 days', closes_at = now() - interval '1 minute' where id = $1", [today]);
const tooLate = await answer(ana, b1, 2, "A");
const noStart = await start(ana, today);
const closed = await view(ana, b1);
const gone = await home(ana);
check("3 once its date has passed the quest cannot be started or answered; a try left half-way keeps what was answered and can still be looked at",
  !tooLate.ok && /closed/.test(tooLate.msg) && !noStart.ok && closed.finished === true && closed.open === false && closed.items[1].chosen === null && closed.items[1].answer === "A" && gone.quests.length === 0 && gone.recent.length === 1,
  `${tooLate.msg} ${noStart.ok} ${JSON.stringify(closed).slice(0, 300)}`);

// 4. tests: one attempt, answers can change until submitted, review afterwards (question one was rewritten above: B is now right)
const t1 = (await start(juan, test)).rows[0].r;
const saved = (await answer(juan, t1, 1, "A")).rows[0].r;
await answer(juan, t1, 1, "B"); await answer(juan, t1, 2, "A");
const during = await view(juan, t1);
const listedOpen = await S(juan, "select bridging_tests() r");
await as("authenticated", juan, "select bridging_submit($1)", [t1]);
// submitted while the test is still open: the score, but no answers
const early = await view(juan, t1);
const earlyOk = early.finished && early.correct === 2 && early.revealed === false && !!early.answersAt && !/because|isCorrect|"answer"|"explanation"/.test(JSON.stringify(early)) && early.items[0].chosen === "B";
const second = await start(juan, test);
const change = await answer(juan, t1, 3, "A");
// ana leaves hers unsubmitted until it closes
const t2 = (await start(ana, test)).rows[0].r;
await answer(ana, t2, 2, "A");
await db.query("update bridging_sets set closes_at = now() - interval '1 second' where id = $1", [test]);
const late = await attempt("authenticated", ana, "select bridging_submit($1)", [t2]);
const done = await view(juan, t1);                 // closed now: juan sees the answers too
const lateView = await view(ana, t2);
const listedAfter = await S(juan, "select bridging_tests() r");
check("4 a test is taken once; submitting shows the score; answers and explanations appear only after the test closes; one left unsubmitted at closing time counts what was saved",
  earlyOk && done.revealed === true && lateView.revealed === true && JSON.stringify(saved) === '{"chosen":"A"}' && during.correct === null && !/because|isCorrect/.test(JSON.stringify(during)) && during.items[0].chosen === "B"
  && listedOpen.map(x => x.state).join() === "open,upcoming" && listedOpen[0].attempt.finished === false && listedOpen[0].attempt.correct === null
  && done.finished === true && done.correct === 2 && done.items[2].answer === "A" && done.items[2].chosen === null && !second.ok && /already taken/.test(second.msg) && !change.ok
  && lateView.finished === true && lateView.correct === 1 && listedAfter.find(x => x.setId === test).attempt.correct === 2,
  `${earlyOk} ${JSON.stringify(early).slice(0, 300)} ${JSON.stringify(saved)} ${JSON.stringify(listedOpen)} ${done.correct} ${second.msg} ${late.msg} ${lateView.correct}`);

// the practice content file: today's quests and a test, can be run again and removed without touching anything else
const counts = async () => (await q("select (select count(*)::int from bridging_sets) s, (select count(*)::int from bridging_questions) q"))[0];
const was = await counts();
const add1 = await file("bridging_sql/bridging_phase3_test_content.sql"), add2 = await file("bridging_sql/bridging_phase3_test_content.sql");
const withTest = await home(juan);
const p1 = (await start(juan, withTest.quests[0].setId)).rows[0].r;
await answer(juan, p1, 1, "B");
const removed = await file("bridging_sql/bridging_phase3_remove_test_content.sql");
const now = await counts();
const contentOk = add1.ok && add2.ok && withTest.quests.length === 4 && withTest.tests.length === 1 && removed.ok && now.s === was.s && now.q === was.q;

// 5. deleting an account takes its results; undo order
const before = (await q("select count(*)::int c from bridging_quiz_attempts where student_id = $1", [ana]))[0].c;
await q("delete from auth.users where id = $1", [ana]);
const left = (await q("select (select count(*)::int from bridging_quiz_attempts where student_id = $1) a, (select count(*)::int from bridging_quiz_items) i", [ana]))[0];
const reinstall = await file("bridging_sql/bridging_phase3_setup.sql");
const tooSoon = await file("bridging_sql/undo_bridging_phase3_setup.sql");
await file("bridging_sql/undo_bridging_phase5_setup.sql");
await file("bridging_sql/undo_bridging_phase4_setup.sql");
const wrongOrder = await file("bridging_sql/undo_bridging_phase2_setup.sql");
const undo3 = await file("bridging_sql/undo_bridging_phase3_setup.sql");
const undo2 = await file("bridging_sql/undo_bridging_phase2_setup.sql");
const redo = [await file("bridging_sql/bridging_phase2_setup.sql"), await file("bridging_sql/bridging_phase3_setup.sql")];
check("5 the practice content can be added, re-added and removed cleanly; a deleted account's results go with it; the file can be run again; Phase 2 cannot be undone before Phase 3",
  !tooSoon.ok && /phase4/.test(tooSoon.msg) && contentOk && before === 2 && left.a === 0 && left.i > 0 && reinstall.ok && !wrongOrder.ok && /phase3/.test(wrongOrder.msg) && undo3.ok && undo2.ok && redo.every(r => r.ok),
  `${contentOk} ${add1.msg ?? ""} ${add2.msg ?? ""} ${removed.msg ?? ""} ${before} ${JSON.stringify(left)} ${reinstall.msg ?? ""} ${wrongOrder.msg} ${undo3.msg ?? ""} ${undo2.msg ?? ""} ${redo.map(r => r.msg).join()}`);

console.log(`${passed} passed${failed ? `, ${failed} FAILED` : ""}`);
await db.close();
process.exit(failed ? 1 : 0);
