// tests/faq-review-reminder/web_tests.mjs — the bell reminder for FAQs that need a review: how the portal asks for it and shows it (no database, no browser)
// Run:  node tests/faq-review-reminder/web_tests.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = rel => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");
let passed = 0, failed = 0;
const test = async (name, fn) => { try { await fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); } };
const app = src("src/app/App.tsx"), api = src("src/faqmanager/faqApi.ts");

await test("the portal asks the database function (which checks the FAQ tag itself), only for FAQ editors, once per browser session", () => {
  assert.ok(api.includes('rpc<number>("faq_review_remind")'));
  assert.ok(app.includes("canUseFaqManager(currentUser) ? currentUser.id : null") && app.includes("sessionStorage.getItem(key)") && app.includes("void reviewRemind()"));
});
await test("the new notice type is known everywhere a bell notice is listed, counted and opened", () => {
  assert.ok(app.includes('| "helpdesk" | "faq_review" | "tag_added";'));
  assert.ok(app.includes('n.type === "helpdesk" || n.type === "faq_review" || n.type === "tag_added") && n.userId === userId'), "my notifications list");
  assert.ok(app.includes('n.type === "helpdesk" || n.type === "faq_review" || n.type === "tag_added"\n        ? n.userId'), "unread count: addressed to one person");
  assert.ok(app.includes('n.type !== "helpdesk" && n.type !== "faq_review" && n.type !== "tag_added") || n.userId === currentUser.id'), "not shown to other people");
});
await test("the notice has a button that opens the FAQ Manager (only for someone who may open it), in the list and in the detail view, and no approve/return buttons", () => {
  assert.equal(app.split('canOpen("faqManager")').length - 1, 2);
  assert.equal(app.split("Open FAQ Manager").length - 1, 2);
  assert.ok(!/selected\.type!=="helpdesk"&&getStatusForNotif/.test(app) && app.includes('selected.type!=="faq_review"&&selected.type!=="tag_added"&&getStatusForNotif'));
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
