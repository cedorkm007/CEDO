// tests/helpdesk-group-chats/web_tests.mjs — staff-started chats (individual and group): the plain rules and the wiring of both screens (no database, no browser)
// Run:  node tests/helpdesk-group-chats/web_tests.mjs
import { build } from "esbuild";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs";
import os from "node:os";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = rel => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hdg-"));
const bundle = async (entry, out) => {
  const f = path.join(tmp, out);
  await build({ entryPoints: [path.join(root, entry)], bundle: true, format: "esm", platform: "node", outfile: f, logLevel: "error", alias: { "@": path.join(root, "src") } });
  return import(pathToFileURL(f).href);
};
let passed = 0, failed = 0;
const test = async (name, fn) => { try { await fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); } };

const O = await bundle("src/helpdesk/outreachLogic.ts", "outreach.mjs");
const page = src("src/helpdesk/HelpdeskPage.tsx"), api = src("src/helpdesk/helpdeskApi.ts"), modal = src("src/helpdesk/components/NewChatModal.tsx"), panelStaff = src("src/helpdesk/components/OutreachPanel.tsx");
const panel = src("src/scholar/chat/ChatPanel.tsx"), group = src("src/scholar/chat/GroupChat.tsx"), chatApi = src("src/scholar/chat/chatApi.ts"), text = src("src/scholar/chat/chatText.ts");
const sql = src("supabase_migration_helpdesk_group_chats.sql");

await test("only the filled-in filters are sent; ages are numbers; empty or odd values are dropped", () => {
  assert.deepEqual(O.filtersToJson(O.NO_FILTERS), {});
  assert.deepEqual(O.filtersToJson({ ...O.NO_FILTERS, barangay: " Carmen ", yearLevel: "1st Year", ageMin: "18", ageMax: "x", emptyFields: ["school", "contactNo"] }), { barangay: "Carmen", yearLevel: "1st Year", ageMin: 18, emptyFields: ["school", "contactNo"] });
  assert.deepEqual(O.filtersToJson({ ...O.NO_FILTERS, ageMin: "0", ageMax: "0" }), { ageMin: 0, ageMax: 0 });
  assert.deepEqual(O.filtersToJson({ ...O.NO_FILTERS, name: "   " }), {});
});
await test("the filters are described in the same words as the Scholars Information export", () => {
  assert.equal(O.describeFilters(O.NO_FILTERS), "No filter (all scholars who are not Removed)");
  assert.equal(O.describeFilters({ ...O.NO_FILTERS, barangay: "Carmen", course: "BSIT", yearLevel: "1st Year", status: "Regular" }), 'Barangay = Carmen; Program contains "BSIT"; Year Level = 1st Year; Scholarship Status = Regular');
  assert.equal(O.describeFilters({ ...O.NO_FILTERS, ageMin: "18", ageMax: "25" }), "Age 18–25");
  assert.equal(O.describeFilters({ ...O.NO_FILTERS, ageMax: "25" }), "Age ≤ 25");
  assert.equal(O.describeFilters({ ...O.NO_FILTERS, emptyFields: ["course", "contactNo"] }), "Missing any of: Program, Contact Number");
  const scholars = src("src/sead/pages/ScholarsTab.tsx");
  for (const o of O.EMPTY_FIELD_OPTIONS) assert.ok(scholars.includes(`{ key: "${o.key}", label: "${o.label}" }`), `the Scholars Information option ${o.key}`);
});
await test("a group is only sent after the count was checked, with a name, a message, 1 to 500 scholars and groups left today", () => {
  assert.match(O.groupProblem("ab", "hi", 5, 3), /name/);
  assert.match(O.groupProblem("Group", "hi", null, 3), /Check who will receive/);
  assert.match(O.groupProblem("Group", "hi", 0, 3), /No scholar matches/);
  assert.match(O.groupProblem("Group", "hi", 501, 3), /501 scholars.*500 at most/);
  assert.match(O.groupProblem("Group", "hi", 5, 0), /3 group chats today/);
  assert.match(O.groupProblem("Group", "  ", 5, 3), /first message/);
  assert.match(O.groupProblem("Group", "x".repeat(2001), 5, 3), /too long/);
  assert.equal(O.groupProblem("Group", "hi", 500, 1), "");
  assert.equal(O.groupProblem("Group", "hi", 5, null), "");
});
await test("an individual chat needs a scholar and a message", () => {
  assert.match(O.individualProblem("", "hi"), /Choose the scholar/);
  assert.match(O.individualProblem("TEST-1", " "), /Write the message/);
  assert.equal(O.individualProblem("TEST-1", "hi"), "");
});
await test("the centre lines of a thread are read in words", () => {
  assert.equal(O.systemLine("group_created"), "The group was started.");
  assert.equal(O.systemLine("removed:Ana C."), "Ana C. was removed from the group by staff.");
  assert.equal(O.systemLine("left:Ben D."), "Ben D. left the group.");
  assert.equal(O.systemLine("closed"), "The chat was closed.");
});
await test("staff screen: New chat button (full Helpdesk staff only) with the choice individual / group, and a Staff chats view", () => {
  assert.ok(page.includes("{full && <Btn small className=\"ml-auto\" onClick={() => setNewChat(true)}>") && page.includes("New chat"));
  assert.ok(page.includes("Staff chats") && page.includes("{view === \"outreach\" && full && <OutreachPanel"));
  assert.ok(page.includes("if (!full && view !== \"chats\") setView(\"chats\")"), "consultation staff stay on the chats");
  assert.ok(modal.includes("Chat as individual") && modal.includes("Chat as group"));
});
await test("the group form has the Scholars Information filters, shows the count, and asks for a confirmation before sending", () => {
  for (const k of ["Name", "Barangay", "Program", "School", "Year Level", "Scholarship Status", "Father's Name", "Mother's Name", "Email", "Age (min)", "Age (max)", "Missing / Empty Fields"]) assert.ok(modal.includes(`"${k}"`) || modal.includes(`>${k}`) || modal.includes(k), k);
  assert.ok(modal.includes("ALL_BARANGAYS") && modal.includes("FORMATION_YEAR_LEVELS") && modal.includes("EDITABLE_SCHOLARSHIP_STATUSES"));
  assert.ok(modal.includes("Check who will receive it") && modal.includes("will be in this group") && modal.includes("Send to the whole group?") && modal.includes("setPreview(null)"), "changing a filter forgets the count");
});
await test("every staff call goes to a database function (the database checks the tag and the limits again); no direct table access; no HTML injection", () => {
  const calls = [...api.matchAll(/rpc(?:<[^>]*>)?\("(hd_[a-z_]+)"/g)].map(m => m[1]);
  for (const f of ["hd_group_preview", "hd_scholar_find", "hd_group_create", "hd_individual_create", "hd_groups", "hd_group_open", "hd_group_poll", "hd_group_say", "hd_group_hide", "hd_group_remove_member", "hd_group_close"]) assert.ok(calls.includes(f), f);
  for (const f of [api, modal, panelStaff, group]) { assert.ok(!/\.from\(/.test(f)); assert.ok(!f.includes("dangerouslySetInnerHTML")); }
});
await test("every function the screens call exists in the SQL file, with the Helpdesk tag check on the staff ones", () => {
  const staff = [...api.matchAll(/rpc(?:<[^>]*>)?\("(hd_(?:group|scholar|individual)[a-z_]*)"/g)].map(m => m[1]);
  const scholar = [...chatApi.matchAll(/rpc<[^>]*>\("(chat_group[a-z_]*)"/g)].map(m => m[1]);
  for (const f of [...staff, ...scholar]) assert.ok(new RegExp(`function public\\.${f}\\(`).test(sql), f);
  for (const f of staff) { const body = sql.split(`function public.${f}(`)[1].split("$$;")[0]; assert.ok(body.includes("_hd_need_full()"), `${f} checks the Helpdesk tag`); }
});
await test("staff can hide a message, remove a member and close a chat, each with a confirmation where it matters", () => {
  assert.ok(panelStaff.includes("api.groupHide") && panelStaff.includes("Hide this message") && panelStaff.includes("Remove from the group?") && panelStaff.includes("Close this chat?") && panelStaff.includes("Open it again"));
  assert.ok(panelStaff.includes("filter_text") && panelStaff.includes("Chosen with"));
});
await test("scholar side: a Staff messages button with a dot, a list and a thread, polled every few seconds; the chat button counts both", () => {
  assert.ok(panel.includes("data-testid=\"chat-groups\"") && panel.includes("<GroupList") && panel.includes("<GroupThread"));
  assert.ok(panel.includes("const total = unread.count + groupUnread.count") && panel.includes("api.chatGroupUnread()"));
  assert.ok(panel.includes("setView(view === \"group\" ? \"groups\" : \"chat\")"), "back from a thread goes to the list");
  assert.ok(group.includes("const POLL_MS = 5000") && group.includes("api.chatGroupOpen(id)") && group.includes("api.chatGroupSend(id, v)") && group.includes("api.chatGroupLeave(id)"));
});
await test("scholars never see other scholars' ID numbers or full names in the thread, and a hidden message shows no words", () => {
  assert.ok(!/scholar_id_number/.test(group) && !/GroupMessage[^}]*scholar_id_number/.test(chatApi.split("// ── Chats that staff started")[1]));
  assert.ok(group.includes("m.hidden ? t(lang, \"groupRemoved\") : m.body"));
});
await test("every new word of the scholar chat exists in English, Filipino and Bisaya", () => {
  const keys = [...new Set([...group.matchAll(/t\(lang, "([A-Za-z]+)"/g)].map(m => m[1]).filter(k => /^(group|kind|noGroups|individual|sys)/.test(k)))];
  assert.ok(keys.length >= 12, keys.join());
  const dicts = text.split(/\n};\n/);
  for (const k of [...keys, "groupsTitle", "groupsHint", "sysGroupCreated", "sysClosed", "sysReopened", "sysRemoved", "sysLeft", "privacyGroups"]) for (let i = 0; i < 3; i++) assert.ok(new RegExp(`\\n  ${k}: `).test(dicts[i]), `${k} in dictionary ${i}`);
});
await test("the privacy notice the scholar accepts also explains group chats (fixed text in the app, so editing the FAQ Manager notice cannot remove it)", () => {
  assert.ok(panel.includes('t(lang, "privacyGroups")') && panel.indexOf("privacyGroups") > panel.indexOf("start.privacy_notice") && panel.indexOf("privacyGroups") < panel.indexOf('t(lang, "privacyOk")'));
  for (const k of ["everyone in the group can read", "first name and the first letter of your surname", "leave a group at any time"]) assert.ok(text.includes(k), k);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
