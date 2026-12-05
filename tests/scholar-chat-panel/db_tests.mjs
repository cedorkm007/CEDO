// tests/scholar-chat-panel/db_tests.mjs — Scholar chat, Phase 2: the chat panel's database part (supabase_migration_chat_panel.sql)
// Run:  node tests/scholar-chat-panel/db_tests.mjs
import { buildDb } from "../../localdemo/build.mjs";
import { seedDb, seedId } from "../../localdemo/seed.mjs";
import fs from "node:fs";

let passed = 0, failed = 0;
const check = (name, ok, extra = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const { db } = await buildDb({ dataDir: "memory://", writeReport: false });
await seedDb(db);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const read = f => fs.readFileSync(f, "utf8");
const FILE = "supabase_migration_chat_panel.sql", UNDO = "undo_chat_panel.sql";
async function as(uid, fn, role = "authenticated") {
  return db.transaction(async tx => {
    await tx.exec(`set local role ${role}`);
    await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', $2, true), set_config('request.jwt.claims', $3, true)", [uid ?? "", role, JSON.stringify(uid ? { sub: uid, role } : { role })]);
    return fn(tx);
  });
}
const attempt = async (uid, sql, params = [], role = "authenticated") => { try { return { ok: true, rows: await as(uid, async tx => (await tx.query(sql, params)).rows, role) }; } catch (e) { return { ok: false, msg: String(e.message) }; } };
// This file tests Phase 2 on its own: the database was built with every migration file, so Phase 3 (the Helpdesk) is undone first.
await db.exec(read("undo_chat_reports.sql")); await db.exec(read("undo_helpdesk.sql"));
await db.exec(read(FILE)); await db.exec(read(FILE));      // twice: safe
const FAQ = seedId("staff:demo.faq"), PLAIN = seedId("staff:demo.plain"), S1 = seedId("scholar:1"), S2 = seedId("scholar:2");
const J = o => JSON.stringify(o);
const call = async (uid, fn, ...args) => {
  const marks = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await attempt(uid, `select public.${fn}(${marks}) r`, args.map(a => (a !== null && typeof a === "object") ? JSON.stringify(a) : a));
  return r.ok ? { ok: true, r: r.rows[0].r } : r;
};
const admin = (fn, ...a) => call(FAQ, fn, ...a);
const chat = (uid, fn, ...a) => call(uid, fn, ...a);

// ── the FAQs the chat will use (made the way the FAQ Manager makes them) ──
const topics = (await admin("faq_admin_topics")).r;
const T = name => topics.find(t => t.name === name);
const renewal = T("Renewal"), sdp = T("SDP Credits"), grades = T("Grades"), complaints = T("Complaints and Concerns");
const mk = async o => (await admin("faq_admin_save_item", { question: "", answer: "", keywords: [], status: "published", ...o })).r;
const f1 = await mk({ topic_id: renewal.id, question: "How do I renew my scholarship?", answer: "Open **Renewal** and press Apply.", question_fil: "Paano ako magre-renew?", answer_fil: "Buksan ang **Renewal** at pindutin ang Apply.", keywords: ["renew", "renewal", "i-renew", "magrenew"], action_page: "renewal", action_label: "Open Renewal" });
const f2 = await mk({ topic_id: renewal.id, question: "What documents do I need for renewal?", answer: "The system tells you after you apply.", keywords: ["documents", "requirements", "renewal"] });
const f3 = await mk({ topic_id: sdp.id, question: "How many SDP credits do I need?", answer: "3 credits in each of the 3 categories.", question_ceb: "Pila ka SDP credits ang kinahanglan nako?", answer_ceb: "3 ka credits sa matag category.", keywords: ["sdp", "credits", "kredito"] });
const draft = await mk({ topic_id: grades.id, question: "When are grades due?", answer: "See the calendar.", keywords: ["grades due"], status: "draft" });
await admin("faq_admin_save_topic", { id: T("Account and Login").id, name: "Account and Login", hidden: true });   // a hidden topic

// the limits are the FAQ Manager's settings: lifted here so the many messages of these checks are not stopped (check 11 lowers them on purpose)
await admin("faq_admin_save_settings", { ...(await admin("faq_admin_settings")).r, per_minute: 60 });

// 1. who may chat
check("1 staff and visitors cannot use the chat; a scholar can", (await chat(PLAIN, "chat_start")).ok === false && (await attempt(null, "select public.chat_start() r", [], "anon")).ok === false && (await chat(S1, "chat_start")).ok === true);
check("1b the tables cannot be read or written directly by a scholar, a visitor or FAQ Manager staff", !(await attempt(S1, "select * from helpdesk_messages")).ok && !(await attempt(S1, "insert into helpdesk_conversations(scholar_id_number) values ('x')")).ok && !(await attempt(null, "select * from helpdesk_conversations", [], "anon")).ok && !(await attempt(FAQ, "select * from helpdesk_conversations")).ok && !(await attempt(S1, "select * from faq_feedback")).ok);

// 2. opening the chat
const start = (await chat(S1, "chat_start")).r;
check("2 opening gives the greeting, the notice with the months filled in, the office hours and no conversation yet", start.greeting.length > 10 && /12 months/.test(start.privacy_notice) && !start.privacy_notice.includes("{months}") && start.conversation === null && start.language === "en" && start.privacy_accepted === false && ["open", "next_open", "reply_time"].every(k => k in start.office), J(start));
const names = start.topics.map(t => t.name);
check("2b the menu has topics that have a published FAQ and the ones that always go to staff; a topic with only drafts or hidden is not shown", names.includes("Renewal") && names.includes("SDP Credits") && names.includes("Complaints and Concerns") && !names.includes("Grades") && !names.includes("Account and Login"), names.join());
await admin("faq_admin_save_topic", { id: T("Account and Login").id, name: "Account and Login", hidden: false });
await call(S1, "chat_set_prefs", "fil", true);
const start2 = (await chat(S1, "chat_start")).r;
check("3 the language and the accepted notice are remembered", start2.language === "fil" && start2.privacy_accepted === true);
await chat(S1, "chat_set_prefs", "xx", false);
const start3 = (await chat(S1, "chat_start")).r;
check("3b an unknown language becomes English; an accepted notice stays accepted", start3.language === "en" && start3.privacy_accepted === true);

// 4. the menu
const pt = (await chat(S1, "chat_pick_topic", null, renewal.id, "en")).r;
const convId = pt.conversation_id;
check("4 tapping a topic starts a chat and returns the scholar's tap and the assistant's list of published FAQs", convId && pt.messages.length === 2 && pt.messages[0].sender === "scholar" && pt.messages[1].kind === "menu" && pt.messages[1].payload.faqs.length === 2 && pt.messages[1].payload.faqs.some(f => f.id === f1), J(pt));
const ptFil = (await chat(S1, "chat_pick_topic", convId, renewal.id, "fil")).r;
check("4b the names and questions come in the chosen language, with English when a translation is not written", ptFil.messages[0].body === "Renewal" && ptFil.messages[1].payload.faqs.some(f => f.question === "Paano ako magre-renew?") && ptFil.messages[1].payload.faqs.some(f => f.question === "What documents do I need for renewal?"));
await admin("faq_admin_save_topic", { id: T("Account and Login").id, name: "Account and Login", hidden: true });
check("4d a hidden topic cannot be opened", /not available/.test((await chat(S1, "chat_pick_topic", convId, T("Account and Login").id, "en")).msg ?? ""));
await admin("faq_admin_save_topic", { id: T("Account and Login").id, name: "Account and Login", hidden: false });
const ps = (await chat(S1, "chat_pick_topic", convId, complaints.id, "en")).r;
check("4e a topic that always goes to staff offers staff and shows no FAQs", ps.messages[1].kind === "handover" && ps.messages[1].payload.reason === "topic");

// 5. an answer
const pf = (await chat(S1, "chat_pick_faq", convId, f1, "fil")).r;
const ans = pf.messages[1];
check("5 tapping a question gives the answer in the language with the button, and the tap is saved", ans.kind === "faq" && /Buksan ang/.test(ans.body) && ans.payload.action_page === "renewal" && ans.payload.action_label === "Open Renewal" && ans.payload.question === "Paano ako magre-renew?" && pf.messages[0].kind === "menu");
check("5b a draft, an archived or a missing FAQ cannot be shown", !(await chat(S1, "chat_pick_faq", convId, draft, "en")).ok && !(await chat(S1, "chat_pick_faq", convId, "00000000-0000-0000-0000-000000000001", "en")).ok);
const pc = (await chat(S1, "chat_pick_faq", convId, f3, "ceb")).r.messages[1];
check("5c Bisaya answer", /3 ka credits/.test(pc.body));

// 6. typing
const s1 = (await chat(S1, "chat_send", convId, "How do I renew?", "en")).r;
check("6 a typed question gets the best answer first, with at most two related questions", s1.messages[0].sender === "scholar" && s1.messages[1].kind === "faq" && s1.messages[1].payload.item_id === f1 && s1.messages[1].payload.query === "How do I renew?" && Array.isArray(s1.messages[1].payload.related) && s1.messages[1].payload.related.length <= 2, J(s1));
const s2 = (await chat(S1, "chat_send", convId, "magrenew ako po", "en")).r;
check("6b Filipino with a prefix, and a typing mistake, still find it", s2.messages[1].payload?.item_id === f1 && [f1, f2].includes((await chat(S1, "chat_send", convId, "renwal", "en")).r.messages[1].payload?.item_id));
const urg = (await chat(S1, "chat_send", convId, "gusto kong mamatay", "fil")).r;
check("6c urgent words show the caring message at once, mark the chat urgent and offer no FAQ", urg.messages[1].kind === "urgent" && /1553/.test(urg.messages[1].body) && urg.messages.length === 2 && (await q("select urgent from helpdesk_conversations where id = $1", [convId]))[0].urgent === true);
check("6c2 while nothing reaches staff yet, the urgent message does not promise that it does", !/sending your message|CEDO staff/i.test(urg.messages[1].body) && /911/.test(urg.messages[1].body));
const stf = (await chat(S1, "chat_send", convId, "kausap staff", "en")).r;
check("6d asking for staff offers staff", stf.messages[1].kind === "handover" && stf.messages[1].payload.reason === "asked");
const nm = (await chat(S1, "chat_send", convId, "banana pizza 09171234567 juan@example.com", "en")).r;
check("6e nothing found: the assistant says so and offers staff", nm.messages[1].kind === "handover" && nm.messages[1].payload.reason === "no_match");
const log = await q("select * from faq_search_log");
check("6f the unanswered question is saved without the phone number or e-mail and without who asked (and counted when asked again)", log.length === 1 && log[0].query === "banana pizza" && Object.keys(log[0]).every(k => !/scholar|user/.test(k)), J(log));
await chat(S1, "chat_send", convId, "banana pizza", "en");
check("6g the same question again adds to the count", (await q("select times from faq_search_log"))[0].times === 2);
check("6h an empty or too long message is refused", !(await chat(S1, "chat_send", convId, "   ", "en")).ok && /too long/.test((await chat(S1, "chat_send", convId, "x".repeat(501), "en")).msg ?? ""));

// 7. Yes / No
const fresh = (await chat(S1, "chat_new")).r;
const a1 = (await chat(S1, "chat_send", fresh, "how do i renew", "en")).r.messages[1];
const yes = (await chat(S1, "chat_feedback", fresh, a1.id, true, "en")).r;
check("7 Yes is saved (without the scholar) and thanked", yes.messages[0].body === "Yes" && yes.messages[1].payload.key === "glad" && (await q("select item_id, helpful from faq_feedback"))[0].helpful === true && Object.keys((await q("select * from faq_feedback"))[0]).every(k => !/scholar|user/.test(k)));
check("7b one answer can be rated once", /already/.test((await chat(S1, "chat_feedback", fresh, a1.id, false, "en")).msg ?? ""));
const a2 = (await chat(S1, "chat_send", fresh, "how do i renew", "en")).r.messages[1];
const no1 = (await chat(S1, "chat_feedback", fresh, a2.id, false, "en")).r;
check("7c No looks for other answers to the same question", no1.messages[1].kind === "menu" && no1.messages[1].payload.faqs.length > 0 && !no1.messages[1].payload.faqs.some(f => f.id === f1), J(no1));
const a3 = (await chat(S1, "chat_send", fresh, "how do i renew", "en")).r.messages[1];
const no2 = (await chat(S1, "chat_feedback", fresh, a3.id, false, "en")).r;
check("7d a second No in a row offers staff", no2.messages[1].kind === "handover" && no2.messages[1].payload.reason === "not_helpful");
const a4 = (await chat(S1, "chat_send", fresh, "how do i renew", "en")).r.messages[1];
await chat(S1, "chat_feedback", fresh, a4.id, true, "en");
check("7e a Yes starts the count again", (await q("select no_streak from helpdesk_conversations where id = $1", [fresh]))[0].no_streak === 0);
check("7f feedback on something that is not an answer, or that is not in this chat, is refused", !(await chat(S1, "chat_feedback", fresh, yes.messages[0].id, true, "en")).ok && !(await chat(S1, "chat_feedback", convId, a1.id, true, "en")).ok);
check("7g the totals: no scholar can read them, FAQ Manager staff cannot either (reports come in Phase 4)", (await q("select count(*)::int n from faq_feedback"))[0].n === 4 && !(await attempt(FAQ, "select * from faq_feedback")).ok);

// 8. my status
const st = (await chat(S1, "chat_status_view", fresh, "renewal")).r;
check("8 a 'My status' tap is saved as a short note plus a status card that the portal fills in live", st.messages[1].kind === "status" && st.messages[1].payload.status === "renewal" && st.messages[1].body === "");
check("8b only the four statuses exist", !(await chat(S1, "chat_status_view", fresh, "password")).ok && (await Promise.all(["sdp", "grades", "consultation"].map(k => chat(S1, "chat_status_view", fresh, k)))).every(r => r.ok));

// 9. hand-over (simulated)
const h = (await chat(S1, "chat_handover", fresh, "Complaints and Concerns", "My school did not send my grades.")).r;
const conv = (await q("select * from helpdesk_conversations where id = $1", [fresh]))[0];
check("9 the hand-over saves the category and description, says staff replies are not on yet and does not move the chat to any staff queue", h.messages[0].sender === "scholar" && h.messages[1].sender === "system" && h.messages[1].payload.key === "handover_preview" && conv.category === "Complaints and Concerns" && /school did not send/.test(conv.description) && conv.state === "assistant" && conv.forwarded_at === null && conv.assigned_to === null);
check("9b a category and a few words are needed", !(await chat(S1, "chat_handover", fresh, "", "My school did not send my grades.")).ok && !(await chat(S1, "chat_handover", fresh, "Other", "hi")).ok);

// 10. privacy between scholars
const mine = (await chat(S1, "chat_list")).r, theirs = (await chat(S2, "chat_list")).r;
check("10 each scholar sees only their own chats in the list", mine.length === 2 && theirs.length === 0 && mine.every(c => c.preview !== undefined));
check("10b another scholar cannot open, write into or rate somebody else's chat", !(await chat(S2, "chat_start", fresh)).ok && !(await chat(S2, "chat_send", fresh, "hello renew", "en")).ok && !(await chat(S2, "chat_pick_topic", fresh, renewal.id, "en")).ok && !(await chat(S2, "chat_feedback", fresh, a1.id, true, "en")).ok && !(await chat(S2, "chat_handover", fresh, "Other", "I am someone else")).ok);
check("10c opening the chat again brings back the latest conversation with its messages in order", await (async () => { const r = (await chat(S1, "chat_start")).r; const times = r.messages.map(m => Date.parse(m.created_at)); return r.conversation.id === fresh && r.messages.length >= 10 && times.every((t, i) => i === 0 || t >= times[i - 1]); })());
check("10d a scholar who only looks does not create a chat; the second scholar's first tap creates theirs", (await chat(S2, "chat_start")).r.conversation === null && (await chat(S2, "chat_pick_topic", null, sdp.id, "en")).ok && (await chat(S2, "chat_list")).r.length === 1);

// 11. limits
await admin("faq_admin_save_settings", { ...(await admin("faq_admin_settings")).r, per_minute: 2 });
const S3 = seedId("scholar:3");
await chat(S3, "chat_send", null, "renew", "en");
const lim = await chat(S3, "chat_send", null, "renew", "en");
const lim3 = await chat(S3, "chat_send", null, "renew", "en");
check("11 too many messages in a minute are refused with a clear message (the limit is the FAQ Manager's setting)", lim.ok && /very fast/.test(lim3.msg ?? ""), J([lim, lim3]));
await admin("faq_admin_save_settings", { ...(await admin("faq_admin_settings")).r, per_minute: 60 });

// 12. office hours (Philippine time)
const office = async iso => (await q("select public._chat_office($1::timestamptz) r", [iso]))[0].r;
const fri10 = await office("2026-12-04T02:00:00Z"), sat11 = await office("2026-12-05T03:00:00Z"), fri18 = await office("2026-12-04T10:00:00Z"), mon0830 = await office("2026-12-07T00:30:00Z");
check("12 open on a weekday morning, closed on a Saturday and after 5 pm, with the next opening", fri10.open === true && sat11.open === false && sat11.next_open === "Mon, 7 Dec at 08:00" && fri18.open === false && fri18.next_open === "Mon, 7 Dec at 08:00" && mon0830.open === true, J([fri10, sat11, fri18]));
await admin("faq_admin_save_settings", { ...(await admin("faq_admin_settings")).r, holidays: [{ date: "2026-12-07", label: "Test holiday" }] });
const hol = await office("2026-12-07T00:30:00Z"), holEarly = await office("2026-12-06T20:00:00Z");
check("12b a holiday is closed and the next opening skips it", hol.open === false && hol.next_open === "Tue, 8 Dec at 08:00" && holEarly.next_open === "Tue, 8 Dec at 08:00", J([hol, holEarly]));

// 13. the FAQ Manager still works and cannot read a chat
check("13 FAQ Manager staff can still use their tool and cannot call the chat", (await admin("faq_admin_overview")).ok && !(await chat(FAQ, "chat_start")).ok);

// 14. undo
await db.exec(read(UNDO)); await db.exec(read(UNDO));
check("14a the undo puts back the standard urgent message of the FAQ Manager", /also sending your message to CEDO staff/.test((await q("select urgent_message from faq_settings"))[0].urgent_message));
const left = await q("select count(*)::int n from information_schema.tables where table_name in ('helpdesk_messages','helpdesk_conversations','helpdesk_scholar_prefs','faq_feedback')"), fns = await q("select count(*)::int n from pg_proc where (proname like 'chat\\_%' and proname not like 'chat\\_group%') or proname like '\\_chat\\_%'");
check("14 the undo removes the chat tables and functions (twice is fine) and leaves the FAQ Manager alone", left[0].n === 0 && fns[0].n === 0 && (await admin("faq_admin_overview")).ok && (await q("select count(*)::int n from faq_items"))[0].n >= 4);
await db.exec(read(FILE));
check("14b after an undo the file can be run again", (await chat(S1, "chat_start")).ok);
check("14c ...and it takes the promise out of the standard urgent message again", !/sending your message/.test((await q("select urgent_message from faq_settings"))[0].urgent_message));
await q("update faq_settings set urgent_message = 'Our own words. Call 1553.'");
await db.exec(read(FILE));
check("14d a urgent message that staff have written themselves is left alone", (await q("select urgent_message from faq_settings"))[0].urgent_message === "Our own words. Call 1553.");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
