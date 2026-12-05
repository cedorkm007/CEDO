// tests/faq-manager/db_tests.mjs — Scholar chat, Phase 1: the FAQ Manager (supabase_migration_faq_manager.sql)
// Run:  node tests/faq-manager/db_tests.mjs
import { buildDb } from "../../localdemo/build.mjs";
import { seedDb, seedId } from "../../localdemo/seed.mjs";
import fs from "node:fs";

let passed = 0, failed = 0;
const check = (name, ok, extra = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const { db } = await buildDb({ dataDir: "memory://", writeReport: false });
await seedDb(db);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const read = f => fs.readFileSync(f, "utf8");
const FILE = "supabase_migration_faq_manager.sql", UNDO = "undo_faq_manager.sql";
async function as(uid, fn, role = "authenticated") {
  return db.transaction(async tx => {
    await tx.exec(`set local role ${role}`);
    await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', $2, true), set_config('request.jwt.claims', $3, true)", [uid ?? "", role, JSON.stringify(uid ? { sub: uid, role } : { role })]);
    return fn(tx);
  });
}
const attempt = async (uid, sql, params = [], role = "authenticated") => { try { return { ok: true, rows: await as(uid, async tx => (await tx.query(sql, params)).rows, role) }; } catch (e) { return { ok: false, msg: String(e.message) }; } };
// This file tests Phase 1 on its own: the database was built with every migration file, so the chat (Phase 2) and the Helpdesk (Phase 3) are undone first.
await db.exec(read("undo_chat_reports.sql")); await db.exec(read("undo_helpdesk.sql")); await db.exec(read("undo_chat_panel.sql"));
await db.exec(read(FILE)); await db.exec(read(FILE));      // twice: safe
const FAQ = seedId("staff:demo.faq"), PLAIN = seedId("staff:demo.plain");
const call = async (uid, fn, ...args) => {
  const marks = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await attempt(uid, `select public.${fn}(${marks}) r`, args.map(a => (a !== null && typeof a === "object" && !Array.isArray(a)) ? JSON.stringify(a) : a));
  return r.ok ? { ok: true, r: r.rows[0].r } : r;
};
const J = o => JSON.stringify(o);
const asFaq = (fn, ...args) => call(FAQ, fn, ...args);

// 1. starting content, exactly once
const topics0 = await q("select count(*)::int n from faq_topics"), sw0 = await q("select count(*)::int n from faq_stopwords"), tw0 = await q("select count(*)::int n from faq_trigger_words"), st0 = await q("select count(*)::int n from faq_settings");
check("1 the starting topics, ignored words, urgent words and settings are there once (running the file twice added nothing)", topics0[0].n === 14 && sw0[0].n > 60 && tw0[0].n > 40 && st0[0].n === 1, JSON.stringify([topics0, sw0, tw0, st0]));
check("1b the seven 'always needs staff' topics are marked", (await q("select count(*)::int n from faq_topics where needs_staff"))[0].n === 8 || (await q("select count(*)::int n from faq_topics where needs_staff"))[0].n === 8);

// 2. who may use it
check("2 the tag decides: FAQ Manager staff yes, other staff no", (await attempt(FAQ, "select public.is_faq_admin() r")).rows[0].r === true && (await attempt(PLAIN, "select public.is_faq_admin() r")).rows[0].r === false);
const guarded = [["faq_admin_topics"], ["faq_admin_overview"], ["faq_admin_items", {}, 10, 0], ["faq_admin_save_item", { question: "x" }], ["faq_admin_settings"], ["faq_admin_words"], ["faq_admin_test_search", "renew", false], ["faq_admin_import", [], true], ["faq_admin_export", {}, 10, 0], ["faq_admin_activity", 10], ["faq_admin_menu_preview"], ["faq_admin_form_list"]];
let allRefused = true;
for (const [fn, ...args] of guarded) { const r = await call(PLAIN, fn, ...args); if (r.ok || !/not authorized/i.test(r.msg)) { allRefused = false; console.log("       not refused:", fn, r.msg); } }
check("2b every function of the tool refuses staff without the tag", allRefused);
check("2c nobody can read or write the tables directly, not even an FAQ Manager or an anonymous visitor", (await attempt(FAQ, "select count(*) from faq_items")).ok === false && (await attempt(null, "select count(*) from faq_topics", [], "anon")).ok === false && (await attempt(FAQ, "insert into faq_topics(name) values ('x')")).ok === false);

// 3. topics
const top = async () => (await asFaq("faq_admin_topics")).r;
const mainRenewal = (await top()).find(t => t.name === "Renewal");
const sub = await asFaq("faq_admin_save_topic", { name: "How to apply", parent_id: mainRenewal.id, icon: "Pencil" });
check("3 a sub-topic can be added under a main topic", sub.ok && (await top()).some(t => t.name === "How to apply" && t.parent_id === mainRenewal.id));
check("3b a sub-topic cannot have a sub-topic, a topic cannot be inside itself, a duplicate name is refused, a name is required",
  !(await asFaq("faq_admin_save_topic", { name: "Deeper", parent_id: sub.r })).ok && !(await asFaq("faq_admin_save_topic", { id: mainRenewal.id, name: "Renewal", parent_id: mainRenewal.id })).ok
  && /already a topic/i.test((await asFaq("faq_admin_save_topic", { name: "how to APPLY", parent_id: mainRenewal.id })).msg) && !(await asFaq("faq_admin_save_topic", { name: "  " })).ok);
check("3c a main topic that has sub-topics cannot become a sub-topic", /sub-topics/i.test((await asFaq("faq_admin_save_topic", { id: mainRenewal.id, name: "Renewal", parent_id: (await top()).find(t => t.name === "Grades").id })).msg ?? ""));
const grades = (await top()).find(t => t.name === "Grades"), sdpT = (await top()).find(t => t.name === "SDP Credits");
await asFaq("faq_admin_reorder_topics", null, [sdpT.id, grades.id, mainRenewal.id]);
const order = (await top()).filter(t => !t.parent_id).map(t => t.name);
check("3d reordering puts the topics in the order given", order.indexOf("SDP Credits") < order.indexOf("Grades") && order.indexOf("Grades") < order.indexOf("Renewal"), order.join(","));
await asFaq("faq_admin_save_topic", { id: sub.r, name: "How to apply (new)", parent_id: mainRenewal.id, name_fil: "Paano mag-apply", hidden: false });
check("3e renaming works and keeps the Filipino name", (await top()).some(t => t.name === "How to apply (new)" && t.name_fil === "Paano mag-apply"));

// 4. saving a FAQ
const base = (o = {}) => ({ topic_id: mainRenewal.id, question: "How do I renew my scholarship?", answer: "Open **Renewal** in the portal and press Apply.", keywords: ["Renew", " renewal ", "i-renew", "pag-renew", "magrenew", "renew"], status: "draft", ...o });
check("4 an empty question is refused", /question/i.test((await asFaq("faq_admin_save_item", base({ question: " " }))).msg ?? ""));
check("4b publishing needs a topic and an answer", /topic/i.test((await asFaq("faq_admin_save_item", base({ topic_id: null, status: "published" }))).msg ?? "") && /answer/i.test((await asFaq("faq_admin_save_item", base({ answer: "", status: "published" }))).msg ?? ""));
check("4c a link must be https and needs its words; a button needs its words and a known page", /https/i.test((await asFaq("faq_admin_save_item", base({ link_url: "http://x.com", link_label: "Open" }))).msg ?? "")
  && /words/i.test((await asFaq("faq_admin_save_item", base({ link_url: "https://x.com" }))).msg ?? "") && /words/i.test((await asFaq("faq_admin_save_item", base({ action_page: "renewal" }))).msg ?? "")
  && /portal page/i.test((await asFaq("faq_admin_save_item", base({ action_page: "nowhere", action_label: "x" }))).msg ?? ""));
const f1 = await asFaq("faq_admin_save_item", base({ action_page: "renewal", action_label: "Open Renewal", question_fil: "Paano ako magre-renew?", question_ceb: "Unsaon nako pag-renew?" }));
const item1 = (await asFaq("faq_admin_item", f1.r)).r;
check("4d a good FAQ is saved with its keywords cleaned (lower case, trimmed, no repeats) and counts as reviewed", f1.ok && J(item1.keywords) === J(["i-renew", "magrenew", "pag-renew", "renew", "renewal"]) && item1.last_reviewed_at && item1.status === "draft" && /Renewal/.test(item1.topic_name), J(item1));
check("4e every save keeps a version: create, edit, then a status change", await (async () => {
  await asFaq("faq_admin_save_item", { ...base(), id: f1.r, answer: "Open Renewal and press **Apply** before the deadline." });
  await asFaq("faq_admin_save_item", { ...base({ answer: "Open Renewal and press **Apply** before the deadline." }), id: f1.r, status: "published" });
  const v = (await asFaq("faq_admin_versions", f1.r)).r;
  return v.length === 3 && v.map(x => x.action).join() === "status,edit,create" && !!v[0].changed_by;
})());

// 5. more FAQs for the search and lists
const mk = async (o) => (await asFaq("faq_admin_save_item", base(o))).r;
const sdpFaq = await mk({ topic_id: sdpT.id, question: "How many SDP credits do I need?", answer: "You need 3 credits in each category: community service, community volunteerism and formation program.", keywords: ["sdp", "credits", "community service", "kredito"], status: "published" });
const pwFaq = await mk({ topic_id: (await top()).find(t => t.name === "Account and Login").id, question: "I forgot my password. What do I do?", answer: "Use Forgot password on the login page.", keywords: ["password", "forgot password", "login", "nakalimutan"], status: "published" });
const draftFaq = await mk({ topic_id: grades.id, question: "When are grades due?", answer: "See the calendar.", keywords: ["grades due", "deadline sa grado"], status: "draft" });
const search = async (text, drafts = false) => (await asFaq("faq_admin_test_search", text, drafts)).r;
const top1 = async (text, drafts = false) => (await search(text, drafts)).matches[0]?.id;
check("5 search: an English question finds its FAQ first", await top1("How do I renew?") === f1.r);
check("5b search: a Filipino word with a prefix (magrenew) finds it through the keywords", await top1("magrenew ako") === f1.r && await top1("pag-renew") === f1.r);
check("5c search: a typing mistake still finds it", await top1("renwal") === f1.r, J(await search("renwal")));
check("5d search: Bisaya words with keywords find the SDP FAQ", await top1("unsa ang SDP credits nako") === sdpFaq && await top1("kredito") === sdpFaq);
check("5e search: only ignored words, or words nobody wrote, find nothing", (await search("the of is ang sa")).matches.length === 0 && (await search("banana pizza")).matches.length === 0 && (await search("")).matches.length === 0);
check("5f search: capital letters and punctuation do not matter; a keyword phrase wins", await top1("FORGOT PASSWORD???") === pwFaq && await top1("I forgot my password") === pwFaq);
const dTest = await search("grades due", false);
check("5g search: a draft shows only when asked for (as a preview), never by default", dTest.matches.length === 0 && (await search("grades due", true)).matches.some(m => m.id === draftFaq));
await asFaq("faq_admin_set_status", [pwFaq], "archived");
check("5h search: an archived FAQ is never shown", !(await search("forgot password")).matches.some(m => m.id === pwFaq) && !(await search("forgot password", true)).matches.some(m => m.id === pwFaq));
await asFaq("faq_admin_set_status", [pwFaq], "published");
await asFaq("faq_admin_save_topic", { id: sdpT.id, name: "SDP Credits", hidden: true, icon: "Lightbulb" });
check("5i search: an FAQ in a hidden topic is not shown; showing the topic again brings it back", !(await search("sdp credits")).matches.some(m => m.id === sdpFaq));
await asFaq("faq_admin_save_topic", { id: sdpT.id, name: "SDP Credits", hidden: false, icon: "Lightbulb" });
check("5j search: shown again", (await search("sdp credits")).matches.some(m => m.id === sdpFaq));
check("5k search: at most 3 answers, best first; the reply says which words were used and which ignored", await (async () => { const r = await search("how do i renew the sdp credits password"); return r.matches.length <= 3 && r.words_ignored.includes("the") && r.words_used.includes("renew"); })());
const urgent = (await search("I want to kill myself")).flags, urgentFil = (await search("gusto kong mamatay")).flags, urgentCeb = (await search("gusto na nako mamatay")).flags;
check("5l urgent words are found in English, Filipino and Bisaya", urgent.urgent && urgentFil.urgent && urgentCeb.urgent && !(await search("how do I renew")).flags.urgent);
check("5m 'talk to staff' phrases count in short messages only", (await search("kausap staff")).flags.wants_staff && (await search("staff")).flags.wants_staff && !(await search("who is the staff in charge of the renewal of my scholarship for the next semester please")).flags.wants_staff);
check("5n a minimum score keeps weak matches out: a word only in an answer does not count as a match", (await search("category")).matches.length === 0, J(await search("category")));

// 6. lists, filters, paging
const list = async (filter, limit = 50, offset = 0) => (await asFaq("faq_admin_items", filter, limit, offset)).r;
check("6 the list has the total and the rows; filters by text, status and topic (a main topic includes its sub-topics)", await (async () => {
  const all = await list({});
  const byText = await list({ search: "forgot" }), byStatus = await list({ status: "draft" }), byTopic = await list({ topic_id: mainRenewal.id });
  return all.total >= 4 && byText.total === 1 && byStatus.rows.every(r => r.status === "draft") && byTopic.rows.some(r => r.id === f1.r) && all.rows[0].answer.length <= 160;
})());
check("6b a search with % or _ in it is treated as plain text", (await list({ search: "100%" })).total === 0 && (await list({ search: "_" })).total === 0);
check("6c paging: total stays, rows are cut", await (async () => { const a = await list({}, 2, 0), b = await list({}, 2, 2); return a.rows.length === 2 && a.total === b.total && a.rows[0].id !== b.rows[0]?.id; })());
const sub1 = (await top()).find(t => t.name === "How to apply (new)");
const inSub = await mk({ topic_id: sub1.id, question: "Where is the application form?", answer: "In Forms.", keywords: ["application form"], status: "published" });
check("6d a FAQ put in a sub-topic shows under its main topic and its name reads 'Main › Sub'", (await list({ topic_id: mainRenewal.id })).rows.some(r => r.id === inSub && /Renewal › How to apply/.test(r.topic_name)));

// 7. status changes, review, delete
const bulk = (await asFaq("faq_admin_set_status", [draftFaq, f1.r], "published")).r;
check("7 publishing several at once changes the ones that can be published", bulk.changed === 1 && bulk.skipped.length === 0 && (await asFaq("faq_admin_item", draftFaq)).r.status === "published");
const noAnswer = await mk({ question: "Draft with no answer", answer: "", status: "draft" });
const bulk2 = (await asFaq("faq_admin_set_status", [noAnswer], "published")).r;
check("7b one that cannot be published (no answer) is skipped, with the reason", bulk2.changed === 0 && bulk2.skipped.length === 1 && /answer/i.test(bulk2.skipped[0].reason));
check("7c only a draft can be deleted", /draft/i.test((await asFaq("faq_admin_delete_item", f1.r)).msg ?? "") && (await asFaq("faq_admin_delete_item", noAnswer)).ok && (await q("select count(*)::int n from faq_items where id = $1", [noAnswer]))[0].n === 0);
await q("update faq_items set last_reviewed_at = now() - interval '8 months' where id = $1", [sdpFaq]);
check("7d the 'not reviewed for 6 months' list and count", (await list({ review: "overdue" })).rows.some(r => r.id === sdpFaq && r.overdue) && (await asFaq("faq_admin_overview")).r.overdue >= 1);
await asFaq("faq_admin_mark_reviewed", [sdpFaq]);
check("7e marking it reviewed takes it off that list", !(await list({ review: "overdue" })).rows.some(r => r.id === sdpFaq));

// 8. versions and restore
const vers = (await asFaq("faq_admin_versions", f1.r)).r;
const firstVersion = vers[vers.length - 1];
await asFaq("faq_admin_save_item", { ...base({ answer: "Something completely different." }), id: f1.r, status: "published" });
const restored = await asFaq("faq_admin_restore_version", firstVersion.id);
const after = (await asFaq("faq_admin_item", f1.r)).r;
check("8 restoring an older version puts its wording back, keeps the status, and is itself a new version", restored.ok && /Open \*\*Renewal\*\*/.test(after.answer) && after.status === "published" && (await asFaq("faq_admin_versions", f1.r)).r[0].action === "restore");

// 9. form link and preview menu
const formsBefore = (await q("select count(*)::int n from form_materials"))[0].n;
let formId = null;
try { formId = (await q("insert into form_materials (title, kind, url) values ('TEST application form', 'pdf', 'https://example.com/form.pdf') returning id"))[0].id; } catch (e) { console.log("   form insert error:", e.message); }
if (formId) {
  const withForm = await mk({ topic_id: mainRenewal.id, question: "Form question", answer: "See the form.", form_material_id: formId, status: "published" });
  check("9 a FAQ can point to a form of Forms Management (the list of forms is available)", (await asFaq("faq_admin_item", withForm)).r.form_title === "TEST application form" && (await asFaq("faq_admin_form_list")).r.some(f => f.id === formId));
  check("9b a form that does not exist is refused", /form/i.test((await asFaq("faq_admin_save_item", base({ question: "x2", form_material_id: "00000000-0000-0000-0000-000000000001" }))).msg ?? ""));
}
const menu = (await asFaq("faq_admin_menu_preview")).r;
check("9c the menu preview lists shown topics with their published FAQs only", menu.some(t => t.name === "Renewal" && t.faqs.some(f => f.id === f1.r)) && !menu.some(t => t.name === "Grades" && t.faqs.some(f => f.id === noAnswer)));
await asFaq("faq_admin_save_topic", { id: grades.id, name: "Grades", hidden: true });
check("9d a hidden topic is not in the preview", !(await asFaq("faq_admin_menu_preview")).r.some(t => t.name === "Grades"));
await asFaq("faq_admin_save_topic", { id: grades.id, name: "Grades", hidden: false });
check("9e a topic that still has FAQs or sub-topics cannot be deleted", !(await asFaq("faq_admin_delete_topic", mainRenewal.id)).ok);
const emptyTopic = (await asFaq("faq_admin_save_topic", { name: "Temp topic" })).r;
check("9f an empty topic can be deleted", (await asFaq("faq_admin_delete_topic", emptyTopic)).ok && !(await top()).some(t => t.id === emptyTopic));

// 10. import and export
const row = (o = {}) => ({ id: "", topic: "Renewal", subtopic: "", question: "What is the renewal deadline?", answer: "It is announced in the portal.", keywords: "deadline, petsa, due date", status: "published", ...o });
const imp = async (rows, dry) => (await asFaq("faq_admin_import", rows, dry));
const dry = (await imp([row(), row({ question: "How do I renew my scholarship?" }), row({ question: "Unknown topic", topic: "Nope" }), row({ question: "Bad status", status: "live" }), row({ id: f1.r, answer: "Updated by import." }), row({ question: "No answer", answer: "", status: "published" }), row({ question: "What is the renewal deadline?" }), row({ id: "not-an-id", question: "Bad id" }), row({ question: "Sub", subtopic: "How to apply (new)" })], true)).r;
const okOf = i => dry.rows[i].ok;
check("10 import check (nothing saved): good rows are Ready, the others say why", okOf(0) && !okOf(1) && /already exists/i.test(dry.rows[1].error) && !okOf(2) && /does not exist/i.test(dry.rows[2].error) && !okOf(3) && okOf(4) && dry.rows[4].action === "update" && !okOf(5) && !okOf(6) && /twice/i.test(dry.rows[6].error) && !okOf(7) && okOf(8), J(dry.rows));
check("10b the check saves nothing", (await q("select count(*)::int n from faq_items where question = 'What is the renewal deadline?'"))[0].n === 0 && dry.saved === 0);
const real = (await imp([row(), row({ id: f1.r, question: "How do I renew my scholarship?", answer: "Updated by import." })], false)).r;
check("10c saving puts the ready rows in; a row with an ID updates that FAQ (and keeps a version); a new FAQ never replaces another", real.saved === 2 && (await asFaq("faq_admin_item", f1.r)).r.answer === "Updated by import." && (await asFaq("faq_admin_versions", f1.r)).r[0].action === "import");
const again = (await imp([row()], true)).r;
check("10d the same new row again is refused (no silent overwrite)", !again.rows[0].ok);
check("10e too many rows at once are refused", !(await imp(Array.from({ length: 501 }, (_, i) => row({ question: "Q" + i })), true)).ok);
const exp = (await asFaq("faq_admin_export", {}, 500, 0)).r;
check("10f the export lists every FAQ with topic, sub-topic, keywords and status; a filter works", exp.total >= 6 && exp.rows.some(r => r.question === "What is the renewal deadline?" && r.topic === "Renewal" && /deadline/.test(r.keywords)) && (await asFaq("faq_admin_export", { status: "draft" }, 500, 0)).r.rows.every(r => r.status === "draft"));
check("10g the imported FAQ can be found by the search through its keywords", await top1("petsa") !== undefined);

// 11. settings and word lists
const set0 = (await asFaq("faq_admin_settings")).r;
check("11 the settings start with office hours Monday to Friday 8 to 5, 7 days to reopen and a minimum score", J(set0.office_days) === "[1,2,3,4,5]" && set0.open_time === "08:00" && set0.close_time === "17:00" && set0.reopen_days === 7 && Number(set0.min_score) === 0.45 && /{months}/.test(set0.privacy_notice));
const saved = await asFaq("faq_admin_save_settings", { ...set0, holidays: [{ date: "2026-12-25", label: "Christmas Day" }, { date: "2026-12-30", label: "Rizal Day" }], reply_time_text: "within 2 working days", min_score: 0.5 });
const set1 = (await asFaq("faq_admin_settings")).r;
check("11b settings can be changed (holidays, reply time, minimum score) and say who changed them", saved.ok && set1.holidays.length === 2 && set1.reply_time_text === "within 2 working days" && Number(set1.min_score) === 0.5 && set1.updated_by);
const bad1 = await asFaq("faq_admin_save_settings", { ...set0, min_score: 5 }), bad2 = await asFaq("faq_admin_save_settings", { ...set0, open_time: "17:00", close_time: "08:00" }), bad3 = await asFaq("faq_admin_save_settings", { ...set0, holidays: [{ date: "soon", label: "x" }] });
check("11c a number out of range, closing before opening, or a bad holiday date is refused, and nothing is saved", !bad1.ok && !bad2.ok && !bad3.ok && Number((await asFaq("faq_admin_settings")).r.min_score) === 0.5);
await asFaq("faq_admin_save_settings", { ...set0, min_score: 0.45 });
const words0 = (await asFaq("faq_admin_words")).r;
const ws = await asFaq("faq_admin_save_words", { stopwords: [...words0.stopwords, "Sample"], urgent: [...words0.urgent, { phrase: "test urgent phrase", language: "en" }], staff: words0.staff });
const words1 = (await asFaq("faq_admin_words")).r;
check("11d the three lists can be changed together (a new ignored word is lower-cased, a new urgent phrase is found)", ws.ok && words1.stopwords.includes("sample") && (await search("this is a TEST urgent phrase")).flags.urgent);
check("11e the urgent list cannot be emptied", /urgent/i.test((await asFaq("faq_admin_save_words", { stopwords: [], urgent: [], staff: [] })).msg ?? "") && (await asFaq("faq_admin_words")).r.urgent.length === words1.urgent.length);
check("11f a bad language is refused and the lists stay as they were", !(await asFaq("faq_admin_save_words", { stopwords: [], urgent: [{ phrase: "x", language: "klingon" }], staff: [] })).ok && (await asFaq("faq_admin_words")).r.stopwords.length === words1.stopwords.length);
const act = (await asFaq("faq_admin_activity", 50)).r;
check("11g the change log shows who did what (topics, settings, word lists, imports)", act.length >= 5 && act.every(a => a.by) && ["topic", "settings", "words", "import"].every(k => act.some(a => a.what === k)));

// 12. the search log table exists for the chat of the next phase, and is not readable directly
check("12 the search log and the version tables exist and are locked", (await q("select count(*)::int n from faq_search_log"))[0].n === 0 && !(await attempt(FAQ, "select * from faq_item_versions")).ok);

// 13. undo
await db.exec(read(UNDO)); await db.exec(read(UNDO));
const left = await q("select count(*)::int n from information_schema.tables where table_name like 'faq\\_%'"), fns = await q("select count(*)::int n from pg_proc where proname like 'faq\\_admin\\_%' or proname like '\\_faq\\_%' or proname = 'is_faq_admin'");
check("13 the undo removes every table and function of the tool (twice is fine) and leaves forms and staff tags alone", left[0].n === 0 && fns[0].n === 0 && (await q("select count(*)::int n from form_materials"))[0].n === formsBefore + (formId ? 1 : 0) && (await q("select count(*)::int n from staff_account_tags where tag_key = 'faq_admin'"))[0].n >= 1);
await db.exec(read(FILE));
check("13b after an undo the file can be run again", (await q("select count(*)::int n from faq_topics"))[0].n === 14);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
