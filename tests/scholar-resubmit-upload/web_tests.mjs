// tests/scholar-resubmit-upload/web_tests.mjs — a renewed scholar whose document was opened for resubmission can upload the new file
// Run:  node tests/scholar-resubmit-upload/web_tests.mjs     (no database or browser needed)
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const panel = fs.readFileSync(path.join(root, "src/scholar/components/dashboard/RenewalPanel.tsx"), "utf8");
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { process.exitCode = 1; console.log(`  FAIL ${name}\n       ${e.message.split("\n")[0]}`); } };

test("for a renewed application the lock follows the files themselves, not the 'approved' saved at the last check (a renewed application is never checked again)", () => {
  assert.ok(panel.includes('record.stage === "renewed" ? { ...shown, satisfied: files.some(d => d.status !== "returned"), approved: files.some(d => d.status === "accepted") } : shown'));
});
test("the upload button shows for a returned (reopened) document of a renewed application and an approved file still locks it", () => {
  assert.ok(panel.includes("(editable || reopened(req.kind)) && !locked"));
  assert.ok(panel.includes('const locked = DOC_NEEDS_APPROVAL.includes(req.kind) && (req.approved || files.some(d => d.status === "accepted"))'));
});
console.log(`\n${passed} passed`);
