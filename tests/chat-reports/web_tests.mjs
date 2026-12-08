// tests/chat-reports/web_tests.mjs — Scholar chat, Phase 4: the report screens' plain rules and wiring (no database, no browser)
// Run:  node tests/chat-reports/web_tests.mjs
import { build } from "esbuild";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs";
import os from "node:os";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = rel => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rep-"));
const out = path.join(tmp, "logic.mjs");
await build({ entryPoints: [path.join(root, "src/helpdesk/reportsLogic.ts")], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", alias: { "@": path.join(root, "src") } });
const L = await import(pathToFileURL(out).href);
let passed = 0, failed = 0;
const test = async (name, fn) => { try { await fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); } };

// ── Dates ──
await test("today is the date in the Philippines (UTC+8): late evening in UTC is already tomorrow there", () => {
  assert.equal(L.manilaToday(new Date("2026-12-04T15:59:00Z")), "2026-12-04");
  assert.equal(L.manilaToday(new Date("2026-12-04T16:00:00Z")), "2026-12-05");
});
await test("a period is the last N days up to and including today", () => {
  assert.deepEqual(L.presetRange("7", "2026-12-05"), { from: "2026-11-29", to: "2026-12-05" });
  assert.deepEqual(L.presetRange("30", "2026-12-05"), { from: "2026-11-06", to: "2026-12-05" });
  assert.deepEqual(L.presetRange("365", "2026-12-05"), { from: "2025-12-06", to: "2026-12-05" });
  assert.equal(L.addDays("2026-12-31", 1), "2027-01-01");
});
await test("a bad range is explained: missing date, reversed dates, more than a year", () => {
  assert.equal(L.rangeProblem("2026-12-01", "2026-12-05"), "");
  assert.equal(L.rangeProblem("", "2026-12-05"), "Choose both dates.");
  assert.match(L.rangeProblem("2026-12-05", "2026-12-01"), /after the last/);
  assert.match(L.rangeProblem("2025-01-01", "2026-12-05"), /one year/);
  assert.equal(L.rangeProblem("2025-12-05", "2026-12-05"), "");
});

// ── Numbers and times ──
await test("shares are whole percents, and a dash when there is nothing to divide", () => {
  assert.equal(L.pct(1, 3), "33%"); assert.equal(L.pct(2, 3), "67%"); assert.equal(L.pct(0, 5), "0%"); assert.equal(L.pct(5, 0), "–");
});
await test("a length of time reads naturally: minutes, hours, days; a dash for nothing", () => {
  assert.equal(L.minutesText(null), "–"); assert.equal(L.minutesText(undefined), "–"); assert.equal(L.minutesText(""), "–");
  assert.equal(L.minutesText(0), "under a minute"); assert.equal(L.minutesText(45), "45 min"); assert.equal(L.minutesText("45"), "45 min");
  assert.equal(L.minutesText(60), "1 h"); assert.equal(L.minutesText(125), "2 h 5 min"); assert.equal(L.minutesText(1440), "1 d"); assert.equal(L.minutesText(1560), "1 d 2 h");
  assert.equal(L.hoursText(2.5), "2 h 30 min"); assert.equal(L.hoursText(null), "–");
});
await test("bars: the biggest is full, a small value still shows, zero shows nothing", () => {
  assert.equal(L.barWidth(10, 10), 100); assert.equal(L.barWidth(1, 1000), 3); assert.equal(L.barWidth(0, 10), 0); assert.equal(L.barWidth(5, 0), 0);
});
await test("a day is written short; the reasons have words, and an unknown reason is shown as it is", () => {
  assert.equal(L.dayLabel("2026-12-05"), "5 Dec");
  for (const k of ["no_match", "asked", "button", "not_helpful", "no_other", "topic", "urgent", "unknown"]) assert.ok(L.reasonLabel(k).length > 10, k);
  assert.equal(L.reasonLabel("something_new"), "something_new");
});
await test("the Turn into FAQ box checks the question and answer the way the database does", () => {
  assert.match(L.draftProblem("", "A"), /question/); assert.match(L.draftProblem("Q", "  "), /answer/);
  assert.match(L.draftProblem("x".repeat(301), "A"), /too long/); assert.match(L.draftProblem("Q", "x".repeat(4001)), /too long/);
  assert.equal(L.draftProblem("Q?", "A."), "");
});

// ── The Excel files ──
const hd = {
  from: "2026-11-06", to: "2026-12-05", started: 10, answered_by_faq: 5, sent_to_staff: 4, left_without_answer: 1,
  per_day: [{ day: "2026-12-05", started: 3, forwarded: 1 }], forwarded: 4,
  reasons: [{ reason: "no_match", n: 3 }, { reason: "urgent", n: 1 }], categories: [{ category: "Data Corrections", n: 4 }],
  reply: { answered: 3, not_answered_yet: 1, average_min: 50, median_min: 45, slowest_tenth_min: 120, within_a_day: 3 },
  urgent: { chats: 1, median_min: 10 }, resolved: { chats: 2, median_hours: 5.5 }, reopened: 1,
  now: { waiting_staff: 0, assigned: 1, waiting_scholar: 1, urgent_open: 0, oldest_waiting_min: null }, per_person_allowed: true,
};
const cells = rows => rows.flat().map(c => (c && typeof c === "object" ? c.value : c));
await test("the Helpdesk sheet has the numbers in plain words, the per-person table only when it is given", () => {
  const plain = cells(L.helpdeskSheetRows(hd, null));
  assert.ok(plain.includes("Scholar Helpdesk report") && plain.includes("50%") && plain.includes("45 min") && plain.includes("No FAQ matched the question") && plain.includes("5 h 30 min"));
  assert.ok(!plain.includes("Per person (IT administrator only)"));
  const withPeople = cells(L.helpdeskSheetRows(hd, [{ staff_id: "x", name: "Ana Cruz", replies: 4, chats_answered: 3, first_replies: 2, median_first_reply_min: 30, resolved: 1, handed_out: 0, handed_in: 1 }]));
  assert.ok(withPeople.includes("Per person (IT administrator only)") && withPeople.includes("Ana Cruz") && withPeople.includes("30 min"));
});
await test("the FAQ sheet lists the questions, the not-helpful FAQs, what is shown most and the topics", () => {
  const c = cells(L.faqSheetRows({ from: "2026-11-06", to: "2026-12-05", unanswered: [{ query: "scholarship money", times: 4, last_day: "2026-12-04" }], not_helpful: [{ id: "1", question: "How do I renew?", status: "published", topic: "Renewal", no: 3, yes: 1 }],
    top_faqs: [{ id: "1", question: "How do I renew?", status: "published", shown: 9 }], top_topics: [{ name: "Renewal", opened: 7 }], overdue: 2, review_months: 6, drafts_new: 1 }));
  assert.ok(c.includes("FAQ report") && c.includes("scholarship money") && c.includes("How do I renew?") && c.includes("Renewal") && c.includes(9) && c.includes(7));
});

// ── Wiring ──
const helpApi = src("src/helpdesk/helpdeskApi.ts"), faqApi = src("src/faqmanager/faqApi.ts");
const hdPage = src("src/helpdesk/HelpdeskPage.tsx"), view = src("src/helpdesk/components/ChatView.tsx"), hdRep = src("src/helpdesk/components/ReportsPanel.tsx");
const faqPage = src("src/faqmanager/FaqManagerPage.tsx"), faqRep = src("src/faqmanager/components/ReportsPanel.tsx"), faqList = src("src/faqmanager/components/FaqListPanel.tsx");
await test("every new call goes to a database function that checks the tag again; no direct table access", () => {
  for (const fn of ["hd_report", "hd_report_staff", "hd_draft_faq"]) assert.ok(helpApi.includes(`"${fn}"`), fn);
  for (const fn of ["faq_admin_report", "faq_admin_drafts", "faq_admin_draft_use", "faq_admin_draft_dismiss"]) assert.ok(faqApi.includes(`"${fn}"`), fn);
  for (const s of [hdPage, view, hdRep, faqRep]) assert.ok(!/\.from\(/.test(s) && !s.includes("dangerouslySetInnerHTML"));
});
await test("the Helpdesk has a Reports view for Helpdesk staff only, and the per-person table only when the database allows it", () => {
  assert.ok(hdPage.includes('view === "reports" && full && <ReportsPanel />') && hdPage.includes("Reports") && hdPage.includes("views={full ? VIEWS : undefined}"));
  assert.ok(hdRep.includes("rep.per_person_allowed") && hdRep.includes("only you, the IT administrator, can see this") && hdRep.includes("api.reportStaff("));
});
await test("a chat has a Turn into FAQ button (Helpdesk staff) with a box that says what is taken out", () => {
  assert.ok(view.includes("Turn into FAQ") && view.includes("{full && <Btn small kind=\"ghost\" onClick={() => setBox(\"faq\")}>") && view.includes("taken out automatically") && view.includes("api.draftFaq("));
});
await test("the FAQ Manager has a Reports tab, a jump to the FAQs that need a review, and requests it can turn into DRAFT FAQs", () => {
  assert.ok(faqPage.includes('key: "reports"') && faqPage.includes("onShowOverdue") && faqPage.includes("initialReview={startReview}") && faqList.includes("initialReview"));
  assert.ok(faqRep.includes("Make a draft FAQ") && faqRep.includes("never publishes it") && faqRep.includes("api.draftUse(") && faqRep.includes("api.draftDismiss(") && faqRep.includes("not been reviewed for"));
});

console.log(`\n${passed} passed, ${failed} failed`);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
