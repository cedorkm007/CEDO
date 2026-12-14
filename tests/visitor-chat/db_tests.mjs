// tests/visitor-chat/db_tests.mjs — the chat for people who are not signed in (supabase_migration_visitor_chat.sql)
// Run:  node tests/visitor-chat/db_tests.mjs
import { buildDb } from "../../localdemo/build.mjs";
import { seedDb, seedId } from "../../localdemo/seed.mjs";
import fs from "node:fs";

let passed = 0, failed = 0;
const check = (name, ok, extra = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { failed++; process.exitCode = 1; console.log(`  FAIL ${name} ${extra}`); } };
const { db } = await buildDb({ dataDir: "memory://", writeReport: false });
await seedDb(db);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const read = f => fs.readFileSync(f, "utf8");
const FILE = "supabase_migration_visitor_chat.sql", UNDO = "undo_visitor_chat.sql";
async function as(uid, fn, role = "authenticated", ip = "") {
  return db.transaction(async tx => {
    await tx.exec(`set local role ${role}`);
    await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', $2, true), set_config('request.jwt.claims', $3, true), set_config('request.headers', $4, true)",
      [uid ?? "", role, JSON.stringify(uid ? { sub: uid, role } : { role }), ip ? JSON.stringify({ "x-forwarded-for": `${ip}, 10.0.0.1` }) : "{}"]);
    return fn(tx);
  });
}
const attempt = async (uid, sql, params = [], role = "authenticated", ip = "") => { try { return { ok: true, rows: await as(uid, async tx => (await tx.query(sql, params)).rows, role, ip) }; } catch (e) { return { ok: false, msg: String(e.message) }; } };
const call = async (uid, fn, args = [], role = "authenticated", ip = "") => {
  const marks = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await attempt(uid, `select public.${fn}(${marks}) r`, args, role, ip);
  return r.ok ? { ok: true, r: r.rows[0].r } : r;
};
const anon = (fn, args = [], ip = "203.0.113.1") => call(null, fn, args, "anon", ip);
await db.exec(read(FILE)); await db.exec(read(FILE));      // twice: safe

const HD = seedId("staff:demo.helpdesk"), FAQ = seedId("staff:demo.faq"), PLAIN = seedId("staff:demo.plain"), SCHOLAR = seedId("scholar:1");
const topic = (await q("insert into faq_topics (name, sort_order) values ('Visitor topic', 1) returning id"))[0].id;
const staffTopic = (await q("insert into faq_topics (name, sort_order, needs_staff) values ('Sensitive topic', 2, true) returning id"))[0].id;
const faq = async (question, status, t = topic) => (await q("insert into faq_items (topic_id, question, answer, status, keywords) values ($1, $2, 'The answer about ' || $2, $3, array['zebraword']) returning id", [t, question, status]))[0].id;
const pub = await faq("How do I apply for the scholarship?", "published");
const priv = await faq("Where is the scholar-only deadline?", "published");
const draft = await faq("Draft question?", "draft");
const sensitive = await faq("Sensitive question?", "published", staffTopic);

// ── 1. off by default ──
check("the visitor chat is OFF after the update", (await anon("visitor_menu", ["en"])).r?.enabled === false);
check("while off, nothing can be sent", !(await anon("visitor_start", ["Ana Cruz", "09171234567", "", true, "Hello", "en"])).ok);
check("only Helpdesk staff can turn it on", !(await anon("hd_visitor_set_enabled", [true])).ok && !(await call(PLAIN, "hd_visitor_set_enabled", [true])).ok && !(await call(SCHOLAR, "hd_visitor_set_enabled", [true])).ok);
check("Helpdesk staff turn it on", (await call(HD, "hd_visitor_set_enabled", [true])).ok);

// ── 2. which FAQs visitors see ──
check("nothing is public until staff tick it", (await anon("visitor_menu", ["en"])).r.faqs.length === 0);
check("only FAQ Manager staff can tick", !(await anon("faq_admin_set_public", [[pub], true])).ok && !(await call(PLAIN, "faq_admin_set_public", [[pub], true])).ok);
check("FAQ Manager staff tick FAQs", (await call(FAQ, "faq_admin_set_public", [[pub, draft, sensitive], true])).r === 3);
const menu = (await anon("visitor_menu", ["en"])).r;
check("the visitor sees only the published, ticked FAQ (not the draft, not the unticked, not the 'goes to staff' topic)", menu.faqs.length === 1 && menu.faqs[0].id === pub, JSON.stringify(menu.faqs));
check("the answer of a public FAQ can be read", (await anon("visitor_answer", [pub, "en"])).r?.answer.includes("How do I apply"));
check("answers of the others cannot, even by their id", !(await anon("visitor_answer", [priv, "en"])).ok && !(await anon("visitor_answer", [draft, "en"])).ok && !(await anon("visitor_answer", [sensitive, "en"])).ok);
const found = (await anon("visitor_search", ["zebraword"])).r;
check("the search finds only public FAQs", found.ids.length === 1 && found.ids[0] === pub, JSON.stringify(found));
check("urgent words bring the crisis message", /1553/.test((await anon("visitor_search", ["I want to kill myself"])).r.urgent ?? ""));

// ── 3. sending a message ──
const bad = async args => !(await anon("visitor_start", args)).ok;
check("name, a way to reach them, consent and a message are required", await bad(["", "09171234567", "", true, "Hi", "en"]) && await bad(["Ana", "", "", true, "Hi", "en"]) && await bad(["Ana", "09171234567", "", false, "Hi", "en"])
  && await bad(["Ana", "12", "", true, "Hi", "en"]) && await bad(["Ana", "", "not-an-email", true, "Hi", "en"]) && await bad(["Ana", "09171234567", "", true, "   ", "en"]));
const s = await anon("visitor_start", ["Ana Cruz", "0917 123 4567", "", true, "Can I still apply?", "en"]);
check("a chat starts and gives a long secret", s.ok && /^[0-9a-f]{64}$/.test(s.r.token), s.msg);
const token = s.r.token;
check("the secret and the network address are not stored as they are", (await q("select count(*) n from visitor_chats where token_hash = $1 or ip_hash like '%203.0.113%'", [token]))[0].n == 0);
check("the tables cannot be read directly by anyone", !(await attempt(null, "select * from visitor_chats", [], "anon")).ok && !(await attempt(HD, "select * from visitor_messages")).ok && !(await attempt(SCHOLAR, "select * from visitor_chats")).ok);
check("a wrong secret reads nothing", !(await anon("visitor_poll", ["0".repeat(64), 0])).ok);
check("the helper functions cannot be called from outside", !(await anon("_visitor_chat", [token])).ok && !(await anon("_visitor_on")).ok);
check("Helpdesk staff are told", (await q("select count(*) n from notifications where type = 'helpdesk' and user_id = $1 and title = 'New visitor chat'", [HD]))[0].n == 1);

// ── 4. staff answer ──
for (const [who, uid, role] of [["a visitor", null, "anon"], ["a scholar", SCHOLAR, "authenticated"], ["a plain staff member", PLAIN, "authenticated"], ["FAQ staff without the Helpdesk tag", FAQ, "authenticated"]]) {
  check(`${who} cannot list, open or reply`, !(await call(uid, "hd_visitor_list", ["open", "", 25, 0], role)).ok && !(await call(uid, "hd_visitor_counts", [], role)).ok);
}
const list = (await call(HD, "hd_visitor_list", ["open", "", 25, 0])).r;
check("the list shows the visitor with contact and as unread", list.total === 1 && list.rows[0].name === "Ana Cruz" && list.rows[0].mobile === "09171234567" && list.rows[0].unread === true);
const id = list.rows[0].id;
check("opening marks it read", (await call(HD, "hd_visitor_open", [id])).ok && (await call(HD, "hd_visitor_counts")).r.unread === 0);
check("staff reply", (await call(HD, "hd_visitor_reply", [id, "Yes, you can."])).ok);
const p = (await anon("visitor_poll", [token, 0])).r;
check("the visitor reads the reply; no staff name or id is sent", p.messages.length === 2 && p.messages[1].sender === "staff" && !JSON.stringify(p).includes(HD) && !/TEST/.test(JSON.stringify(p)), JSON.stringify(p));
check("the visitor can answer back", (await anon("visitor_send", [token, "Thank you"])).ok && (await call(HD, "hd_visitor_counts")).r.unread === 1);

// ── 5. limits ──
let sent = 1; while ((await anon("visitor_send", [token, "again"])).ok && sent < 20) sent++;
const mine = Number((await q("select count(*) n from visitor_messages where sender = 'visitor'"))[0].n);
check("at most 5 messages a minute in a chat (the first message counts)", mine === 5, String(mine));
for (let i = 0; i < 4; i++) await anon("visitor_start", [`Spam ${i}`, "", `spam${i}@example.com`, true, "x", "en"]);
check("at most 5 new chats a day from one network address", !(await anon("visitor_start", ["Sixth", "", "six@example.com", true, "x", "en"])).ok);
check("another address can still start", (await anon("visitor_start", ["Other", "", "other@example.com", true, "x", "en"], "198.51.100.7")).ok);
await anon("visitor_start", ["Two", "09998887777", "", true, "x", "en"], "198.51.100.8"); await anon("visitor_start", ["Two", "09998887777", "", true, "x", "en"], "198.51.100.9"); await anon("visitor_start", ["Two", "09998887777", "", true, "x", "en"], "198.51.100.10");
check("at most 3 open chats for one contact", !(await anon("visitor_start", ["Two", "09998887777", "", true, "x", "en"], "198.51.100.11")).ok);
await q("insert into visitor_chats (token_hash, name) select 'fill' || g, 'fill' from generate_series(1, 30) g");
check("at most 30 new chats an hour in total", !(await anon("visitor_start", ["Late", "", "late@example.com", true, "x", "en"], "198.51.100.12")).ok);

const hashed = (await db.transaction(async tx => { await tx.query("select set_config('request.headers', $1, true)", [JSON.stringify({ "cf-connecting-ip": "192.0.2.9", "x-forwarded-for": "1.2.3.4, 192.0.2.9" })]);
  return (await tx.query("select public._visitor_ip() a, encode(sha256(convert_to('192.0.2.9', 'utf8')), 'hex') b")).rows[0]; }));
check("a made-up x-forwarded-for does not get round the per-address limit", hashed.a === hashed.b);

// ── 6. resolve, retention, switch off ──
check("staff resolve; no reply to a resolved chat", (await call(HD, "hd_visitor_resolve", [id, true])).ok && !(await call(HD, "hd_visitor_reply", [id, "late"])).ok && (await anon("visitor_poll", [token, 0])).r.status === "resolved");
await q("update visitor_chats set resolved_at = now() - interval '8 days' where id = $1", [id]);
await q("update visitor_messages set created_at = now() - interval '2 days' where chat_id = $1", [id]);
check("after the re-open days a new chat is needed", !(await anon("visitor_send", [token, "hello again"])).ok);
await q("update visitor_chats set resolved_at = now() - interval '13 months' where id = $1", [id]);
await call(HD, "hd_visitor_list", ["open", "", 25, 0]);
check("a resolved chat is deleted after the retention months, with its messages", (await q("select count(*) n from visitor_chats where id = $1", [id]))[0].n == 0 && (await q("select count(*) n from visitor_messages where chat_id = $1", [id]))[0].n == 0);
await call(HD, "hd_visitor_set_enabled", [false]);
check("turning it off hides everything from visitors", (await anon("visitor_menu", ["en"])).r.enabled === false && !(await anon("visitor_answer", [pub, "en"])).ok && (await anon("visitor_search", ["zebraword"])).r.ids.length === 0);

// running the older Phase 9 security file again must not close the visitor chat
await db.exec(read("supabase_migration_sdp_update_p9_a_close_functions.sql"));
check("after the Phase 9 security file is run again, visitors can still use the chat", (await anon("visitor_menu", ["en"])).ok && (await anon("visitor_search", ["x"])).ok);

// ── 7. the scholar chat is untouched, and the undo ──
check("the scholar chat still works", (await call(SCHOLAR, "chat_start", [null])).ok);
await db.exec(read(UNDO)); await db.exec(read(UNDO));      // twice: safe
const left = [...await q("select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname ~ '^(visitor_|hd_visitor_|_visitor_|faq_admin_(set_public|public_ids))'"),
  ...await q("select table_name || '.' || column_name as proname from information_schema.columns where table_schema = 'public' and column_name in ('public_visible', 'visitor_enabled')")];
if (left.length) console.log("       left after undo:", left.map(x => x.proname).join(", "));
check("the undo removes the visitor functions, tables and columns", left.length === 0 && (await q("select to_regclass('public.visitor_chats') r"))[0].r === null);
check("after the undo the FAQs are still there", (await q("select count(*) n from faq_items"))[0].n >= 4);
await db.exec(read(FILE));
check("it can be run again after an undo", (await anon("visitor_menu", ["en"])).r.enabled === false);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(process.exitCode ?? 0);
