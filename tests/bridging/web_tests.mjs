// tests/bridging/web_tests.mjs — Bridging screens' rules, setup and the administrator server function (short on purpose)
// Run:  node tests/bridging/web_tests.mjs
// No database or browser needed.
import { build } from "esbuild";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs";
import os from "node:os";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bridging-"));
const outfile = path.join(tmp, "logic.mjs");
await build({ entryPoints: [path.join(root, "src/bridging/logic.ts")], bundle: true, format: "esm", platform: "node", outfile, logLevel: "error" });
const L = await import(pathToFileURL(outfile).href);
const src = rel => fs.readFileSync(path.join(root, rel), "utf8");
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { process.exitCode = 1; console.log(`  FAIL ${name}\n       ${e.message}`); } };

test("levels follow the school; usernames and passwords are checked (students 8, teachers 10)", () => {
  assert.deepEqual(L.levelsFor({ jhs: false, shs: true, college: false, als: true }).map(l => l.key), ["g11", "g12", "als_jhs", "als_shs"]);
  assert.equal(L.levelsFor(null).length, 13);
  assert.equal(L.accountEmail("  Juan.Cruz "), "juan.cruz@bridging.cedo.local");
  assert.equal(L.usernameProblem("juan.cruz"), "");
  assert.ok(L.usernameProblem("ju") && L.usernameProblem("juan cruz") && L.usernameProblem("juan@x.com"));
  assert.equal(L.passwordProblem("Matahum#1", "student"), "");
  assert.ok(L.passwordProblem("Matahum#1", "teacher") && L.passwordProblem("12345678", "student") && L.passwordProblem("aaaaaaaa", "student") && L.passwordProblem("juan.cruz", "student", "juan.cruz"));
});

test("consent and the form say what is missing; only what each role needs is sent", () => {
  const c = { agreed: true, under18: true, guardianName: "", guardianAgreed: false };
  assert.match(L.consentProblem(c, "student", "guardian"), /guardian/);
  assert.equal(L.consentProblem(c, "student", "notice"), "");
  assert.equal(L.consentProblem({ ...c, under18: null }, "teacher", "guardian"), "");
  assert.match(L.consentProblem({ ...c, agreed: false, under18: false }, "student", "guardian"), /agree/);
  const f = { ...L.emptyForm, lastName: "Cruz", firstName: "Juan", middleName: "N/A", schoolId: "s", level: "g7", username: "juan.cruz", password: "Matahum#1", confirm: "Matahum#1" };
  assert.equal(L.registerProblem(f, "student"), "");
  assert.match(L.registerProblem({ ...f, teacher: { kind: "no_account", name: " " } }, "student"), /teacher/);
  assert.match(L.registerProblem(f, "teacher"), /levels/);
  const sent = L.registerPayload({ ...f, teacher: { kind: "no_account", name: " Mr. Santos " }, employeeId: "X" }, "student", { ...c, under18: false }, 1, false);
  assert.deepEqual([sent.teacher, sent.employeeId, sent.consent.guardianName, sent.password, sent.username], [{ name: "Mr. Santos" }, "", "", undefined, undefined]);
  assert.equal(L.teacherPayload({ kind: "none" }), null);
});

test("blanks in the privacy notice are never left empty", () => {
  const empty = L.fillNotice("Keep: {retention}. DPO: {dpo_name} {dpo_email}", { dpoName: "", dpoEmail: "", retention: "", under18Mode: "guardian" }, "en");
  assert.ok(!/[{}]/.test(empty) && /to be announced by CEDO/.test(empty));
  assert.equal(L.fillNotice("{dpo_name} {dpo_email}", { dpoName: "A. Cruz", dpoEmail: "dpo@example.gov.ph", retention: "", under18Mode: "guardian" }, "ceb"), "A. Cruz — dpo@example.gov.ph");
});

test("/bridging has its own page and database settings, loads nothing from the other portals, and the other portals load nothing of it", () => {
  const rewrites = JSON.parse(src("vercel.json")).rewrites.map(r => r.source);
  assert.ok(rewrites.indexOf("/bridging") >= 0 && rewrites.indexOf("/bridging/:path*") >= 0 && rewrites.indexOf("/bridging/:path*") < rewrites.indexOf("/(.*)"));
  assert.match(src("vite.config.ts"), /bridging: path\.resolve\(__dirname, 'bridging\.html'\)/);
  assert.match(src("bridging.html"), /src="\/src\/bridging\/main\.tsx"/);
  const files = fs.readdirSync(path.join(root, "src/bridging"), { recursive: true }).filter(f => /\.tsx?$/.test(f));
  for (const f of files) {
    const text = src(`src/bridging/${f}`).replace(/from "\.\.\/\.\.\/(lib\/xlsxLite|sead\/csvUtils)"/g, "");
    assert.doesNotMatch(text, /from ["'](@\/|\.\.\/\.\.\/)/, f);
  }
  assert.doesNotMatch(src("src/bridging/api.ts"), /VITE_SUPABASE_/);
  assert.match(src("src/bridging/BridgingApp.tsx"), /lazy\(\(\) => import\("\.\/admin\/AdminApp"\)\)/);
  assert.match(src("src/bridging/api.ts"), /storageKey: "bridging-auth"/);
  assert.doesNotMatch(src("src/main.tsx"), /bridging/i);
});

// ── Phase 2 ──
const bundle = async entry => {
  const out = path.join(tmp, path.basename(entry).replace(/\.ts$/, ".mjs"));
  await build({ entryPoints: [path.join(root, entry)], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error" });
  return import(pathToFileURL(out).href);
};
const A = await bundle("src/bridging/admin/adminLogic.ts");
const S = await bundle("supabase/functions/_shared/bridgingAdmin.ts");
const subjects = [{ key: "math", name: "Mathematics" }, { key: "science", name: "Science" }];

test("the upload file is read as people type it, and each bad row says why", () => {
  assert.deepEqual(["Grade 7", "7", "g12", "College – 1st Year", "2nd year college", "ALS - Junior High School", "ALS SHS", "Grade 6"].map(A.readLevel), ["g7", "g7", "g12", "c1", "c2", "als_jhs", "als_shs", ""]);
  const row = ["math", "7", "Sets", "Day 1", "46392", "medium", "2+2?", "3", "4", "", "", "", "", "4", "Add."];
  assert.deepEqual(["", "2027-1-5", "Jan 5, 2027", "5 January 2027", "05/01/2027", "2027-02-30"].map(A.readQuestDate), ["", "2027-01-05", "2027-01-05", "2027-01-05", null, null]);
  const read = A.readUpload([A.TEMPLATE_HEADERS, row, [], ["History", ...row.slice(1)], [...row.slice(0, 8), "", "9", ...row.slice(10)], [...row.slice(0, 13), "D", "x"], [...row.slice(0, 4), "01/05/2027", ...row.slice(5)]], subjects);
  assert.equal(read.problem, "");
  assert.deepEqual(read.rows.map(r => [r.line, r.error.split(" ")[0]]), [[2, ""], [4, "Unknown"], [5, "Fill"], [6, "The"], [7, "The"]]);
  assert.equal(read.rows[0].data.date, "2027-01-05");
  assert.deepEqual([read.rows[0].data.level, read.rows[0].data.tier, read.rows[0].data.correct, read.rows[0].data.choices.length], ["g7", "intermediate", "B", 2]);
  assert.match(A.readUpload([["Question", "Level"]], subjects).problem, /missing: Subject/);
});

test("a question is checked before saving, empty choices are dropped, and schedules say what they are", () => {
  const q = { ...A.emptyQuestion, subject: "math", level: "g7", tier: "easy", body: "2+2?", explanation: "Add.", choices: [{ key: "A", text: "3" }, { key: "B", text: "" }, { key: "C", text: "4" }], correct: "C" };
  assert.equal(A.questionProblem(q), "");
  assert.deepEqual([A.questionPayload(q).choices.map(c => c.key + c.text), A.questionPayload(q).correct], [["A3", "B4"], "B"]);
  assert.match(A.questionProblem({ ...q, correct: "B" }), /correct/);
  const now = new Date("2027-01-05T00:00:00Z"), s = (status, opensAt, closesAt) => A.scheduleState({ status, opensAt, closesAt }, now);
  assert.deepEqual([s("draft", null, null), s("published", null, null), s("published", "2027-02-01T00:00:00Z", null), s("published", null, "2027-01-01T00:00:00Z")], ["Draft", "Open now", "Not open yet", "Closed"]);
  assert.equal(A.scheduleState({ kind: "quest", status: "published", opensAt: null, closesAt: null }, now), "No date");
  assert.equal(A.showDay("2027-01-05"), "Jan 5, 2027");
});

if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;   // older Node; the real server always has it
// the server function with stand-ins: who is let in, and what it may do
const token = aal => `x.${Buffer.from(JSON.stringify({ aal })).toString("base64url")}.y`;
const calls = [];
const deps = (over = {}, main = {}) => ({
  isReady: async () => true, allowAttempt: async () => true,
  main: { user: async t => (t ? { id: "11111111-1111-1111-1111-111111111111", twoStep: false } : null), profile: async () => ({ username: "ana", name: "Ana" }), hasTag: async () => true, passwordChangeRequired: async () => false, ...main },
  findAdminAccount: async () => null, createAccount: async email => { calls.push(email); return { id: "u1" }; },
  setPassword: async () => ({}), signIn: async () => ({ access_token: "a", refresh_token: "r" }), openSession: async () => { calls.push("session"); return {}; },
  isAdmin: async t => t === "admin", hasProfile: async id => id.startsWith("2"), isTeacherOf: async (t, id) => t === "teacher" && id.startsWith("2"), afterTeacherReset: async () => ({}), afterReset: async () => ({}), beforeDelete: async () => ({}), deleteAccount: async () => { calls.push("deleted"); return {}; }, ...over,
});
const run = (body, d = deps(), caller = "") => S.handleBridgingAdmin(body, "ip", caller, d);
const refused = await Promise.all([
  run({ action: "session", mainToken: "" }),
  run({ action: "session", mainToken: token("aal1") }, deps({}, { hasTag: async () => false })),
  run({ action: "session", mainToken: token("aal1") }, deps({}, { profile: async () => null })),
  run({ action: "session", mainToken: token("aal1") }, deps({}, { passwordChangeRequired: async () => true })),
  run({ action: "session", mainToken: token("aal1") }, deps({}, { user: async () => ({ id: "x", twoStep: true }) })),
  run({ action: "session", mainToken: token("aal1") }, deps({ allowAttempt: async () => false })),
  run({ action: "delete_account", userId: "22222222-2222-2222-2222-222222222222" }, deps(), "student"),
  run({ action: "delete_account", userId: "33333333-3333-3333-3333-333333333333" }, deps(), "admin"),
]);
const nothingDone = calls.length === 0;
const let_in = await run({ action: "session", mainToken: token("aal2") }, deps({}, { user: async () => ({ id: "11111111-1111-1111-1111-111111111111", twoStep: true }) }));
const reset = await run({ action: "reset_password", userId: "22222222-2222-2222-2222-222222222222" }, deps(), "admin");
// a teacher may reset only a student of theirs; being a teacher is not enough to delete or to reset as an administrator
const mine = await run({ action: "teacher_reset_password", userId: "22222222-2222-2222-2222-222222222222" }, deps(), "teacher");
const others = await Promise.all([
  run({ action: "teacher_reset_password", userId: "33333333-3333-3333-3333-333333333333" }, deps(), "teacher"), run({ action: "teacher_reset_password", userId: "22222222-2222-2222-2222-222222222222" }, deps(), "student"),
  run({ action: "teacher_reset_password", userId: "22222222-2222-2222-2222-222222222222" }, deps(), ""), run({ action: "delete_account", userId: "22222222-2222-2222-2222-222222222222" }, deps(), "teacher"),
  run({ action: "reset_password", userId: "22222222-2222-2222-2222-222222222222" }, deps(), "teacher")]);
test("only a staff account with the tag (and its code, when it has one) becomes administrator; administrators' own accounts cannot be deleted", () => {
  assert.deepEqual(refused.map(r => r.status), [401, 403, 403, 403, 403, 429, 403, 404]);
  assert.ok(nothingDone);
  assert.deepEqual(let_in.json, { access_token: "a", refresh_token: "r" });
  assert.deepEqual(calls.slice(0, 2), ["staff-11111111-1111-1111-1111-111111111111@bridging.cedo.local", "session"]);
  assert.ok(reset.json.password.length >= 12 && !reset.json.warning);
  assert.ok(mine.status === 200 && mine.json.password.length >= 12);
  assert.deepEqual(others.map(r => r.status), [403, 403, 403, 403, 403]);
});

// ── Phase 3 ──
const P = await bundle("src/bridging/student/studentLogic.ts");
test("the month calendar marks done, half-done, missed and today; scores, buttons and the next question", () => {
  const grid = P.monthGrid("2027-01-15", [{ date: "2027-01-04", sets: 3, done: 3 }, { date: "2027-01-05", sets: 3, done: 1 }, { date: "2027-01-06", sets: 3, done: 0 }, { date: "2027-01-15", sets: 1, done: 0 }]);
  const cell = d => grid.flat().find(c => c?.day === d);
  assert.deepEqual([grid.length, grid[0].slice(0, 5), grid[0][5].day, grid.flat().filter(Boolean).length], [6, [null, null, null, null, null], 1, 31]);
  assert.deepEqual([4, 5, 6, 7, 15].map(d => cell(d).state), ["all", "some", "missed", "none", "todo"]);
  assert.deepEqual([cell(15).today, cell(4).today, P.monthName("2027-01-15")], [true, false, "January 2027"]);
  assert.deepEqual([P.percent(2, 3), P.percent(0, 0)], [67, 0]);
  assert.deepEqual([{ tries: 0, resume: null }, { tries: 2, resume: null }, { tries: 2, resume: "x" }].map(P.questButton), ["Start", "Try again", "Continue"]);
  const items = [{ chosen: "A" }, { chosen: null }, { chosen: "B" }, { chosen: null }];
  assert.deepEqual([P.firstUnanswered(items), P.nextUnanswered(items, 1), P.nextUnanswered(items, 3), P.nextUnanswered([{ chosen: "A" }], 0)], [1, 3, 1, -1]);
});

// ── Phase 4 ──
const TL = await bundle("src/bridging/teacher/teacherLogic.ts");
test("the teacher's screen and spreadsheet carry only what is switched on", () => {
  assert.equal(TL.SWITCHES.length, 8);
  const bare = { studentId: "1", name: "Cruz, Juan", level: "g7" };
  assert.deepEqual(TL.facts(bare), []);
  assert.deepEqual(TL.exportTable([bare]), [["Name", "Level"], ["Cruz, Juan", "Grade 7"]]);
  const full = { ...bare, quests: { count: 1, average: 50 }, tests: { count: 0, average: null }, minutes: 3 };
  assert.deepEqual(TL.facts(full), ["1 quest · 50%", "No tests yet", "About 3 min in 30 days"]);
  assert.deepEqual(TL.facts({ ...bare, activity: { lastActive: null, quests: 1, tests: 0, days: 1 }, minutes: 0 }), ["Last active: Not yet", "1 quest and 0 tests done", "1 active day in 30", "Under a minute in 30 days"]);
  assert.deepEqual(TL.exportTable([full])[0], ["Name", "Level", "Quests", "Average best quest score (%)", "Tests", "Average test score (%)", "Minutes (30 days)"]);
});

// ── Phase 5 ──
test("the monitoring dates default to the last 30 days (Philippine time), are checked, and the bars are drawn to scale", () => {
  const f = A.defaultMonitor(new Date("2027-01-10T20:00:00Z"));   // already 11 January in the Philippines
  assert.deepEqual([f.from, f.to], ["2026-12-13", "2027-01-11"]);
  assert.deepEqual(A.monitorPayload({ ...f, school: "s", level: "" }), { school: "s", from: "2026-12-13", to: "2027-01-11" });
  assert.deepEqual([A.monitorProblem(f), A.monitorProblem({ ...f, to: "2026-12-01" }) !== "", A.monitorProblem({ ...f, from: "2025-01-01" }) !== "", A.monitorProblem({ ...f, from: "" }) !== ""], ["", true, true, true]);
  assert.deepEqual(A.barHeights([0, 1, 50, 100]), [0, 4, 50, 100]);
  assert.deepEqual(A.barHeights([0, 0]), [0, 0]);
});

console.log(`${passed} passed`);
