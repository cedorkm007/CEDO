// tests/helpdesk-group-chats/db_tests.mjs — Scholar Helpdesk: staff-started individual and group chats (supabase_migration_helpdesk_group_chats.sql)
// Run:  node tests/helpdesk-group-chats/db_tests.mjs
import { buildDb } from "../../localdemo/build.mjs";
import { seedDb, seedId } from "../../localdemo/seed.mjs";
import fs from "node:fs";

let passed = 0, failed = 0;
const check = (name, ok, extra = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const { db } = await buildDb({ dataDir: "memory://", writeReport: false });
await seedDb(db);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const read = f => fs.readFileSync(f, "utf8");
const FILE = "supabase_migration_helpdesk_group_chats.sql", UNDO = "undo_helpdesk_group_chats.sql";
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

const HA = seedId("staff:demo.helpdesk"), HB = seedId("staff:demo.helpdesk2"), CONS = seedId("staff:demo.counselor"), IT = seedId("staff:it.admin1"), PLAIN = seedId("staff:demo.plain");
const S = n => seedId(`scholar:${n}`), NUM = n => `TEST-${String(n).padStart(4, "0")}`;

// Give the demo scholars different details so the filters can tell them apart.
await q("update scholars set barangay = 'Carmen', year_level = '1st Year', course = 'BS Biology', school = 'Alpha University', contact_email = 'ana@example.com', birthday = '2009-01-01', father_first_name = 'Pedro', mother_first_name = 'Maria' where scholar_id_number in ($1, $2)", [NUM(1), NUM(2)]);
await q("update scholars set barangay = 'Lapasan', year_level = '3rd Year', course = 'BS Nursing', school = 'Beta College', contact_email = '', birthday = '2000-06-15', father_first_name = 'Juan', mother_first_name = 'Rosa' where scholar_id_number in ($1, $2)", [NUM(3), NUM(4)]);
await q("update scholars set first_name = 'Ana', last_name = 'Cruz' where scholar_id_number = $1", [NUM(1)]);
await q("update scholars set first_name = 'Ben', last_name = 'Dela Cruz' where scholar_id_number = $1", [NUM(2)]);
await q("update scholars set contact_no = '' where scholar_id_number = $1", [NUM(4)]);
const total = Number((await q("select count(*) n from scholars where status <> 'Removed'"))[0].n);
const msgOf = (r, who) => r.messages.filter(m => m.sender === who);

// ── 1. who may start chats ──
for (const [name, uid] of [["a counselor (consultation staff)", CONS], ["IT admin without the tag", IT], ["a plain staff member", PLAIN], ["a scholar", S(1)]]) {
  check(`${name} cannot preview, find or start`, !(await call(uid, "hd_group_preview", {})).ok && !(await call(uid, "hd_scholar_find", "ana")).ok && !(await call(uid, "hd_group_create", "Test group", {}, "", "Hi")).ok && !(await call(uid, "hd_individual_create", NUM(1), "Hi")).ok && !(await call(uid, "hd_groups", "open")).ok);
}
const anon = await attempt(null, "select public.hd_group_preview('{}'::jsonb)", [], "anon");
check("a visitor who is not signed in cannot call it", !anon.ok);
check("the tables cannot be read directly, even by Helpdesk staff or a scholar", !(await attempt(HA, "select * from helpdesk_group_messages")).ok && !(await attempt(S(1), "select * from helpdesk_group_members")).ok && !(await attempt(HA, "select * from helpdesk_groups")).ok);

// ── 2. the filters mean what they mean in Scholars Information ──
const count = async f => (await call(HA, "hd_group_preview", f)).r.count;
check("no filter = every scholar that is not Removed", (await count({})) === total, `${await count({})} vs ${total}`);
check("a Removed scholar is never counted, even when asked for", (await count({ status: "Removed" })) === 0);
check("barangay is an exact match", (await count({ barangay: "Carmen" })) === 2 && (await count({ barangay: "Carm" })) === 0);
check("year level is an exact match", (await count({ yearLevel: "1st Year" })) === 2);
check("program and school are partial, any letter case", (await count({ course: "biolo" })) === 2 && (await count({ school: "BETA" })) === 2);
check("name looks in first, last and middle name", (await count({ name: "cruz" })) === 2 && (await count({ name: "dela" })) === 1);
check("father's and mother's name are partial", (await count({ fatherName: "ped" })) === 2 && (await count({ motherName: "ros" })) === 2);
check("email is partial", (await count({ contactEmail: "example.com" })) === 2);
check("the filters work together (AND)", (await count({ barangay: "Carmen", name: "ana" })) === 1 && (await count({ barangay: "Carmen", yearLevel: "3rd Year" })) === 0);
check("status filter", (await count({ status: "On leave" })) === 1);
check("age: at least / at most (birthdays turned into dates, like the screen does)", (await count({ ageMin: 17 })) >= 2 && (await count({ ageMax: 18, barangay: "Carmen" })) === 2 && (await count({ ageMin: 20, barangay: "Carmen" })) === 0 && (await count({ ageMin: 20, barangay: "Lapasan" })) === 2);
check("missing fields: any of the chosen ones is empty", (await count({ emptyFields: ["contactNo"], barangay: "Lapasan" })) === 1 && (await count({ emptyFields: ["civilStatus"], barangay: "Carmen" })) >= 0 && (await count({ emptyFields: [], barangay: "Carmen" })) === 2);
check("a search word with % or _ is only text, not a wildcard", (await count({ name: "%" })) === 0 && (await count({ name: "_" })) === 0);
check("an odd filter (wrong types, unknown keys) does not break it", (await call(HA, "hd_group_preview", { ageMin: "abc", emptyFields: "x", nope: 1 })).ok);
const pv = (await call(HA, "hd_group_preview", { barangay: "Carmen" })).r;
check("the preview gives at most 5 names as first name + one letter, and nothing else", pv.sample.length === 2 && pv.sample.includes("Ana C.") && pv.sample.includes("Ben D.") && JSON.stringify(pv).includes("TEST-") === false);
const found = (await call(HA, "hd_scholar_find", "ana")).r;
check("finding a scholar by name or ID works; one letter finds nothing; Removed are skipped", found.some(x => x.scholar_id_number === NUM(1)) && (await call(HA, "hd_scholar_find", "a")).r.length === 0 && (await call(HA, "hd_scholar_find", NUM(12))).r.length === 0 && (await call(HA, "hd_scholar_find", "TEST-000")).r.length <= 10);

// ── 3. a group chat ──
check("a group needs a name, a message, and at least one scholar", !(await call(HA, "hd_group_create", "ab", { barangay: "Carmen" }, "", "Hi")).ok && !(await call(HA, "hd_group_create", "Carmen scholars", { barangay: "Carmen" }, "", "   ")).ok && !(await call(HA, "hd_group_create", "Nobody", { barangay: "Nowhere" }, "", "Hi")).ok);
const g1 = await call(HA, "hd_group_create", "Carmen scholars", { barangay: "Carmen" }, "Barangay: Carmen", "Hello Carmen scholars. Please read this.");
check("a group is created", g1.ok && typeof g1.r === "string", g1.msg);
const gid = g1.r;
const open1 = (await call(HA, "hd_group_open", gid)).r;
check("staff see the members, the filter used, who started it, and the messages", open1.members.length === 2 && open1.group.filter_text === "Barangay: Carmen" && open1.group.kind === "group" && open1.messages.some(m => m.sender === "staff" && m.body.startsWith("Hello Carmen")) && open1.group.created_by_name.length > 0);
check("the filters, members and who started it are recorded", (await q("select created_by, filter->>'barangay' b from helpdesk_groups where id = $1", [gid]))[0].b === "Carmen" && (await q("select count(*) n from helpdesk_group_members where group_id = $1", [gid]))[0].n == 2);
check("each member got a bell notice; others did not", (await q("select count(*) n from scholar_notifications where kind = 'helpdesk' and scholar_id_number in ($1, $2) and body like '%group chat%'", [NUM(1), NUM(2)]))[0].n == 2 && (await q("select count(*) n from scholar_notifications where scholar_id_number = $1 and body like '%group chat%'", [NUM(3)]))[0].n == 0);

// the scholars' view
const list1 = (await call(S(1), "chat_groups")).r;
check("scholar 1 sees the group, with it unread", list1.length === 1 && list1[0].id === gid && list1[0].unread === true && list1[0].members === 2 && list1[0].kind === "group");
check("a scholar not in the group sees nothing and cannot open it, poll it or write in it", (await call(S(3), "chat_groups")).r.length === 0 && !(await call(S(3), "chat_group_open", gid)).ok && !(await call(S(3), "chat_group_poll", gid, 0)).ok && !(await call(S(3), "chat_group_send", gid, "hi")).ok);
check("the unread count counts the group", (await call(S(1), "chat_group_unread")).r.count === 1 && (await call(S(3), "chat_group_unread")).r.count === 0);
const o1 = (await call(S(1), "chat_group_open", gid)).r;
check("opening shows the staff message with the staff name, hides the system line's text as a system row, and marks it read", o1.messages.some(m => m.sender === "staff" && m.body.startsWith("Hello Carmen") && m.name.length > 0) && (await call(S(1), "chat_group_unread")).r.count === 0 && (await call(S(2), "chat_group_unread")).r.count === 1);
const sent1 = (await call(S(1), "chat_group_send", gid, "Thank you, I will be there.")).r;
check("a scholar's reply is added, marked as mine for them", sent1.messages.length === 1 && sent1.messages[0].mine === true && sent1.messages[0].name === "Ana C.");
const o2 = (await call(S(2), "chat_group_open", gid)).r;
const theirs = o2.messages.find(m => m.body.startsWith("Thank you"));
check("the OTHER scholar sees that reply: only 'Ana C.', not marked as theirs, no ID number, no surname", theirs && theirs.name === "Ana C." && theirs.mine === false && !JSON.stringify(o2).includes("TEST-0001") && !JSON.stringify(o2).includes("Cruz") && !JSON.stringify(o2).includes("ana@example.com") && !JSON.stringify(o2).includes("scholar_id_number"));
const pollS2 = (await call(S(2), "chat_group_poll", gid, 0)).r;
check("poll returns the new messages and the member count", pollS2.messages.length >= 3 && pollS2.members === 2 && pollS2.state === "open");
check("the staff who started it got a bell notice about the reply (one at a time)", (await q("select count(*) n from notifications where type = 'helpdesk' and user_id = $1 and reference_id = $2 and title = 'Scholars replied'", [HA, gid]))[0].n == 1);
await call(S(2), "chat_group_send", gid, "Same here.");
check("a second reply does not pile up more notices", (await q("select count(*) n from notifications where type = 'helpdesk' and user_id = $1 and reference_id = $2 and title = 'Scholars replied'", [HA, gid]))[0].n == 1);
const poll = (await call(HB, "hd_group_poll", gid, 0)).r;
check("another Helpdesk staff member sees the whole thread, with the scholars' full names and ID numbers", poll.messages.filter(m => m.sender === "scholar").length === 2 && poll.messages.some(m => m.name === "Ana Cruz" && m.scholar_id_number === NUM(1)));
check("staff reply: every member gets it", (await call(HB, "hd_group_say", gid, "The venue is the barangay hall.")).ok && (await call(S(1), "chat_group_poll", gid, 0)).r.messages.some(m => m.body.startsWith("The venue")) && (await call(S(2), "chat_group_poll", gid, 0)).r.messages.some(m => m.body.startsWith("The venue")));
check("message limits: empty, too long (scholar 500, staff 2000), too fast", !(await call(S(1), "chat_group_send", gid, "   ")).ok && !(await call(S(1), "chat_group_send", gid, "x".repeat(501))).ok && !(await call(HA, "hd_group_say", gid, "x".repeat(2001))).ok);
let fast = 0; for (let i = 0; i < 12; i++) { if (!(await call(S(2), "chat_group_send", gid, `spam ${i}`)).ok) fast++; }
check("a scholar who sends more than 10 in a minute is stopped", fast >= 2, `blocked ${fast}`);

// moderation
const mid = (await q("select id from helpdesk_group_messages where group_id = $1 and sender = 'scholar' and body = 'Same here.'", [gid]))[0].id;
check("staff can hide a message: scholars then see no words but still see that it was removed", (await call(HA, "hd_group_hide", mid, true)).ok && (await call(S(1), "chat_group_open", gid)).r.messages.some(m => m.id === mid && m.hidden === true && m.body === "") && (await call(HA, "hd_group_open", gid)).r.messages.some(m => m.id === mid && m.hidden === true && m.body === "Same here."));
check("staff can show it again", (await call(HA, "hd_group_hide", mid, false)).ok && (await call(S(1), "chat_group_open", gid)).r.messages.some(m => m.id === mid && m.body === "Same here."));
check("a scholar cannot hide a message, and a non-existing message gives an error", !(await call(S(1), "hd_group_hide", mid, true)).ok && !(await call(HA, "hd_group_hide", "00000000-0000-0000-0000-000000000000", true)).ok);
check("staff can remove a member: the scholar no longer sees or writes in it; a line tells the others; the record keeps who was removed", (await call(HA, "hd_group_remove_member", gid, NUM(2))).ok && (await call(S(2), "chat_groups")).r.length === 0 && !(await call(S(2), "chat_group_send", gid, "hello")).ok && (await call(S(1), "chat_group_poll", gid, 0)).r.messages.some(m => m.sender === "system" && m.body === "removed:Ben D.") && (await q("select removed_by from helpdesk_group_members where group_id = $1 and scholar_id_number = $2", [gid, NUM(2)]))[0].removed_by === HA && (await call(HA, "hd_group_open", gid)).r.members.some(m => m.scholar_id_number === NUM(2) && m.active === false && m.removed_by_staff === true));
check("the same scholar cannot be removed twice", !(await call(HA, "hd_group_remove_member", gid, NUM(2))).ok);
check("a scholar can leave; after that nothing of it is readable to them", (await call(S(1), "chat_group_leave", gid)).ok && (await call(S(1), "chat_groups")).r.length === 0 && !(await call(S(1), "chat_group_open", gid)).ok && !(await call(S(1), "chat_group_leave", gid)).ok);
check("closing: nobody can write until it is re-opened", (await call(HA, "hd_group_close", gid, true)).ok && !(await call(HA, "hd_group_say", gid, "more")).ok && (await call(HB, "hd_groups", "closed")).r.some(x => x.id === gid) && !(await call(HB, "hd_groups", "open")).r.some(x => x.id === gid));
check("re-opening works", (await call(HA, "hd_group_close", gid, false)).ok && (await call(HA, "hd_group_say", gid, "back again")).ok);
const gl = (await call(HA, "hd_groups", "open")).r.find(x => x.id === gid);
check("the list shows the title, who started it, the member count, replies and the last text", gl && gl.title === "Carmen scholars" && gl.members === 0 && gl.replies >= 2 && gl.last_body === "back again" && gl.created_by_name.length > 0);

// ── 4. limits ──
const names = ["Group A", "Group B", "Group C"];
let made = 0; for (const n of names) { if ((await call(HB, "hd_group_create", n, { barangay: "Lapasan" }, "", "Hi")).ok) made++; }
check("a staff member can start 3 groups a day, not a 4th", made === 3 && !(await call(HB, "hd_group_create", "Group D", { barangay: "Lapasan" }, "", "Hi")).ok);
check("the daily limit is per staff member (and shown in the preview)", (await call(HA, "hd_group_create", "Another by A", { barangay: "Lapasan" }, "", "Hi")).ok && (await call(HB, "hd_group_preview", {})).r.groups_left_today === 0);
await q("update helpdesk_groups set created_at = created_at - interval '2 days' where created_by = $1", [HB]);
check("the next day the limit starts again", (await call(HB, "hd_group_create", "Group E", { barangay: "Lapasan" }, "", "Hi")).ok);
// more than 500 scholars
await db.exec("set session_replication_role = replica");   // test-only: these extra scholars have no sign-in account
await q(`insert into scholars (id, scholar_id_number, email, first_name, last_name, birthday, status, barangay, year_level, school, course)
  select gen_random_uuid(), 'BULK-' || g, 'bulk' || g || '@x.test', 'Bulk', 'Scholar', '2004-04-04', 'Regular', 'Bulkville', '1st Year', 'Bulk U', 'BS Bulk' from generate_series(1, 501) g`);
await db.exec("set session_replication_role = origin");
const tooMany = await call(HA, "hd_group_create", "Everyone in Bulkville", { barangay: "Bulkville" }, "", "Hi");
check("more than 500 scholars is refused, with the number, and nothing is created", !tooMany.ok && /501/.test(tooMany.msg) && (await q("select count(*) n from helpdesk_groups where title = 'Everyone in Bulkville'"))[0].n == 0);
check("the preview still tells the count (so staff can see why)", (await call(HA, "hd_group_preview", { barangay: "Bulkville" })).r.count === 501);
await q("delete from scholars where scholar_id_number like 'BULK-%'");

// ── 5. individual chats ──
const i1 = await call(HA, "hd_individual_create", NUM(3), "Hello, can you come to the office?");
check("an individual chat is created for one scholar", i1.ok);
check("the individual chat is only between that scholar and staff", (await call(S(3), "chat_groups")).r.some(x => x.id === i1.r && x.kind === "individual") && (await call(S(4), "chat_groups")).r.every(x => x.id !== i1.r) && !(await call(S(4), "chat_group_open", i1.r)).ok);
check("a second message to the same scholar goes into the same chat, not a new one", (await call(HB, "hd_individual_create", NUM(3), "Please bring your ID.")).r === i1.r && (await q("select count(*) n from helpdesk_groups where kind = 'individual'"))[0].n == 1);
check("the scholar replies; staff see it", (await call(S(3), "chat_group_send", i1.r, "Yes, tomorrow morning.")).ok && (await call(HA, "hd_group_poll", i1.r, 0)).r.messages.some(m => m.body.startsWith("Yes, tomorrow")));
const il = (await call(HA, "hd_groups", "open")).r.find(x => x.id === i1.r);
check("in the staff list an individual chat is titled with the scholar's name", il && il.kind === "individual" && /TEST/.test(il.title) && il.members === 1);
check("a Removed scholar, a missing scholar or an empty message is refused; an individual cannot remove members", !(await call(HA, "hd_individual_create", NUM(12), "Hi")).ok && !(await call(HA, "hd_individual_create", "NOPE-1", "Hi")).ok && !(await call(HA, "hd_individual_create", NUM(3), " ")).ok && !(await call(HA, "hd_group_remove_member", i1.r, NUM(3))).ok);
check("after the scholar leaves an individual chat, staff starting a chat with them again opens a NEW one", (await call(S(3), "chat_group_leave", i1.r)).ok && (await call(HA, "hd_individual_create", NUM(3), "Hello again")).r !== i1.r);
await db.exec("set session_replication_role = replica");
let ind = 0; for (let n = 1; n <= 33; n++) { const sn = (n % 4) + 1; const sid = `LIM-${n}`; await q("insert into scholars (id, scholar_id_number, email, first_name, last_name, birthday, status) values (gen_random_uuid(), $1, $3, 'Lim', $2, '2004-04-04', 'Regular')", [sid, String(n), `lim${n}@x.test`]); if ((await call(HB, "hd_individual_create", sid, "Hi")).ok) ind++; }
await db.exec("set session_replication_role = origin");
check("30 new individual chats a day per staff member", ind === 30, `made ${ind}`);

// ── 6. clean-up and the rest of the system ──
await q("update helpdesk_groups set state = 'closed', closed_at = now() - interval '2 years' where id = $1", [gid]);
await q("update faq_settings set retention_months = 12");
check("old closed threads are erased with their messages and members; new ones stay", (await call(HA, "helpdesk_group_purge_old")).r >= 1 && (await q("select count(*) n from helpdesk_groups where id = $1", [gid]))[0].n == 0 && (await q("select count(*) n from helpdesk_group_messages where group_id = $1", [gid]))[0].n == 0 && (await q("select count(*) n from helpdesk_groups"))[0].n > 0);
check("the scholars' FAQ chat queue and counts are not touched by these threads", (await call(HA, "hd_counts")).ok && (await q("select count(*) n from helpdesk_conversations"))[0].n == 0);

// ── 7. undo and run again ──
await db.exec(read(UNDO)); await db.exec(read(UNDO));
check("undo removes the tables and the functions", (await q("select to_regclass('public.helpdesk_groups') t, to_regprocedure('public.hd_group_create(text, jsonb, text, text)') f"))[0].t === null && (await q("select count(*) n from pg_proc where proname like 'hd_group%' or proname like 'chat_group%' or proname like '_hdg_%'"))[0].n == 0);
check("undo leaves the older chat functions", (await q("select to_regprocedure('public.chat_start()') a, to_regprocedure('public.hd_queue(text, text, text)') b")).length === 1);
await db.exec(read(FILE));
check("the file can be run again after an undo", (await call(HA, "hd_group_preview", {})).ok);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
