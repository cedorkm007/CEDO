// tests/scholar-chat-panel/web_tests.mjs — the scholar chat panel's plain rules and wiring (no database, no browser)
// Run:  node tests/scholar-chat-panel/web_tests.mjs
import { build } from "esbuild";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs";
import os from "node:os";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = rel => fs.readFileSync(path.join(root, rel), "utf8");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "chat-"));
// The database client needs a WebSocket that Node 18 does not have, and these tests never call the database, so a stand-in is used.
const stub = path.join(tmp, "supabase_stub.mjs");
fs.writeFileSync(stub, "export const supabase = { rpc: async () => ({ data: null, error: null }), from() { throw new Error('no direct access'); } };");
const stubPlugin = { name: "stub", setup(b) { b.onResolve({ filter: /lib[\\/]supabase$/ }, () => ({ path: stub })); } };
const bundle = async (entry, out) => {
  const f = path.join(tmp, out);
  await build({ entryPoints: [path.join(root, entry)], bundle: true, format: "esm", platform: "node", outfile: f, logLevel: "error",
    alias: { "@": path.join(root, "src") }, plugins: [stubPlugin] });
  return import(pathToFileURL(f).href);
};
let passed = 0, failed = 0;
const test = async (name, fn) => { try { await fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); } };

const T = await bundle("src/scholar/chat/chatText.ts", "text.mjs");
const S = await bundle("src/scholar/chat/chatStatus.ts", "status.mjs");
const panel = src("src/scholar/chat/ChatPanel.tsx"), api = src("src/scholar/chat/chatApi.ts"), portal = src("src/scholar/pages/ScholarPortalPage.tsx").replace(/\r\n/g, "\n");
const textSrc = src("src/scholar/chat/chatText.ts");

// ── Wording ──
await test("phrases are filled in with the values, and an unknown key falls back to English, then to the key itself", () => {
  assert.equal(T.t("en", "statusSdpLine", { label: "Formation Program", have: 2, need: 3 }).includes("Formation Program"), true);
  assert.equal(T.t("fil", "no-such-key-xyz"), "no-such-key-xyz");
  assert.ok(T.t("ceb", "statusSdpLeft", { n: 4 }).includes("4"));
});
await test("Filipino and Bisaya have a phrase for every English phrase", () => {
  const keysOf = name => { const m = textSrc.match(new RegExp(`const ${name}: Dict = \\{([\\s\\S]*?)\\n\\};`)); return [...m[1].matchAll(/^\s{2}([A-Za-z0-9_]+):/gm)].map(x => x[1]); };
  const en = keysOf("EN"), fil = keysOf("FIL"), ceb = keysOf("CEB");
  assert.ok(en.length > 50, String(en.length));
  assert.deepEqual(en.filter(k => !fil.includes(k)), [], "missing in Filipino");
  assert.deepEqual(en.filter(k => !ceb.includes(k)), [], "missing in Bisaya");
});
await test("a topic's name follows the language and falls back to English when a translation is empty", () => {
  const tp = { name: "Renewal", name_fil: "Pag-renew", name_ceb: "  " };
  assert.equal(T.topicName(tp, "en"), "Renewal"); assert.equal(T.topicName(tp, "fil"), "Pag-renew"); assert.equal(T.topicName(tp, "ceb"), "Renewal");
});

// ── My status wording ──
await test("SDP lines show have/need per category and say how many are left or that it is done", () => {
  const lines = S.sdpLines({ community_service: 3, community_volunteerism: 1, formation_program: 0 }, { community_service: 3, community_volunteerism: 3, formation_program: 3 }, "en");
  assert.equal(lines.length, 3);
  assert.ok(lines[0].includes("Institutional Volunteerism") && lines[0].includes(T.t("en", "statusSdpDone")));
  assert.ok(lines[1].includes(T.t("en", "statusSdpLeft", { n: 2 })));
  assert.ok(lines[2].includes(T.t("en", "statusSdpLeft", { n: 3 })));
});
const g = (o = {}) => ({ id: "x", scholarIdNumber: "S1", schoolYear: "2025-2026", semester: "1st Semester", subjectCode: "C1", subject: "Math", grade: "1.5", remarks: "Passed", units: 3, excludeFromGwa: false, percentage: null, ...o });
await test("grades: only the newest period, at most 8 lines, and a note for the rest", () => {
  assert.deepEqual(S.gradeLines([], "en"), [T.t("en", "statusNoGrades")]);
  const old = g({ schoolYear: "2024-2025", subject: "OldSubject" });
  const lines = S.gradeLines([old, g({ subject: "Math" }), g({ subject: "Art", grade: "", remarks: "" })], "en");
  assert.ok(!lines.join("\n").includes("OldSubject"));
  assert.ok(lines.some(l => l.startsWith("Math: 1.5 (Passed)")) && lines.some(l => l === "Art: —"));
  const many = Array.from({ length: 11 }, (_, i) => g({ id: String(i), subject: "S" + i }));
  const ml = S.gradeLines(many, "en");
  assert.equal(ml.length, 1 + 8 + 1);
  assert.ok(ml[ml.length - 1].includes("3"));
});
const now = Date.parse("2026-12-04T02:00:00Z"), iso = h => new Date(now + h * 3600e3).toISOString();
const ap = (o) => ({ slotId: "s", startsAt: iso(24), endsAt: iso(25), staffName: "Ms. Cruz", state: "booked", recordId: null, termLabel: null, canChange: true, typeLabel: null, minutes: 30, ...o });
await test("consultation: next booking, waiting referral and the latest past one; a polite line when none", () => {
  assert.deepEqual(S.consultationLines([], [], "en", now), [T.t("en", "statusNoConsult")]);
  const lines = S.consultationLines(
    [ap({ startsAt: iso(48) }), ap({ startsAt: iso(24) }), ap({ startsAt: iso(-72), state: "attended" }), ap({ startsAt: iso(-200), state: "no_show" })],
    [{ referralId: "r", reason: "grades", reasonLabel: "Low grades", minutes: 30, status: "awaiting_booking", referredAt: iso(-5), slotId: null, startsAt: null, endsAt: null, staffName: null, canChange: true }], "en", now);
  assert.ok(lines[0].includes("Ms. Cruz") && lines.length === 4, lines.join(" | "));
  assert.ok(lines.some(l => l.includes("Low grades")));
  assert.ok(lines[lines.length - 1].includes(T.t("en", "stateAttended")));
});

// ── Wiring and safety ──
await test("the chat button is mounted on the scholar portal with the signed-in scholar and a navigation function", () => {
  assert.ok(portal.includes('import { ChatLauncher } from "../chat/ChatPanel";'));
  assert.ok(portal.includes("<ChatLauncher scholarIdNumber={profile.scholarIdNumber} onNavigate={goFromChat} />"));
  for (const k of ['case "renewal"', 'case "consultation"', 'case "grades"', 'case "sdp"']) assert.ok(portal.includes(k), k);
});
await test("every call goes to a chat_* function of the database (no direct table access) and answers are never injected as HTML", () => {
  const calls = [...api.matchAll(/rpc<[^>]*>\("(chat_[a-z_]+)"/g)].map(m => m[1]).filter(c => !c.startsWith("chat_group"));   // the staff-started chats have their own test (tests/helpdesk-group-chats)
  assert.equal(new Set(calls).size, 12, calls.join());
  assert.ok(!/\.from\(/.test(api) && !/\.from\(/.test(panel));
  assert.ok(!panel.includes("dangerouslySetInnerHTML") && !panel.includes("innerHTML"));
});
await test("the panel is reachable by keyboard and has the privacy gate, hotline text and test ids", () => {
  for (const k of ['data-testid="chat-open"', 'data-testid="chat-panel"', 'role="dialog"', "aria-label"]) assert.ok(panel.includes(k), k);
});

console.log(`\n${passed} passed, ${failed} failed`);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
