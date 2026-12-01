// tests/urgent-consultant-export/web_tests.mjs — the Consultant column and the export layout (4 checks, short on purpose)
// Run:  node tests/urgent-consultant-export/web_tests.mjs
// No database or browser needed.
import { build } from "esbuild";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs";
import os from "node:os";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "urgent-"));
const entry = path.join(tmp, "entry.ts");
const src = rel => path.join(root, rel).replace(/\\/g, "/");
fs.writeFileSync(entry, `export * from "${src("src/lib/bulkDailyRecords.ts")}";
export * from "${src("src/lib/surveyForm.ts")}";
export * from "${src("src/lib/surveyFormXlsx.ts")}";
export * from "${src("src/lib/surveyFormPdf.ts")}";
export { readXlsx } from "${src("src/lib/xlsxLite.ts")}";`);
const outfile = path.join(tmp, "all.cjs");
await build({ entryPoints: [entry], bundle: true, format: "cjs", platform: "node", outfile, logLevel: "error", nodePaths: [path.join(root, "node_modules")], tsconfig: path.join(root, "tsconfig.app.json") });
const M = (await import(pathToFileURL(outfile).href)).default;
let passed = 0;
const test = async (name, fn) => { try { await fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { process.exitCode = 1; console.log(`  FAIL ${name}\n       ${e.message}`); } };

await test("the template has a Consultant column and a file's Consultant column is read (also as 'Consulted By'); without one it stays empty", () => {
  assert.equal(M.BULK_TEMPLATE_HEADERS[2], "Consultant");
  assert.equal(M.BULK_TEMPLATE_HEADERS.length, M.BULK_TEMPLATE_EXAMPLE.length);
  const withIt = M.parseDailyRecordGrid([["Scholar ID Number", "Date Visited", "Consulted By"], ["S-1", "2026-09-15", " Maria Santos "]]);
  assert.equal(withIt.rows[0].input.consultant, "Maria Santos");
  assert.equal(M.parseDailyRecordGrid([["Scholar ID Number", "Date Visited"], ["S-1", "2026-09-15"]]).rows[0].input.consultant, "");
});

const activity = {
  survey: { title: "Retention study", requiresConsent: true, consentText: "Do you consent?" },
  questions: [{ id: "a", text: "1. Age Range", type: "multiple_choice", version: 1, removed: false }, { id: "b", text: "EFS1", type: "likert", version: 1, removed: false }, { id: "c", text: "EFS1", type: "likert", version: 2, removed: false }],
  responses: [{ submittedAt: "2026-09-15T06:05:09Z", email: "x@example.test", answers: { a: "18–20 years old", b: 6 } }],
};
const sheet = M.activityForm(activity);

await test("the layout is Timestamp, Email Address, the consent question, then one column per question; numbers stay numbers; Philippine time", () => {
  assert.deepEqual(sheet.headers, ["Timestamp", "Email Address", "Do you consent?", "1. Age Range", "EFS1", "EFS1 (version 2)"]);
  assert.deepEqual(sheet.rows[0], [{ date: "2026-09-15T06:05:09Z" }, "x@example.test", "Yes, I agree", "18–20 years old", 6, null]);
  assert.equal(M.manilaStamp("2026-09-15T06:05:09Z"), "9/15/2026 14:05:09");
  const mine = M.mySurveyForm({ title: "M", consentEnabled: false, questions: [{ questionId: "q", questionKey: "k", version: 1, archived: false, type: "rating", text: "Stars", orderIndex: 0 }], responses: [{ id: "1", submittedAt: "2026-09-15T06:05:09Z", consentGiven: false, answers: { q: "4" } }] }, "");
  assert.deepEqual([mine.headers, mine.rows[0][1]], [["Timestamp", "Stars"], 4]);
});

await test("the spreadsheet opens with those columns on a 'CEDO PORTAL Responses' tab, with the purple header, frozen first row and typed formulas left as text", async () => {
  const bytes = await M.buildFormXlsx({ ...sheet, rows: [...sheet.rows, [{ date: "2026-09-16T00:00:00Z" }, "=1+1", "Yes, I agree", "<b>", 3, 4]] });
  const grid = await M.readXlsx(bytes);
  assert.deepEqual(grid[0], sheet.headers);
  assert.equal(grid[1][4], "6");
  assert.equal(grid[2][1], "=1+1");
  assert.equal(grid[2][3], "<b>");
  const xml = M.formSheetXml(sheet);
  assert.ok(!xml.includes("<f>") && /state="frozen"/.test(xml) && /<autoFilter ref="A1:F2"\/>/.test(xml));
  assert.equal(M.SHEET_NAME, "CEDO PORTAL Responses");
  assert.ok(Math.abs(M.excelSerial("2026-09-15T06:05:09Z") - 46280.5869) < 0.001);
});

await test("an activity survey's export starts with Scholar ID and Scholar Name, repeated on every PDF page; without them the layout is as before", async () => {
  const named = M.activityForm({ ...activity, responses: [{ ...activity.responses[0], scholarId: "S-001", scholarName: "Cruz, Juan" }] });
  assert.deepEqual(named.headers.slice(0, 4), ["Scholar ID", "Scholar Name", "Timestamp", "Email Address"]);
  assert.deepEqual(named.rows[0].slice(0, 3), ["S-001", "Cruz, Juan", { date: "2026-09-15T06:05:09Z" }]);
  assert.deepEqual([M.pdfRepeated(named.headers), M.pdfRepeated(sheet.headers), M.pdfRepeated(["Timestamp", "Q"])], [[0, 1], [1], [0]]);
  const grid = await M.readXlsx(await M.buildFormXlsx(named));
  assert.deepEqual([grid[1][0], grid[1][1]], ["S-001", "Cruz, Juan"]);
  assert.ok(M.buildFormPdf(named).getNumberOfPages() >= 1);
});

await test("the PDF holds every column across its pages, repeats the email on each, and writes unusual punctuation plainly", () => {
  const wide = { title: "Wide – survey", headers: ["Timestamp", "Email Address", ...Array.from({ length: 48 }, (_, i) => `Statement number ${i + 1} about staying in school`)], rows: Array.from({ length: 45 }, (_, r) => [{ date: "2026-09-15T06:05:09Z" }, `s${r}@example.test`, ...Array(48).fill(5)]) };
  const widths = M.pdfWidths(wide);
  const groups = M.pdfPages(widths, [1], 297 - 16 - 9);
  assert.deepEqual(groups[0].slice(0, 3), [0, 1, 2]);
  assert.ok(groups.length > 1 && groups.every(g => g.includes(1) && g.reduce((s, c) => s + widths[c], 0) <= 297 - 16 - 9));
  assert.equal(new Set(groups.flat()).size, 50);
  assert.equal(M.pdfSafe("“Niño” – 5’s…"), "\"Niño\" - 5's...");
  const pdf = M.buildFormPdf(wide);
  assert.ok(pdf.getNumberOfPages() >= groups.length && pdf.output("arraybuffer").byteLength > 5000);
});

console.log(`${passed} passed`);
