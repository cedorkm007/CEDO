// tests/helpdesk/web_tests.mjs — the Scholar Helpdesk screen's plain rules and wiring, and the scholar chat's new parts (no database, no browser)
// Run:  node tests/helpdesk/web_tests.mjs
import { build } from "esbuild";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs";
import os from "node:os";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = rel => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hd-"));
// The database client needs a WebSocket that Node 18 does not have, and these tests never call the database, so a stand-in is used.
const stub = path.join(tmp, "supabase_stub.mjs");
fs.writeFileSync(stub, "export const supabase = { rpc: async () => ({ data: null, error: null }), from() { throw new Error('no direct access'); } };");
const stubPlugin = { name: "stub", setup(b) { b.onResolve({ filter: /lib[\\/]supabase$/ }, () => ({ path: stub })); } };
const bundle = async (entry, out) => {
  const f = path.join(tmp, out);
  await build({ entryPoints: [path.join(root, entry)], bundle: true, format: "esm", platform: "node", outfile: f, logLevel: "error", alias: { "@": path.join(root, "src") }, plugins: [stubPlugin] });
  return import(pathToFileURL(f).href);
};
let passed = 0, failed = 0;
const test = async (name, fn) => { try { await fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); } };

const L = await bundle("src/helpdesk/helpdeskLogic.ts", "logic.mjs");
const C = await bundle("src/scholar/chat/chatLogic.ts", "chatlogic.mjs");
const app = src("src/app/App.tsx"), side = src("src/app/components/Sidebar.tsx"), tags = src("src/app/staffToolTags.ts");
const page = src("src/helpdesk/HelpdeskPage.tsx"), api = src("src/helpdesk/helpdeskApi.ts"), view = src("src/helpdesk/components/ChatView.tsx");
const panel = src("src/scholar/chat/ChatPanel.tsx"), chatApi = src("src/scholar/chat/chatApi.ts"), text = src("src/scholar/chat/chatText.ts");

// ── Access ──
await test("the tag 'scholar_helpdesk' is in the list the administrator hands out, with a description that says what it can see", () => {
  assert.ok(tags.includes('key: "scholar_helpdesk"') && tags.includes('label: "Scholar Helpdesk"') && /only for a chat that was forwarded/.test(tags));
  assert.equal(L.HELPDESK_TAG, "scholar_helpdesk");
});
await test("Helpdesk staff and consultation staff see the tool; everyone else does not; only Helpdesk staff are 'full'", () => {
  assert.ok(L.canUseHelpdesk({ tags: ["scholar_helpdesk"] }) && L.canUseHelpdesk({ tags: ["scholar_counseling"] }) && !L.canUseHelpdesk({ tags: ["faq_admin"] }) && !L.canUseHelpdesk({ tags: [] }));
  assert.ok(L.isHelpdeskStaff({ tags: ["scholar_helpdesk"] }) && !L.isHelpdeskStaff({ tags: ["scholar_counseling"] }));
});
await test("the page, the sidebar item, the staff bell and the page address all know the Helpdesk", () => {
  assert.ok(app.includes('case "scholarHelpdesk": return canUseHelpdesk(user);') && app.includes('| "scholarHelpdesk";') && app.includes('"faqManager", "scholarHelpdesk"]'));
  assert.ok(app.includes('<KeepAlivePane active={page==="scholarHelpdesk"}') && app.includes("<HelpdeskPage/>"));
  assert.ok(side.includes('setPage("scholarHelpdesk")') && side.includes("|| canUseHelpdesk(user)") && side.includes("Scholar Helpdesk"));
  assert.ok(app.includes('| "storage" | "helpdesk" | "faq_review" | "tag_added";') && app.includes('onOpenPage("scholarHelpdesk")') && app.includes('n.type === "helpdesk"'));
});
await test("every call goes to a hd_* function of the database (which checks the tag again); no direct table access", () => {
  const calls = [...api.matchAll(/rpc(?:<[^>]*>)?\("(hd_[a-z_]+)"/g)].map(m => m[1]).filter(c => !/^hd_(group|scholar_find|individual)/.test(c));   // the staff-started chats have their own test (tests/helpdesk-group-chats)
  assert.equal(new Set(calls).size, 16, calls.join());
  assert.ok(!/\.from\(/.test(api) && !/\.from\(/.test(page) && !/\.from\(/.test(view));
  assert.ok(!view.includes("dangerouslySetInnerHTML") && !page.includes("dangerouslySetInnerHTML"));
});
await test("the screen has its tabs, an urgent warning, search and an answer box", () => {
  assert.deepEqual(L.TAB_ORDER, ["all", "new", "mine", "waiting", "resolved"]);
  assert.equal(L.TAB_LABEL.mine, "Assigned to me");
  for (const k of ["Search chats", "Urgent only", "urgent chat", "<ToolTabs"]) assert.ok(page.includes(k), k);
  assert.ok(view.includes("if (!full) return;") && view.includes("{full && <select") && page.includes("full={full}"), "consultation staff are not offered quick replies, and the screen does not ask the database for them");
  for (const k of ["Your answer", "Write a note", "Hand over", "Resolve", "Re-open", "Take this chat", "Internal notes (only staff see these)"]) assert.ok(view.includes(k), k);
});

await test("the title, the Chats/Reports switch, the urgent warning and the tabs are frozen together while the page scrolls; the explanation is behind a small info icon", () => {
  const header = src("src/app/components/ToolHeader.tsx");
  assert.ok(header.includes("md:sticky") && header.includes("style={{ top: stickTop, marginTop: -gap, paddingTop: 12 + gap }}") && header.includes("getBoundingClientRect().bottom") && header.includes("bg-background"), "frozen block, placed under the measured top bar");
  const frozen = header.slice(header.indexOf("-frozen-top"), header.indexOf("<Slots.Provider"));
  for (const k of ["</h1>", "aria-label={viewsLabel}", "{top}"]) assert.ok(frozen.includes(k), "inside the frozen block: " + k);
  const top = page.slice(page.indexOf("<ToolPage"), page.indexOf("{view === \"reports\" && full && <ReportsPanel />}"));
  for (const k of ["title=\"Scholar Helpdesk\"", "viewsLabel=\"Helpdesk view\"", "urgent chat", "<ToolTabs label=\"Chats\""]) assert.ok(top.includes(k), "in the header: " + k);
  assert.ok(header.includes("role=\"tablist\"") && !top.includes("Search chats"), "the search row scrolls");
  assert.ok(page.includes("aboutLabel=\"About the Scholar Helpdesk\"") && page.includes("Chats that the assistant forwarded to staff. Answer them here; the scholar sees your answer in their chat."));
});

// ── Plain rules ──
await test("how long ago: just now, minutes, hours, days; nothing for a missing or broken date", () => {
  const now = Date.parse("2026-12-04T10:00:00Z");
  assert.equal(L.ago("2026-12-04T09:59:40Z", now), "just now");
  assert.equal(L.ago("2026-12-04T09:15:00Z", now), "45 min ago");
  assert.equal(L.ago("2026-12-04T05:00:00Z", now), "5 h ago");
  assert.equal(L.ago("2026-12-03T09:00:00Z", now), "1 day ago");
  assert.equal(L.ago("2026-11-30T10:00:00Z", now), "4 days ago");
  assert.equal(L.ago(null, now), ""); assert.equal(L.ago("not a date", now), "");
});
await test("who acts next is said in words", () => {
  assert.equal(L.turnLine("waiting_scholar", false), "Waiting for the scholar");
  assert.equal(L.turnLine("assigned", true), "The scholar is waiting for an answer");
  assert.equal(L.turnLine("resolved", true), "Resolved");
});
await test("what the assistant did is described for staff, including urgent words and the status buttons", () => {
  assert.match(L.describeAutomatic({ sender: "assistant", kind: "urgent", body: "x", payload: { phrase: "mamatay" } }), /Urgent words were found \("mamatay"\)/);
  assert.match(L.describeAutomatic({ sender: "assistant", kind: "faq", body: "answer", payload: { question: "How do I renew?" } }), /Showed the FAQ: How do I renew\?/);
  assert.match(L.describeAutomatic({ sender: "assistant", kind: "status", body: "", payload: { status: "grades" } }), /My grades/);
  assert.match(L.describeAutomatic({ sender: "system", kind: "text", body: "", payload: { key: "forwarded", urgent: true } }), /URGENT/);
  assert.match(L.describeAutomatic({ sender: "system", kind: "text", body: "", payload: { key: "resolved" } }), /resolved/);
});
await test("a hand-over needs a person; a quick reply fills in the scholar's first name", () => {
  assert.ok(L.transferProblem("", "") !== "" && L.transferProblem("abc", "x".repeat(501)) !== "" && L.transferProblem("abc", "") === "");
  assert.equal(L.fillQuickReply("Hello {name}, please bring your ID, {name}.", "Maria Santos"), "Hello Maria, please bring your ID, Maria.");
  assert.equal(L.senderLabel("staff", "Ana"), "Ana (staff)"); assert.equal(L.senderLabel("scholar"), "Scholar");
});

// ── The scholar's side ──
await test("new messages are added once and in the order of the database's running number", () => {
  const m = (id, seq) => ({ id, seq, sender: "staff", kind: "text", body: id, payload: {}, created_at: "" });
  const prev = [m("a", 1), m("b", 2)];
  const out = C.mergeMessages(prev, [m("c", 4), m("b", 2), m("d", 3)]);
  assert.deepEqual(out.map(x => x.id), ["a", "b", "d", "c"]);
  assert.equal(C.mergeMessages(prev, [m("a", 1)]), prev, "nothing new: the same list");
});
await test("the chat asks for new messages only while it is open with staff, and the launcher shows an unread count", () => {
  assert.ok(panel.includes("api.chatPoll(convId, lastSeq.current)") && panel.includes('conv?.state === "resolved"') && panel.includes("document.hidden"));
  assert.ok(panel.includes('data-testid="chat-unread"') && panel.includes("api.chatUnread()") && panel.includes("useLiveReload("));
  assert.ok(panel.includes('url.searchParams.get("chat") !== "open"'), "a phone notification opens the chat");
});
await test("a chat with staff has no menu or status buttons, a banner that says what happens next, and a new-chat button once it is closed", () => {
  assert.ok(panel.includes("{!withStaff && <div") && panel.includes('"waitingStaff"') && panel.includes('"staffAnswered"') && panel.includes('"startNewChat"') && panel.includes('"resolvedOpen"'));
  assert.ok(panel.includes('sender === "staff"') && panel.includes('key === "forwarded"') && panel.includes('key === "resolved"'));
});
await test("the chat API knows the new calls", () => {
  assert.ok(chatApi.includes('rpc<ChatPoll>("chat_poll"') && chatApi.includes('rpc<ChatUnread>("chat_unread"') && chatApi.includes("seq: number"));
});
await test("Filipino and Bisaya have a phrase for every English phrase (the new ones too)", () => {
  const keysOf = name => { const m = text.match(new RegExp(`const ${name}: Dict = \\{([\\s\\S]*?)\\n\\};`)); return [...m[1].matchAll(/^\s{2}([A-Za-z0-9_]+):/gm)].map(x => x[1]); };
  const en = keysOf("EN"), fil = keysOf("FIL"), ceb = keysOf("CEB");
  for (const k of ["forwardedNote", "resolvedNote", "staffName", "waitingStaff", "staffAnswered", "resolvedClosed", "resolvedOpen", "placeholderStaff", "newReply", "startNewChat"]) assert.ok(en.includes(k), k);
  assert.deepEqual(en.filter(k => !fil.includes(k)), []); assert.deepEqual(en.filter(k => !ceb.includes(k)), []);
});

console.log(`\n${passed} passed, ${failed} failed`);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
