// tests/renewal-resubmission-renewed/web_tests.mjs — "Allow resubmission" on a renewed scholar's documents (Scholar Renewal detail page) and the scholar's upload for it
// Run:  node tests/renewal-resubmission-renewed/web_tests.mjs
// No database or browser needed.
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = rel => fs.readFileSync(path.join(root, rel), "utf8");
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { process.exitCode = 1; console.log(`  FAIL ${name}\n       ${e.message}`); } };
const detail = src("src/sead/renewal/RenewalDetailView.tsx"), panel = src("src/scholar/components/dashboard/RenewalPanel.tsx");

test("the renewed scholar's page has an 'Allow resubmission' button on each submitted study plan / letter from the dean / clearance, only for a renewed application and only for the evaluator's page", () => {
  assert.ok(detail.includes('const renewedDone = r.stage === "renewed";') && detail.includes("const canReopen = canAct && renewedDone;"));
  assert.ok(/canReopen && DOC_NEEDS_APPROVAL\.includes\(d\.kind\) && \(d\.status === "accepted" \|\| d\.status === "submitted"\)/.test(detail));
  assert.ok(detail.includes("Allow resubmission</button>") && detail.includes("allowResubmission(d.id)"));
});
test("the button asks first and says the renewal is NOT reverted; nothing else is called (no revert)", () => {
  assert.ok(detail.includes("it is NOT reverted"));
  const reopenFn = detail.slice(detail.indexOf("async function reopen("), detail.indexOf("if (error) return"));
  assert.equal(/revertRenewalApplication/.test(reopenFn), false);
});
test("the new file of a renewed scholar can be approved or returned on the same page", () => {
  assert.ok(detail.includes("const reviewable = canReviewDocuments || (canAct && renewedDone);") && detail.includes('{reviewable && d.status === "submitted" && ('));
});
test("the scholar can upload only for a document that was opened (returned) on a renewed application; the old upload rules stay for everything else", () => {
  assert.ok(panel.includes('const reopened = (kind: DocKind) => record.stage === "renewed" && data.documents.some(d => d.kind === kind && d.status === "returned");'));
  assert.ok(panel.includes("(editable || reopened(req.kind)) && !locked"));
  assert.ok(panel.includes('const editableStage = !["renewed", "removed"'));
});
test("the SQL file and its undo exist", () => { for (const f of ["supabase_migration_renewal_resubmission_renewed.sql", "undo_renewal_resubmission_renewed.sql"]) assert.ok(fs.existsSync(path.join(root, f)), f); });
console.log(`\n${passed} passed`);
