// tests/chat-reports/db_tests.mjs — Scholar chat, Phase 4: the reports and "Turn into FAQ" (supabase_migration_chat_reports.sql)
// Run:  node tests/chat-reports/db_tests.mjs
import { buildDb } from "../../localdemo/build.mjs";
import { seedDb, seedId } from "../../localdemo/seed.mjs";
import fs from "node:fs";

let passed = 0, failed = 0;
const check = (name, ok, extra = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const { db } = await buildDb({ dataDir: "memory://", writeReport: false });
await seedDb(db);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const read = f => fs.readFileSync(f, "utf8");
const FILE = "supabase_migration_chat_reports.sql", UNDO = "undo_chat_reports.sql";
async function as(uid, fn, role = "authenticated") {
  return db.transaction(async tx => {
    await tx.exec(`set local role ${role}`);
    await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', $2, true), set_config('request.jwt.claims', $3, true)", [uid ?? "", role, JSON.stringify(uid ? { sub: uid, role } : { role })]);
    return fn(tx);
  });
}
const attempt = async (uid, sql, params = [], role = "authenticated") => { try { return { ok: true, rows: await as(uid, async tx => (await tx.query(sql, params)).rows, role) }; } catch (e) { return { ok: false, msg: String(e.message ?? e) }; } };
const call = async (uid, fn, ...args) => {
  const marks = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await attempt(uid, `select public.${fn}(${marks}) r`, args.map(a => (a !== null && typeof a === "object") ? JSON.stringify(a) : a));
  return r.ok ? { ok: true, r: r.rows[0].r } : r;
};
await db.exec(read(FILE)); await db.exec(read(FILE));      // twice: safe

const HA = seedId("staff:demo.helpdesk"), HB = seedId("staff:demo.helpdesk2"), CONS = seedId("staff:demo.counselor"), IT = seedId("staff:it.admin1"), FAQ = seedId("staff:demo.faq"), PLAIN = seedId("staff:demo.plain");
const S1 = seedId("scholar:1"), S2 = seedId("scholar:2");
const sch1 = (await q("select first_name, last_name, scholar_id_number from scholars where id = $1", [S1]))[0];
const admin = (fn, ...a) => call(FAQ, fn, ...a);
await admin("faq_admin_save_settings", { ...(await admin("faq_admin_settings")).r, per_minute: 60 });
await call(S1, "chat_set_prefs", "en", true); await call(S2, "chat_set_prefs", "en", true);

// ── the FAQs and the chats the reports will count ──
const topics = (await admin("faq_admin_topics")).r;
const renewal = topics.find(t => t.name === "Renewal");
const mk = async o => (await admin("faq_admin_save_item", { question: "", answer: "", keywords: [], status: "published", ...o })).r;
const f1 = await mk({ topic_id: renewal.id, question: "How do I renew my scholarship?", answer: "Open Renewal and press Apply.", keywords: ["renew", "renewal"] });
const f2 = await mk({ topic_id: renewal.id, question: "What documents do I need for renewal?", answer: "The system tells you after you apply.", keywords: ["documents", "requirements"] });
await q("update faq_items set last_reviewed_at = now() - interval '2 years' where id = $1", [f2]);   // not reviewed for a long time

// A: S1 opens the Renewal topic and a FAQ, then says "No"
const cA = (await call(S1, "chat_new")).r;
await call(S1, "chat_pick_topic", cA, renewal.id, "en");
const pickA = (await call(S1, "chat_pick_faq", cA, f1, "en")).r;
await call(S1, "chat_feedback", cA, pickA.messages[1].id, false, "en");
// B: S2 types a question, the FAQ answers, "Yes"
const cB = (await call(S2, "chat_new")).r;
const typedB = (await call(S2, "chat_send", cB, "how do I renew", "en")).r;
await call(S2, "chat_feedback", cB, typedB.messages[1].id, true, "en");
// H: S1 asks about documents, "No"
const cH = (await call(S1, "chat_new")).r;
const typedH = (await call(S1, "chat_send", cH, "what documents are required", "en")).r;
await call(S1, "chat_feedback", cH, typedH.messages[1].id, false, "en");
// C: S1 types something nobody answered, then asks for staff (forwarded, answered by HA, resolved)
const cC = (await call(S1, "chat_new")).r;
await call(S1, "chat_send", cC, "zzqx blorp", "en");
await call(S1, "chat_handover", cC, "Data Corrections", "My surname is misspelled and my number is 09171234567.");
// G: S2 types the same nonsense and leaves
const cG = (await call(S2, "chat_new")).r;
await call(S2, "chat_send", cG, "zzqx blorp", "en");
// D: S2 writes urgent words (forwarded as URGENT, answered by HB)
const cD = (await call(S2, "chat_new")).r;
await call(S2, "chat_send", cD, "gusto kong mamatay", "fil");
// E: S1 presses the staff button at once (forwarded, then handed from HA to HB, not answered)
const cE = (await call(S1, "chat_new")).r;
await call(S1, "chat_handover", cE, "Harassment", "Someone keeps bothering me.");
// F: an empty chat that nobody wrote in
await call(S2, "chat_new");

await call(HA, "hd_claim", cC); await call(HA, "hd_reply", cC, "Hello! Please bring a copy of your birth certificate to the office.");
await call(HA, "hd_resolve", cC);
await call(HB, "hd_claim", cD); await call(HB, "hd_reply", cD, "We are here. Please call 1553 now.");
await call(HA, "hd_claim", cE); await call(HA, "hd_transfer", cE, HB, "Please look at this one, I am off tomorrow.");
// fixed times so that the answer times are known: C answered after 30 minutes, D after 60 minutes
await q("update helpdesk_conversations set forwarded_at = now() - interval '90 minutes', first_staff_reply_at = now() - interval '60 minutes' where id = $1", [cC]);
await q("update helpdesk_conversations set forwarded_at = now() - interval '120 minutes', first_staff_reply_at = now() - interval '60 minutes' where id = $1", [cD]);

// 1. who may read what
check("1 the tables and functions are closed to the wrong people", !(await attempt(HA, "select * from faq_draft_requests")).ok && !(await attempt(FAQ, "insert into faq_draft_requests(question) values ('x')")).ok && !(await attempt(null, "select public.hd_report(null, null)", [], "anon")).ok);
check("1b the Helpdesk report is for Helpdesk staff (and IT); not for FAQ staff, consultation staff, plain staff or scholars",
  (await call(HA, "hd_report", null, null)).ok && (await call(IT, "hd_report", null, null)).ok && !(await call(FAQ, "hd_report", null, null)).ok && !(await call(CONS, "hd_report", null, null)).ok && !(await call(PLAIN, "hd_report", null, null)).ok && !(await call(S1, "hd_report", null, null)).ok);
check("1c the FAQ report is for FAQ Manager staff only", (await call(FAQ, "faq_admin_report", null, null)).ok && !(await call(HA, "faq_admin_report", null, null)).ok && !(await call(IT, "faq_admin_report", null, null)).ok && !(await call(S1, "faq_admin_report", null, null)).ok);
check("1d per-person numbers are for the IT administrator account ONLY (not even Helpdesk staff)", (await call(IT, "hd_report_staff", null, null)).ok && !(await call(HA, "hd_report_staff", null, null)).ok && !(await call(HB, "hd_report_staff", null, null)).ok && !(await call(FAQ, "hd_report_staff", null, null)).ok);
check("1e the Helpdesk report tells the screen whether per-person numbers may be asked for", (await call(HA, "hd_report", null, null)).r.per_person_allowed === false && (await call(IT, "hd_report", null, null)).r.per_person_allowed === true);

// 2. the Helpdesk's team report
const rep = (await call(HA, "hd_report", null, null)).r;
check("2 chats started: the empty chat is not counted", rep.started === 7, JSON.stringify(rep));
check("2b answered by the FAQs alone (shown a FAQ, never sent to staff), sent to staff, and left without an answer add up", rep.answered_by_faq === 3 && rep.sent_to_staff === 3 && rep.left_without_answer === 1 && rep.answered_by_faq + rep.sent_to_staff + rep.left_without_answer === rep.started, JSON.stringify(rep));
check("2c chats per day add up to the same numbers", rep.per_day.reduce((a, d) => a + d.started, 0) === rep.started && rep.per_day.reduce((a, d) => a + d.forwarded, 0) === rep.forwarded && rep.per_day.length === 30);
const reason = Object.fromEntries(rep.reasons.map(x => [x.reason, x.n]));
check("2d why chats were sent to staff: nothing found, urgent words, the button", rep.forwarded === 3 && reason.no_match === 1 && reason.urgent === 1 && reason.button === 1, JSON.stringify(rep.reasons));
const cat = Object.fromEntries(rep.categories.map(x => [x.category, x.n]));
check("2e the categories the scholars chose", cat["Data Corrections"] === 1 && cat["Harassment"] === 1 && cat["Urgent concern"] === 1, JSON.stringify(rep.categories));
check("2f how fast staff answered: two answered, one waiting; the middle time is 45 minutes, the average too, both within a day", rep.reply.answered === 2 && rep.reply.not_answered_yet === 1 && Number(rep.reply.median_min) === 45 && Number(rep.reply.average_min) === 45 && rep.reply.within_a_day === 2, JSON.stringify(rep.reply));
check("2g urgent chats have their own numbers", rep.urgent.chats === 1 && Number(rep.urgent.median_min) === 60, JSON.stringify(rep.urgent));
check("2h resolved chats and re-opened chats", rep.resolved.chats === 1 && Number(rep.reopened) === 0, JSON.stringify(rep.resolved));
check("2i where things stand now: the urgent chat is still open, one chat is with a staff member, one waits for the scholar, nobody waits for a first answer",
  rep.now.urgent_open === 1 && rep.now.assigned === 1 && rep.now.waiting_scholar === 1 && rep.now.waiting_staff === 0 && rep.now.oldest_waiting_min === null, JSON.stringify(rep.now));
check("2j the report holds no scholar name, ID or message text", !JSON.stringify(rep).includes(sch1.scholar_id_number) && !JSON.stringify(rep).includes(sch1.last_name) && !/birth certificate|bothering|blorp/.test(JSON.stringify(rep)));

// 3. date ranges
const wide = (await call(HA, "hd_report", "2000-01-01", null)).r;
const rev = (await call(HA, "hd_report", "2099-01-02", "2099-01-01")).r;
const day = (await call(HA, "hd_report", new Date().toISOString().slice(0, 10), new Date().toISOString().slice(0, 10))).r;
check("3 a range of many years is cut to one year; a reversed range is turned around; a day with nothing gives zeros", wide.per_day.length === 366 && rev.from === "2099-01-01" && rev.to === "2099-01-02" && rev.started === 0 && rev.reply.answered === 0 && Array.isArray(rev.per_day) && rev.per_day.length === 2 && day.started >= 0);

// 4. per person (IT only)
const people = (await call(IT, "hd_report_staff", null, null)).r.people;
const pa = people.find(p => p.staff_id === HA), pb = people.find(p => p.staff_id === HB);
check("4 per person: replies, first answers, resolved and hand-overs are counted for each staff member", pa && pb && pa.replies === 1 && pa.first_replies === 1 && pa.resolved === 1 && pa.handed_out === 1 && pa.handed_in === 0 && pb.replies === 1 && pb.first_replies === 1 && pb.handed_in === 1 && pb.handed_out === 0, JSON.stringify(people));
check("4b the people are named and nobody else appears", people.length === 2 && /Helpdesk/.test(pa.name) && !JSON.stringify(people).includes(sch1.scholar_id_number));

// 5. the FAQ Manager's report
const fr = (await call(FAQ, "faq_admin_report", null, null)).r;
check("5 questions that found no answer: the typed words, counted together (cleaned of numbers)", fr.unanswered.length >= 1 && fr.unanswered[0].query === "zzqx blorp" && fr.unanswered[0].times === 2, JSON.stringify(fr.unanswered));
check("5b FAQs that were marked not helpful: the one with only 'No' first, with both counts", fr.not_helpful.length === 2 && fr.not_helpful[0].id === f2 && fr.not_helpful[0].no === 1 && fr.not_helpful[0].yes === 0 && fr.not_helpful[1].id === f1 && fr.not_helpful[1].no === 1 && fr.not_helpful[1].yes === 1, JSON.stringify(fr.not_helpful));
check("5c the FAQs shown most and the topics opened most", fr.top_faqs[0].id === f1 && fr.top_faqs[0].shown === 2 && fr.top_faqs.some(x => x.id === f2 && x.shown === 1) && fr.top_topics[0].name === "Renewal" && fr.top_topics[0].opened === 1, JSON.stringify([fr.top_faqs, fr.top_topics]));
check("5d the FAQs that need a review and the new requests are counted", fr.overdue === 1 && fr.review_months >= 1 && fr.drafts_new === 0);
check("5e the FAQ report holds no conversation: no scholar, no chat id, no staff name", !JSON.stringify(fr).includes(sch1.scholar_id_number) && !JSON.stringify(fr).includes(cA) && !JSON.stringify(fr).includes("birth certificate"));

// 6. Turn into FAQ
const dirty = `Hello ${sch1.first_name}, ${sch1.last_name} here: bring your birth certificate. Call 09171234567 or write maria.santos@example.com`;
const d1 = await call(HA, "hd_draft_faq", cC, `What do I do when my surname is wrong, says ${sch1.first_name}?`, dirty);
check("6 the request is saved without the scholar's name, e-mail address or numbers", d1.ok && !d1.r.question.toLowerCase().includes(sch1.first_name.toLowerCase().split(" ")[0]) && !d1.r.answer.includes(sch1.last_name) && !/\d{4,}/.test(d1.r.answer) && !/@/.test(d1.r.answer) &&
  d1.r.answer.includes("[number]") && d1.r.answer.includes("[email]") && d1.r.answer.includes("[name]") && d1.r.answer.includes("bring your birth certificate"), JSON.stringify(d1));
check("6b the saved row has no link to the chat or the scholar", (await q("select column_name from information_schema.columns where table_name = 'faq_draft_requests'")).every(c => !/conversation|scholar/.test(c.column_name)) &&
  (await q("select category from faq_draft_requests where id = $1", [d1.r.id]))[0].category === "Data Corrections");
check("6c only Helpdesk staff may send one, and only for a chat they may open; empty or too long texts are refused",
  !(await call(CONS, "hd_draft_faq", cD, "Q?", "A.")).ok && !(await call(FAQ, "hd_draft_faq", cC, "Q?", "A.")).ok && !(await call(S1, "hd_draft_faq", cC, "Q?", "A.")).ok &&
  !(await call(HA, "hd_draft_faq", cA, "Q?", "A.")).ok && !(await call(HA, "hd_draft_faq", cC, "  ", "A.")).ok && !(await call(HA, "hd_draft_faq", cC, "Q?", " ")).ok && !(await call(HA, "hd_draft_faq", cC, "x".repeat(401), "A.")).ok && !(await call(HA, "hd_draft_faq", cC, "Q?", "x".repeat(5001))).ok);
const dr = (await call(FAQ, "faq_admin_drafts", "new")).r;
check("6d the FAQ Manager sees the request with the staff member's name, never a chat", dr.length === 1 && dr[0].id === d1.r.id && dr[0].status === "new" && /Helpdesk/.test(dr[0].by) && !JSON.stringify(dr).includes(cC) && !(await call(HA, "faq_admin_drafts", "new")).ok && !(await call(PLAIN, "faq_admin_drafts", "new")).ok && !(await call(FAQ, "faq_admin_drafts", "everything")).ok);
check("6e the new-request count appears in the FAQ report", (await call(FAQ, "faq_admin_report", null, null)).r.drafts_new === 1);
const used = await call(FAQ, "faq_admin_draft_use", d1.r.id);
const item = (await q("select status, question, last_reviewed_at, topic_id from faq_items where id = $1", [used.r]))[0];
check("6f using it makes a DRAFT FAQ (never published, not counted as reviewed), and the request is marked used", used.ok && item.status === "draft" && item.question === d1.r.question && item.last_reviewed_at === null &&
  (await call(FAQ, "faq_admin_drafts", "used")).r[0].faq_item_id === used.r && (await call(FAQ, "faq_admin_drafts", "new")).r.length === 0);
check("6g using it twice gives the same FAQ and makes no second one", (await call(FAQ, "faq_admin_draft_use", d1.r.id)).r === used.r && (await q("select count(*)::int n from faq_items where question = $1", [item.question]))[0].n === 1);
const d2 = await call(HB, "hd_draft_faq", cD, "What do I do in an emergency?", "Call the NCMH Crisis Hotline 1553 or 911.");
check("6h a second request can be dismissed once, and only by the FAQ Manager", d2.ok && !(await call(HA, "faq_admin_draft_dismiss", d2.r.id)).ok && (await call(FAQ, "faq_admin_draft_dismiss", d2.r.id)).ok && !(await call(FAQ, "faq_admin_draft_dismiss", d2.r.id)).ok && !(await call(FAQ, "faq_admin_draft_dismiss", d1.r.id)).ok &&
  (await call(FAQ, "faq_admin_drafts", "dismissed")).r.length === 1 && (await call(FAQ, "faq_admin_drafts", "all")).r.length === 2);
const mine = (await q("select count(*)::int n from faq_draft_requests where created_by = $1", [HA]))[0].n;
for (let i = mine; i < 30; i++) await call(HA, "hd_draft_faq", cC, `Question ${i}?`, "Answer.");
check("6i a staff member can send 30 requests a day, not more", !(await call(HA, "hd_draft_faq", cC, "One too many?", "Answer.")).ok);

// 7. undo and run again
await db.exec(read(UNDO)); await db.exec(read(UNDO));
check("7 the undo removes the table and every function of this file, and nothing of Phases 1 to 3", (await q("select to_regclass('public.faq_draft_requests') t"))[0].t === null &&
  (await q("select proname from pg_proc where proname in ('hd_report', 'hd_report_staff', 'faq_admin_report', 'hd_draft_faq', 'faq_admin_drafts', 'faq_admin_draft_use', 'faq_admin_draft_dismiss', '_hd_redact', '_report_range', '_hd_need_reports')")).length === 0 &&
  (await q("select proname from pg_proc where proname in ('hd_counts', 'hd_queue', 'chat_send', 'faq_admin_overview')")).length === 4 && (await q("select count(*)::int n from helpdesk_conversations"))[0].n >= 7 && (await q("select count(*)::int n from faq_items where question = $1", [item.question]))[0].n === 1);
await db.exec(read(FILE));
check("7b the file runs again after the undo", (await call(HA, "hd_report", null, null)).r.started === 7);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
