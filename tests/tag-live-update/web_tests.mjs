// tests/tag-live-update/web_tests.mjs — IT adds a tool tag to a staff account: the person gets a bell notice, and its arrival refreshes their menu at once (no database, no browser)
// Run:  node tests/tag-live-update/web_tests.mjs
import { build } from "esbuild";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs";
import os from "node:os";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = rel => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tag-"));
const out = path.join(tmp, "tags.mjs");
await build({ entryPoints: [path.join(root, "src/app/staffToolTags.ts")], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", alias: { "@": path.join(root, "src") } });
const T = await import(pathToFileURL(out).href);
let passed = 0, failed = 0;
const test = async (name, fn) => { try { await fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); } };

await test("one new tool: the notice names it and says it is in the menu", () => {
  const n = T.tagsAddedNotice(["scholar_helpdesk"]);
  assert.equal(n.title, "You can now use Scholar Helpdesk");
  assert.match(n.message, /IT added Scholar Helpdesk to your account\. It is now in your menu/);
});
await test("several new tools: one notice that lists them", () => {
  const n = T.tagsAddedNotice(["scholar_helpdesk", "faq_admin"]);
  assert.equal(n.title, "You have new tools");
  assert.match(n.message, /Scholar Helpdesk, FAQ Manager/); assert.match(n.message, /They are now in your menu/);
});
await test("nothing new, or a key that is not a known tool: no notice", () => {
  assert.equal(T.tagsAddedNotice([]), null);
  assert.equal(T.tagsAddedNotice(["not_a_tool"]), null);
  assert.equal(T.tagsAddedNotice(["not_a_tool", "scholar_helpdesk"]).title, "You can now use Scholar Helpdesk");
});

const app = src("src/app/App.tsx"), api = src("src/itadmin/itAdminApi.ts"), page = src("src/itadmin/StaffAccountsPage.tsx");
await test("saving tags in Staff Accounts notifies only for the tags that were ADDED (not removed or unchanged)", () => {
  assert.ok(page.includes("const before = staffTags[staffId] ?? [];") && page.includes("notifyTagsAdded(staffId, tagDraft.filter(k => !before.includes(k)))"));
  assert.ok(api.includes('type: "tag_added"') && api.includes("user_id: staffId") && api.includes("catch { /* the tags are saved"));
});
await test("the portal re-reads the person's own tags when a new tag_added notice arrives, once per notice", () => {
  assert.ok(app.includes('n.type === "tag_added" && n.userId === currentUserId && !seenTagNotices.current.has(n.id)') && app.includes("if (fresh) refreshOwnTagsRef.current();"));
});
await test("the notice is shown only to the person it is for (list, count, scoping) and has no approve/return buttons", () => {
  assert.ok(app.includes('| "faq_review" | "tag_added";'));
  assert.ok(app.includes('n.type === "faq_review" || n.type === "tag_added") && n.userId === userId'));
  assert.ok(app.includes('n.type === "faq_review" || n.type === "tag_added"\n        ? n.userId'));
  assert.ok(app.includes('n.type !== "faq_review" && n.type !== "tag_added") || n.userId === currentUser.id'));
  assert.ok(app.includes('selected.type!=="tag_added"&&getStatusForNotif'));
});

console.log(`\n${passed} passed, ${failed} failed`);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
