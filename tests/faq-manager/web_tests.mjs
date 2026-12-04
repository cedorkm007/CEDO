// tests/faq-manager/web_tests.mjs — the FAQ Manager's screens and plain rules (no database, no browser)
// Run:  node tests/faq-manager/web_tests.mjs
import { build } from "esbuild";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs";
import os from "node:os";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = rel => fs.readFileSync(path.join(root, rel), "utf8");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "faq-"));
const bundle = async (entry, out) => { const f = path.join(tmp, out); await build({ entryPoints: [path.join(root, entry)], bundle: true, format: "esm", platform: "node", outfile: f, logLevel: "error", alias: { "@": path.join(root, "src") } }); return import(pathToFileURL(f).href); };
let passed = 0, failed = 0;
const test = async (name, fn) => { try { await fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); } };

const L = await bundle("src/faqmanager/faqLogic.ts", "logic.mjs");
const X = await bundle("src/lib/xlsxLite.ts", "xlsx.mjs");
const app = src("src/app/App.tsx"), side = src("src/app/components/Sidebar.tsx"), tags = src("src/app/staffToolTags.ts");
const page = src("src/faqmanager/FaqManagerPage.tsx"), ui = src("src/faqmanager/components/faqUi.tsx"), api = src("src/faqmanager/faqApi.ts");

// ── Access ──
await test("the tag 'faq_admin' is in the list the administrator hands out, with a description saying it cannot see conversations", () => {
  assert.ok(tags.includes('key: "faq_admin"') && tags.includes('label: "FAQ Manager"') && /Cannot see any scholar's conversation/.test(tags));
  assert.equal(L.FAQ_TAG, "faq_admin");
});
await test("only an account with the tag can open it: the page check, the render and the sidebar all use the same rule", () => {
  assert.ok(L.canUseFaqManager({ tags: ["faq_admin"] }) && !L.canUseFaqManager({ tags: ["scholar_counseling"] }) && !L.canUseFaqManager({ tags: [] }));
  assert.ok(app.includes('case "faqManager": return canUseFaqManager(user);') && app.includes('canUseFaqManager(currentUser) && ('));
  assert.ok(side.includes("canUseFaqManager(user) && (") && side.includes("|| canUseFaqManager(user)") && side.includes('setPage("faqManager")'));
  assert.ok(app.includes('| "faqManager";') && app.includes('"storageTool", "faqManager"]'));
});
await test("the screen has its seven tabs and every call goes to a function of the database that checks the tag", () => {
  for (const t of ["FAQs", "Topics", "Test the search", "Import / Export", "Settings", "Word lists", "Activity"]) assert.ok(page.includes(`label: "${t}"`), t);
  const calls = [...api.matchAll(/rpc(?:<[^>]*>)?\("(faq_admin_[a-z_]+)"/g)].map(m => m[1]);
  assert.ok(calls.length >= 20 && calls.every(c => c.startsWith("faq_admin_")), calls.join());
  assert.ok(!/\.from\(/.test(api), "no direct table access");
});

// ── Keywords ──
await test("keywords are split on commas / lines / semicolons, lower-cased, trimmed, without repeats", () => {
  assert.deepEqual(L.parseKeywords("Renew, i-renew\npag-renew;  RENEW ,, magrenew "), ["renew", "i-renew", "pag-renew", "magrenew"]);
  assert.deepEqual(L.parseKeywords("  "), []);
  assert.deepEqual(L.parseKeywords("x".repeat(61) + ", ok"), ["ok"]);
  assert.equal(L.keywordsText(["a", "b"]), "a, b");
});

// ── Showing an answer ──
await test("an answer shows bold, paragraphs and lists, and nothing else: HTML stays as plain text", () => {
  const blocks = L.parseAnswer("Open **Renewal** now.\nThen wait.\n\n- Check grades\n- Send **documents**\n\n<script>alert(1)</script>");
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0].kind, "p"); assert.deepEqual(blocks[0].inline.map(i => [i.bold, i.text]), [[false, "Open "], [true, "Renewal"], [false, " now.\nThen wait."]]);
  assert.equal(blocks[1].kind, "ul"); assert.equal(blocks[1].items.length, 2); assert.equal(blocks[1].items[1][1].bold, true);
  assert.equal(blocks[2].inline[0].text, "<script>alert(1)</script>");   // text, never HTML
  assert.ok(!/dangerouslySetInnerHTML|innerHTML/.test(ui) && !/dangerouslySetInnerHTML|innerHTML/.test(src("src/faqmanager/components/FaqEditor.tsx")));
});
await test("a lone ** does not turn the rest of the answer bold", () => {
  const b = L.parseAnswer("Price is ** unknown");
  assert.deepEqual(b[0].inline.map(i => i.bold), [false, false]);
  assert.equal(b[0].inline.map(i => i.text).join(""), "Price is ** unknown");
  assert.deepEqual(L.parseAnswer("   \n\n"), []);
});

// ── One FAQ ──
await test("a FAQ is checked before it is sent: question, link, button words, and what publishing needs", () => {
  const d = { ...L.emptyDraft("t1"), question: "How?", answer: "Like this." };
  assert.equal(L.draftProblem(d), "");
  assert.match(L.draftProblem({ ...d, question: " " }), /question/i);
  assert.match(L.draftProblem({ ...d, link_url: "http://x.com", link_label: "Open" }), /https/);
  assert.match(L.draftProblem({ ...d, link_url: "https://x.com" }), /link button/);
  assert.match(L.draftProblem({ ...d, action_page: "renewal" }), /button/);
  assert.match(L.draftProblem({ ...d, status: "published", topic_id: "" }), /topic/i);
  assert.match(L.draftProblem({ ...d, status: "published", answer: "" }), /answer/i);
  assert.equal(L.draftProblem({ ...d, status: "draft", answer: "" }), "");
});
await test("what is sent to the database has clean keywords, no button words without a button, and empty ids as null", () => {
  const p = L.draftPayload({ ...L.emptyDraft(""), question: "  Q ", keywords: "A, a, B", action_label: "stray", link_label: "stray2" });
  assert.equal(p.id, null); assert.equal(p.topic_id, null); assert.equal(p.question, "Q"); assert.deepEqual(p.keywords, ["a", "b"]);
  assert.equal(p.action_label, ""); assert.equal(p.link_label, ""); assert.equal(p.form_material_id, null);
});
await test("the portal pages offered are exactly the ones the database accepts", () => {
  const sql = fs.readFileSync(path.join(root, "supabase_migration_faq_manager.sql"), "utf8");
  const allowed = /v_page not in \(([^)]*)\)/.exec(sql)[1].split(",").map(s => s.trim().replace(/'/g, "")).filter(Boolean);
  assert.deepEqual(L.PORTAL_PAGES.map(p => p.key).sort(), allowed.sort());
});

// ── Topics ──
await test("topics are listed 'Main › Sub' and can be moved one place at a time", () => {
  const T = (id, parent_id, name) => ({ id, parent_id, name, name_fil: "", name_ceb: "", icon: "", sort_order: 0, hidden: false, needs_staff: false, faq_count: 0, published_count: 0, child_count: 0 });
  const topics = [T("a", null, "Renewal"), T("a1", "a", "How to apply"), T("b", null, "Grades")];
  assert.deepEqual(L.topicChoices(topics).map(c => c.label), ["Renewal", "Renewal › How to apply", "Grades"]);
  assert.deepEqual(L.mainTopics(topics).map(t => t.id), ["a", "b"]); assert.deepEqual(L.subTopics(topics, "a").map(t => t.id), ["a1"]);
  assert.deepEqual(L.moveId(["a", "b", "c"], "b", -1), ["b", "a", "c"]);
  const same = ["a", "b"]; assert.equal(L.moveId(same, "a", -1), same); assert.equal(L.moveId(same, "b", 1), same); assert.equal(L.moveId(same, "zz", 1), same);
});

// ── Files ──
await test("a file is read by its headings in any order; empty rows are skipped; bad files say why", () => {
  const grid = [["Question", "Topic", "Keywords", "Answer", "Question (Filipino)", "Something else"], ["How?", "Renewal", "a, b", "Like **this**", "Paano?", "x"], ["", "", "", "", "", ""], ["Second", "Grades", "", "", "", ""]];
  const r = L.readFaqFile(grid);
  assert.equal(r.problem, ""); assert.equal(r.rows.length, 2);
  assert.equal(r.rows[0].line, 2); assert.equal(r.rows[1].line, 4);
  assert.equal(r.rows[0].data.question_fil, "Paano?"); assert.equal(r.rows[0].data.keywords, "a, b");
  assert.match(L.readFaqFile([]).problem, /empty/); assert.match(L.readFaqFile([["Name", "Age"], ["x", "1"]]).problem, /Question/); assert.match(L.readFaqFile([["Question"]]).problem, /no rows/);
  assert.match(L.readFaqFile([["Question"], ...Array.from({ length: 501 }, (_, i) => ["Q" + i])]).problem, /500/);
});
await test("the file's headings are the ones the export writes and the import reads (a round trip through a real .xlsx keeps line breaks and accents)", async () => {
  const faq = { id: "11111111-1111-1111-1111-111111111111", topic: "Renewal", subtopic: "", question: "Paano ako magre-renew?", answer: "Open **Renewal**.\n- one\n- two", question_fil: "Paano?", answer_fil: "", question_ceb: "Unsaon?", answer_ceb: "Mao ni — ñ", keywords: "renew, i-renew", status: "published", action_page: "renewal", action_label: "Open Renewal", link_url: "", link_label: "" };
  const bytes = await X.buildXlsx({ name: "FAQs", rows: [L.FAQ_FILE_HEADERS.map(h => ({ value: h, style: "header" })), L.exportCells(faq).map(v => ({ value: v, style: "box" }))] });
  const grid = await X.readXlsx(bytes);
  const r = L.readFaqFile(grid);
  assert.equal(r.problem, ""); assert.equal(r.rows.length, 1);
  assert.deepEqual(r.rows[0].data, { ...faq });
  assert.equal(L.TEMPLATE_EXAMPLE.length, L.FAQ_FILE_HEADERS.length);
});

// ── Settings ──
await test("the settings are checked the way the database checks them", () => {
  const ok = { office_days: [1, 2, 3, 4, 5], open_time: "08:00", close_time: "17:00", holidays: [{ date: "2026-12-25", label: "Christmas" }], reply_time_text: "within 1 working day", reopen_days: 7, retention_months: 12, review_months: 6, per_minute: 15, per_day: 300, min_score: 0.45, greeting: "", urgent_message: "", privacy_notice: "Kept {months} months.", updated_at: "", updated_by: null };
  assert.equal(L.settingsProblem(ok), "");
  assert.match(L.settingsProblem({ ...ok, office_days: [] }), /office day/i);
  assert.match(L.settingsProblem({ ...ok, open_time: "17:00", close_time: "08:00" }), /closing/i);
  assert.match(L.settingsProblem({ ...ok, holidays: [{ date: "", label: "x" }] }), /date/i);
  assert.match(L.settingsProblem({ ...ok, holidays: [{ date: "2026-12-25", label: "a" }, { date: "2026-12-25", label: "b" }] }), /twice/i);
  assert.match(L.settingsProblem({ ...ok, min_score: 5 }), /0\.2/); assert.match(L.settingsProblem({ ...ok, per_day: 5 }), /20/); assert.match(L.settingsProblem({ ...ok, reopen_days: NaN }), /reopened/);
  assert.match(L.settingsProblem({ ...ok, privacy_notice: "no marker" }), /\{months\}/);
  assert.equal(L.privacyPreview(ok), "Kept 12 months.");
});
await test("a word list becomes a clean list", () => {
  assert.deepEqual(L.parseWordList("The, an\nIS,, the "), ["the", "an", "is"]);
});

console.log(`\n${passed} passed, ${failed} failed`);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
