// tests/helpdesk/db_tests.mjs — Scholar chat, Phase 3: the Scholar Helpdesk's database part (supabase_migration_helpdesk.sql)
// Run:  node tests/helpdesk/db_tests.mjs
import { buildDb } from "../../localdemo/build.mjs";
import { seedDb, seedId } from "../../localdemo/seed.mjs";
import fs from "node:fs";

let passed = 0, failed = 0;
const check = (name, ok, extra = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const { db } = await buildDb({ dataDir: "memory://", writeReport: false });
await seedDb(db);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const read = f => fs.readFileSync(f, "utf8");
const FILE = "supabase_migration_helpdesk.sql", UNDO = "undo_helpdesk.sql", PHASE2 = "supabase_migration_chat_panel.sql";
async function as(uid, fn, role = "authenticated") {
  return db.transaction(async tx => {
    await tx.exec(`set local role ${role}`);
    await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', $2, true), set_config('request.jwt.claims', $3, true)", [uid ?? "", role, JSON.stringify(uid ? { sub: uid, role } : { role })]);
    return fn(tx);
  });
}
const attempt = async (uid, sql, params = [], role = "authenticated") => { try { return { ok: true, rows: await as(uid, async tx => (await tx.query(sql, params)).rows, role) }; } catch (e) { return { ok: false, msg: String(e.message) }; } };
const call = async (uid, fn, ...args) => {
  const marks = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await attempt(uid, `select public.${fn}(${marks}) r`, args.map(a => (a !== null && typeof a === "object") ? JSON.stringify(a) : a));
  return r.ok ? { ok: true, r: r.rows[0].r } : r;
};
await db.exec(read(FILE)); await db.exec(read(FILE));      // twice: safe

const HA = seedId("staff:demo.helpdesk"), HB = seedId("staff:demo.helpdesk2"), CONS = seedId("staff:demo.counselor"), IT = seedId("staff:it.admin1"), FAQ = seedId("staff:demo.faq"), PLAIN = seedId("staff:demo.plain");
const S1 = seedId("scholar:1"), S2 = seedId("scholar:2");
const sch1 = (await q("select first_name, last_name, scholar_id_number from scholars where id = $1", [S1]))[0];

// the limits are the FAQ Manager's settings: lifted so the many messages of these checks are not stopped (check 12 lowers them on purpose)
await call(FAQ, "faq_admin_save_settings", { ...(await call(FAQ, "faq_admin_settings")).r, per_minute: 60 });
await call(S1, "chat_set_prefs", "en", true); await call(S2, "chat_set_prefs", "en", true);

// 0. what the file leaves behind
check("0 the standard urgent message promises staff again (it is true now)", /also sending your message to CEDO staff/.test((await q("select urgent_message from faq_settings"))[0].urgent_message));
check("0b the tag helper knows the Helpdesk staff and nobody else", (await call(HA, "is_scholar_helpdesk")).r === true && (await call(PLAIN, "is_scholar_helpdesk")).r === false && (await call(CONS, "is_scholar_helpdesk")).r === false);

// 1. a scholar hands a chat over
const conv = (await call(S1, "chat_new")).r;
await call(S1, "chat_send", conv, "How do I renew?", "en");
const ho = await call(S1, "chat_handover", conv, "Data Corrections", "My surname is misspelled in my profile.");
check("1 the hand-over forwards the chat: waiting for staff, with the category, the description and the time", ho.ok && ho.r.conversation.state === "waiting_staff" && ho.r.messages.some(m => m.payload?.key === "forwarded") &&
  (await q("select state, category, description, forwarded_at is not null f from helpdesk_conversations where id = $1", [conv]))[0].f === true);
const seqs = ho.r.messages.map(m => Number(m.seq));
check("1b messages written in the same moment keep their order: the numbers go up, and opening the chat returns the same order", seqs.every((n, i) => i === 0 || n > seqs[i - 1]) &&
  JSON.stringify((await call(S1, "chat_start", conv)).r.messages.map(m => m.id)) === JSON.stringify((await q("select id from helpdesk_messages where conversation_id = $1 order by seq", [conv])).map(r => r.id)));
check("1c a chat that is already with staff cannot be handed over again", (await call(S1, "chat_handover", conv, "Other", "Another try here")).ok === false);
const notices = await q("select user_id, title, message, type, reference_id from notifications where type = 'helpdesk' and reference_id = $1", [conv]);
check("2 every Helpdesk staff member gets a bell notice with generic text (no name); consultation staff and others do not for a normal chat",
  notices.length === 2 && notices.some(n => n.user_id === HA) && notices.some(n => n.user_id === HB) && notices.every(n => !n.message.includes(sch1.first_name) && !/misspelled/.test(n.message + n.title)));

// 3. who can see what
check("3 staff without the tag cannot call the Helpdesk; neither can scholars or visitors", !(await call(PLAIN, "hd_counts")).ok && !(await call(FAQ, "hd_queue", "new")).ok && !(await call(S1, "hd_counts")).ok && !(await attempt(null, "select public.hd_counts() r", [], "anon")).ok);
check("3b the new tables cannot be read or written directly", !(await attempt(HA, "select * from helpdesk_notes")).ok && !(await attempt(HA, "select * from helpdesk_conversations")).ok && !(await attempt(S1, "select * from helpdesk_quick_replies")).ok);
const counts = (await call(HA, "hd_counts")).r;
check("3c the counts: one new chat, none yours yet", counts.new === 1 && counts.mine === 0 && counts.waiting === 0 && counts.full === true);
const qn = (await call(HA, "hd_queue", "new")).r;
check("4 the New list shows the chat with the scholar's name and ID, the category and the description", qn.total === 1 && qn.rows[0].id === conv && qn.rows[0].scholar_id_number === sch1.scholar_id_number && qn.rows[0].category === "Data Corrections" && /misspelled/.test(qn.rows[0].description) && qn.rows[0].awaiting_reply === true);
check("4b search by name, by ID and by words of the description; a category filter; the urgent filter",
  (await call(HA, "hd_queue", "new", sch1.first_name.split(" ")[0])).r.total === 1 && (await call(HA, "hd_queue", "new", sch1.scholar_id_number)).r.total === 1 && (await call(HA, "hd_queue", "new", "misspelled")).r.total === 1 &&
  (await call(HA, "hd_queue", "new", "zzzz-none")).r.total === 0 && (await call(HA, "hd_queue", "new", "", "Data Corrections")).r.total === 1 && (await call(HA, "hd_queue", "new", "", "Harassment")).r.total === 0 && (await call(HA, "hd_queue", "new", "", "", true)).r.total === 0);
check("4c a list name that does not exist is refused", (await call(HA, "hd_queue", "everything")).ok === false);
check("5 consultation staff do not see a normal chat, cannot open it, and cannot answer it", (await call(CONS, "hd_queue", "all")).r.total === 0 && !(await call(CONS, "hd_open", conv)).ok && !(await call(CONS, "hd_reply", conv, "hello")).ok);
const op = (await call(HA, "hd_open", conv)).r;
check("5b opening shows the scholar's details, the whole chat (what the assistant showed too) and no notes yet", op.scholar.scholar_id_number === sch1.scholar_id_number && op.scholar.name.length > 2 && op.messages.length >= 4 && op.messages.some(m => m.sender === "assistant") && op.notes.length === 0 && op.conversation.can_act === true);
check("5c a chat that was never forwarded cannot be opened by staff", await (async () => { const c2 = (await call(S2, "chat_new")).r; await call(S2, "chat_send", c2, "How do I renew?", "en"); return !(await call(HA, "hd_open", c2)).ok && (await call(HA, "hd_queue", "all")).r.total === 1; })());

// 6. taking, answering, handing over
check("6 taking a chat nobody has: it becomes Assigned, in the staff member's own list", (await call(HA, "hd_claim", conv)).ok && (await call(HA, "hd_queue", "mine")).r.total === 1 && (await call(HA, "hd_counts")).r.mine === 1);
const taken = await call(HB, "hd_reply", conv, "I will answer this.");
check("6b another Helpdesk member cannot answer, take or note-and-transfer a chat that someone holds", taken.ok === false && /assigned to/.test(taken.msg) && !(await call(HB, "hd_claim", conv)).ok && !(await call(HB, "hd_transfer", conv, HA, "")).ok);
await call(HA, "hd_note", conv, "Check the birth certificate first.");
check("7 an internal note is saved with the name of the writer", (await call(HA, "hd_open", conv)).r.notes[0]?.body === "Check the birth certificate first." && /Helpdesk/.test((await call(HA, "hd_open", conv)).r.notes[0].staff_name));
check("7b an empty or too long note is refused", !(await call(HA, "hd_note", conv, "  ")).ok && !(await call(HA, "hd_note", conv, "x".repeat(2001))).ok);
check("8 handing over: to yourself, to the one who has it, to someone without the tag, or to nobody is refused",
  !(await call(HA, "hd_transfer", conv, HA, "")).ok && !(await call(HA, "hd_transfer", conv, PLAIN, "")).ok && !(await call(HA, "hd_transfer", conv, FAQ, "")).ok && !(await call(HA, "hd_transfer", conv, null, "")).ok);
check("8b the list of people to hand over to has the other Helpdesk staff only", (await call(HA, "hd_staff_list", conv)).r.map(x => x.id).join() === HB);
const tr = await call(HA, "hd_transfer", conv, HB, "Please check the documents. I am off tomorrow.");
check("8c the hand-over works: new holder, a record with the note, a bell notice for the new holder", tr.ok && (await call(HB, "hd_queue", "mine")).r.total === 1 && (await call(HA, "hd_queue", "mine")).r.total === 0 &&
  (await call(HB, "hd_open", conv)).r.transfers[0].note.startsWith("Please check") && (await q("select 1 from notifications where user_id = $1 and type = 'helpdesk' and title like '%handed to you%'", [HB])).length === 1);
check("8d the old holder can no longer answer the chat", !(await call(HA, "hd_reply", conv, "still me?")).ok);

// 9. the answer reaches the scholar
const r1 = await call(HB, "hd_reply", conv, "Hello! Please send a photo of your birth certificate to the office.");
const afterReply = (await q("select state, first_staff_reply_at is not null f, assigned_to from helpdesk_conversations where id = $1", [conv]))[0];
check("9 an answer changes the state to Waiting for the scholar and starts the reply clock", r1.ok && afterReply.state === "waiting_scholar" && afterReply.f === true && afterReply.assigned_to === HB);
const bell = await q("select kind, title, body from scholar_notifications where scholar_id_number = $1 and kind = 'helpdesk'", [sch1.scholar_id_number]);
check("9b the scholar gets one bell notice with generic text", bell.length === 1 && !/birth certificate/.test(bell[0].title + bell[0].body));
await call(HB, "hd_reply", conv, "One more thing: bring your school ID.");
check("9c a second answer does not add a second unread bell notice", (await q("select count(*)::int n from scholar_notifications where scholar_id_number = $1 and kind = 'helpdesk'", [sch1.scholar_id_number]))[0].n === 1);
check("9d the Waiting list has it, and the scholar's chat button shows one unread answer", (await call(HB, "hd_queue", "waiting")).r.total === 1 && (await call(S1, "chat_unread")).r.count === 1 && (await call(S1, "chat_unread")).r.conversation_id === conv);
const lastKnown = Number(op.messages[op.messages.length - 1].seq);
const poll = (await call(S1, "chat_poll", conv, lastKnown)).r;
check("9e the open chat gets the new answers, with the first name of the staff member, and never the notes or the transfer", poll.messages.filter(m => m.sender === "staff").length === 2 && poll.messages[0].payload.staff_name === "TEST" &&
  !JSON.stringify(poll).includes("birth certificate first") && !JSON.stringify(poll).includes("off tomorrow") && poll.conversation.state === "waiting_scholar");
check("9f reading them marks the answers as read", (await call(S1, "chat_unread")).r.count === 0);
const startJson = JSON.stringify((await call(S1, "chat_start", conv)).r);
check("9g opening the chat never contains internal notes or transfers either", !startJson.includes("Check the birth certificate first") && !startJson.includes("handed") && startJson.includes("send a photo of your birth certificate"));
check("9h another scholar cannot read, poll or write in that chat", !(await call(S2, "chat_start", conv)).ok && !(await call(S2, "chat_poll", conv, 0)).ok && !(await call(S2, "chat_send", conv, "hello there", "en")).ok);

// 10. the scholar answers
const before = (await q("select count(*)::int n from helpdesk_messages where conversation_id = $1 and sender = 'assistant'", [conv]))[0].n;
const sw = await call(S1, "chat_send", conv, "How do I renew? Here is my answer: it is attached to the office.", "en");
check("10 the scholar's message goes to staff: no menu or search answer is added, the chat is Assigned again and the holder is notified",
  sw.ok && sw.r.messages.length === 1 && sw.r.messages[0].sender === "scholar" && sw.r.conversation.state === "assigned" &&
  (await q("select count(*)::int n from helpdesk_messages where conversation_id = $1 and sender = 'assistant'", [conv]))[0].n === before &&
  (await q("select 1 from notifications where user_id = $1 and type = 'helpdesk' and title like '%answered%'", [HB])).length === 1);
check("10b the staff list says the scholar is waiting for an answer", (await call(HB, "hd_queue", "mine")).r.rows[0].awaiting_reply === true);

// 11. resolving and re-opening
check("11 only the holder (or IT) can resolve", !(await call(HA, "hd_resolve", conv)).ok && !(await call(CONS, "hd_resolve", conv)).ok);
await call(HB, "hd_resolve", conv);
const rs = (await q("select state, resolved_at is not null r, resolved_by from helpdesk_conversations where id = $1", [conv]))[0];
check("11b resolving closes the chat and tells the scholar how long they can still write", rs.state === "resolved" && rs.r && rs.resolved_by === HB &&
  (await call(S1, "chat_start", conv)).r.messages.some(m => m.payload?.key === "resolved" && m.payload.days === 7) && (await call(S1, "chat_start", conv)).r.conversation.can_reopen === true);
check("11c a resolved chat cannot be answered by staff until it is re-opened", !(await call(HB, "hd_reply", conv, "late answer")).ok && !(await call(HB, "hd_claim", conv)).ok);
check("11d the Resolved list has it, the other lists do not", (await call(HB, "hd_queue", "resolved")).r.total === 1 && (await call(HB, "hd_queue", "new")).r.total === 0 && (await call(HB, "hd_queue", "mine")).r.total === 0);
const re = await call(S1, "chat_send", conv, "Thank you but I have one more question about my surname.", "en");
check("12 the scholar writes again within the days: the chat is re-opened (back with the same holder) and the holder is told", re.ok && re.r.conversation.state === "assigned" && (await q("select reopened_count r from helpdesk_conversations where id = $1", [conv]))[0].r === 1 &&
  (await q("select 1 from notifications where user_id = $1 and title like '%re-opened%'", [HB])).length === 1);
await call(HB, "hd_resolve", conv);
await q("update helpdesk_conversations set resolved_at = now() - interval '8 days' where id = $1", [conv]);
const late = await call(S1, "chat_send", conv, "Hello again after a long time.", "en");
check("12b after the days have passed the scholar is asked to start a new chat; a new chat works", late.ok === false && /closed more than 7 days ago/.test(late.msg) && (await call(S1, "chat_new")).ok && (await call(S1, "chat_start", conv)).r.conversation.can_reopen === false);
check("12c staff can re-open a resolved chat", (await call(HB, "hd_reopen", conv)).ok && (await q("select state from helpdesk_conversations where id = $1", [conv]))[0].state === "assigned");

// 13. urgent
const c3 = (await call(S2, "chat_new")).r;
const urg = await call(S2, "chat_send", c3, "gusto kong mamatay", "fil");
check("13 urgent words: the caring message and hotlines at once, and the chat goes to staff as URGENT", urg.ok && urg.r.messages[1].kind === "urgent" && /1553/.test(urg.r.messages[1].body) && urg.r.messages[2].payload.key === "forwarded" && urg.r.messages[2].payload.urgent === true &&
  urg.r.conversation.state === "waiting_staff" && urg.r.conversation.urgent === true);
const un = await q("select user_id from notifications where type = 'helpdesk' and reference_id = $1", [c3]);
const holders = (await q("select distinct staff_id from staff_account_tags where tag_key in ('scholar_helpdesk', 'scholar_counseling')")).map(r => r.staff_id).sort().join();
check("13b everyone with the Helpdesk tag or the consultation tag is notified, once each, and nobody else", [HA, HB, CONS].every(id => un.some(n => n.user_id === id)) && un.map(n => n.user_id).sort().join() === holders && !un.some(n => [FAQ, PLAIN, IT].includes(n.user_id)));
check("13c urgent chats come first in the list, and the urgent filter finds them", (await call(HA, "hd_queue", "new")).r.rows[0].id === c3 && (await call(HA, "hd_queue", "new", "", "", true)).r.total === 1 && (await call(HA, "hd_counts")).r.urgent_open === 1);
check("13d consultation staff see only the urgent chat, can open it, take it and answer it", (await call(CONS, "hd_queue", "all")).r.total === 1 && (await call(CONS, "hd_open", c3)).ok && (await call(CONS, "hd_counts")).r.full === false &&
  (await call(CONS, "hd_reply", c3, "We are here. Please call 1553 now, and come to the office if you can.")).ok && (await q("select state, assigned_to from helpdesk_conversations where id = $1", [c3]))[0].assigned_to === CONS);
check("13e consultation staff cannot use quick replies or the other Helpdesk tools meant for the full tag", !(await call(CONS, "hd_quick_list")).ok);
const c4 = (await call(S1, "chat_new")).r;
await call(S1, "chat_handover", c4, "Other", "A normal question about my allowance.");
const flip = await call(S1, "chat_send", c4, "gusto kong mamatay", "fil");
check("14 urgent words inside a chat that is already with staff make it URGENT, show the hotlines again and notify consultation staff", flip.ok && flip.r.messages.some(m => m.kind === "urgent") && (await q("select urgent from helpdesk_conversations where id = $1", [c4]))[0].urgent === true &&
  (await q("select 1 from notifications where user_id = $1 and reference_id = $2", [CONS, c4])).length === 1);

// 15. limits
await call(FAQ, "faq_admin_save_settings", { ...(await call(FAQ, "faq_admin_settings")).r, per_minute: 2 });
await call(S1, "chat_send", c4, "one more thing please", "en");
const lim = await call(S1, "chat_send", c4, "and another thing please", "en");
check("15 the message limit applies to chats with staff too", lim.ok === false && /very fast/.test(lim.msg));
await call(FAQ, "faq_admin_save_settings", { ...(await call(FAQ, "faq_admin_settings")).r, per_minute: 60 });

// 16. quick replies
const qa = (await call(HA, "hd_quick_save", { title: "Documents", body: "Please bring your school ID and the form.", shared: false })).r;
const qs = (await call(HB, "hd_quick_save", { title: "Office hours", body: "The office is open Monday to Friday, 8 to 5.", shared: true })).r;
check("16 quick replies: mine and the shared ones are listed; another person's own one is not", (await call(HA, "hd_quick_list")).r.length === 2 && (await call(HB, "hd_quick_list")).r.length === 1 && (await call(HB, "hd_quick_list")).r[0].shared === true);
check("16b a shared one can be changed by any Helpdesk member; a personal one only by its writer", (await call(HA, "hd_quick_save", { id: qs, title: "Office hours", body: "Open Mon-Fri 8 to 5.", shared: true })).ok && !(await call(HB, "hd_quick_save", { id: qa, title: "x", body: "y" })).ok && !(await call(HB, "hd_quick_delete", qa)).ok);
check("16c empty or too long quick replies are refused; delete works", !(await call(HA, "hd_quick_save", { title: "", body: "x" })).ok && !(await call(HA, "hd_quick_save", { title: "T", body: "x".repeat(2001) })).ok && (await call(HA, "hd_quick_delete", qa)).ok && (await call(HA, "hd_quick_list")).r.length === 1);

// 17. phone push
check("17 the phone-push functions know the chat", /helpdesk/.test((await q("select pg_get_functiondef('public._push_enqueue_scholar()'::regprocedure) d"))[0].d) && /helpdesk/.test((await q("select pg_get_functiondef('public._push_enqueue_staff()'::regprocedure) d"))[0].d));
await q("insert into push_subscriptions (owner_kind, scholar_id_number, endpoint, p256dh, auth) values ('scholar', $1, 'https://push.example/1', 'p', 'a')", [sch1.scholar_id_number]);
await q("insert into push_subscriptions (owner_kind, staff_id, endpoint, p256dh, auth) values ('staff', $1, 'https://push.example/2', 'p', 'a')", [HB]);
await q("delete from scholar_notifications where scholar_id_number = $1 and kind = 'helpdesk'", [sch1.scholar_id_number]);
await call(HB, "hd_reply", c4 /* held by nobody yet */, "Your allowance is paid by the school; please ask them first.");
const pushes = await q("select owner_kind, title, body, url from push_outbox where title in ('CEDO Helpdesk', 'Scholar Helpdesk') order by created_at");
check("17b a staff answer queues a phone push that opens the chat, with no private text; a new chat queues a staff push that opens the Helpdesk",
  pushes.some(p => p.owner_kind === "scholar" && p.url === "/CEDO/portal?chat=open" && !/allowance/.test(p.body)) );
await q("insert into scholar_notifications (scholar_id_number, kind, title, body) values ($1, 'renewal', 'R', 'b')", [sch1.scholar_id_number]);
check("17c other notices keep their old push address", (await q("select url from push_outbox where owner_kind = 'scholar' and title = 'R'"))[0].url === "/CEDO/portal?formsTab=services&service=renewal&panel=services");
const c5 = (await call(S2, "chat_new")).r;
await call(S2, "chat_handover", c5, "Other", "Please call me about my grades.");
check("17d the staff push for a chat is generic and opens the Helpdesk", (await q("select title, body, url from push_outbox where owner_kind = 'staff' and url = '/?page=scholarHelpdesk' limit 1")).length === 1);

// 18. keeping chats only as long as promised
await call(HB, "hd_reply", c5, "We will call you.");
await call(HB, "hd_resolve", c5);
await q("update helpdesk_conversations set resolved_at = now() - interval '13 months' where id = $1", [c5]);
const old = (await q("insert into helpdesk_conversations (scholar_id_number, updated_at) values ($1, now() - interval '14 months') returning id", [sch1.scholar_id_number]))[0].id;
await q("insert into helpdesk_messages (conversation_id, sender, body) values ($1, 'scholar', 'old menu browsing')", [old]);
check("18 only IT can run the clean-up", !(await call(HB, "helpdesk_purge_old")).ok && !(await call(S1, "helpdesk_purge_old")).ok);
const pu = (await call(IT, "helpdesk_purge_old")).r;
const erased = (await q("select state, erased_at is not null e, description, category from helpdesk_conversations where id = $1", [c5]))[0];
check("18b a chat resolved more than the retention months ago loses its text but keeps its row and counts; a chat that never reached staff is removed; recent chats stay",
  pu.erased === 1 && pu.dropped === 1 && erased.e && erased.description === "" && erased.category === "Other" && (await q("select count(*)::int n from helpdesk_messages where conversation_id = $1", [c5]))[0].n === 0 &&
  (await q("select count(*)::int n from helpdesk_conversations where id = $1", [old]))[0].n === 0 && (await q("select count(*)::int n from helpdesk_messages where conversation_id = $1", [conv]))[0].n > 3);
check("18c an erased chat is no longer listed or openable", (await call(HB, "hd_queue", "resolved")).r.rows.every(r => r.id !== c5) && !(await call(HB, "hd_open", c5)).ok);

// 19. a text that staff wrote themselves is left alone when the file is run again
await q("update faq_settings set urgent_message = 'Our own words. Call 1553.'");
await db.exec(read(FILE));
check("19 the file run again does not touch an urgent message staff wrote", (await q("select urgent_message from faq_settings"))[0].urgent_message === "Our own words. Call 1553.");
await q("update faq_settings set urgent_message = 'I''m really sorry you are going through this. You are not alone. Please call the NCMH Crisis Hotline at 1553 (free) or 911 right now. I am also sending your message to CEDO staff.'");

// 20. undo
await db.exec(read("undo_chat_reports.sql")); await db.exec(read(UNDO)); await db.exec(read(UNDO));
const tablesLeft = (await q("select count(*)::int n from information_schema.tables where table_name in ('helpdesk_notes','helpdesk_transfers','helpdesk_quick_replies')"))[0].n;
const fnsLeft = (await q("select count(*)::int n from pg_proc where (proname like 'hd\\_%' and proname not like 'hd\\_group%' and proname not in ('hd_groups', 'hd_scholar_find', 'hd_individual_create')) or proname like '\\_hd\\_%' or proname in ('is_scholar_helpdesk','chat_poll','chat_unread','helpdesk_purge_old')"))[0].n;
check("20 the undo removes the Helpdesk functions, notes, transfers and quick replies (twice is fine) and keeps the chat messages",
  tablesLeft === 0 && fnsLeft === 0 && (await q("select count(*)::int n from helpdesk_messages"))[0].n > 5 && (await q("select count(*)::int n from notifications where type = 'helpdesk'"))[0].n === 0);
check("20b the push texts and the urgent message are back to the earlier wording", !/helpdesk/.test((await q("select pg_get_functiondef('public._push_enqueue_scholar()'::regprocedure) d"))[0].d) && !/helpdesk/.test((await q("select pg_get_functiondef('public._push_enqueue_staff()'::regprocedure) d"))[0].d) &&
  !/also sending your message/.test((await q("select urgent_message from faq_settings"))[0].urgent_message));
await db.exec(read(PHASE2));
check("20c running the scholar chat Phase 2 file again brings the Phase 2 chat back", (await call(S1, "chat_start")).ok);
await db.exec(read(FILE));
check("20d and the Helpdesk file can be run again after an undo", (await call(HA, "hd_counts")).ok && (await call(S1, "chat_unread")).ok);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
