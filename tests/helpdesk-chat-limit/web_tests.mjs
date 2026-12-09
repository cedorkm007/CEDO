// tests/helpdesk-chat-limit/web_tests.mjs — Scholar Helpdesk: no limit of 30 new individual chats a day
// Run:  node tests/helpdesk-chat-limit/web_tests.mjs
// No database or browser needed.
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = rel => fs.readFileSync(path.join(root, rel), "utf8");
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { process.exitCode = 1; console.log(`  FAIL ${name}\n       ${e.message.split("\n")[0]}`); } };
const fix = src("supabase_migration_helpdesk_remove_individual_chat_limit.sql"), undo = src("undo_helpdesk_remove_individual_chat_limit.sql"), orig = src("supabase_migration_helpdesk_group_chats.sql");
const code = s => s.replace(/--.*$/gm, "");

test("the new SQL replaces only hd_individual_create and no longer counts the day's individual chats", () => {
  assert.equal((code(fix).match(/create or replace function/g) ?? []).length, 1);
  assert.ok(code(fix).includes("hd_individual_create") && !code(fix).includes(">= 30") && !fix.includes("individual chats today.\x27") );
});
test("everything else of starting a chat is kept: the Helpdesk tag check, the message rules, the scholar check, an open chat is continued, the scholar is told", () => {
  for (const k of ["_hd_need_full()", "Write the message.", "2000 letters at most", "That scholar was not found.", "g.kind = 'individual' and g.state = 'open'", "_hdg_add(v_id, 'staff'", "_hdg_notify(p_scholar"]) assert.ok(fix.includes(k), k);
});
test("the undo puts the limit back (the function as it was) and nothing else; the limit of 3 new groups a day is not touched", () => {
  assert.ok(code(undo).includes(">= 30") && (code(undo).match(/create or replace function/g) ?? []).length === 1);
  assert.ok(!code(fix).includes("hd_group_create") && orig.includes("3 new groups"));
});

console.log(`\n${passed} passed`);
