// tests/faq-review-reminder/db_tests.mjs — the bell reminder for FAQs that need a review (supabase_migration_faq_review_reminder.sql)
// Run:  node tests/faq-review-reminder/db_tests.mjs
import { buildDb } from "../../localdemo/build.mjs";
import { seedDb, seedId } from "../../localdemo/seed.mjs";
import fs from "node:fs";

let passed = 0, failed = 0;
const check = (name, ok, extra = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const { db } = await buildDb({ dataDir: "memory://", writeReport: false });
await seedDb(db);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const read = f => fs.readFileSync(f, "utf8");
const FILE = "supabase_migration_faq_review_reminder.sql", UNDO = "undo_faq_review_reminder.sql";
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

const FAQ = seedId("staff:demo.faq"), HA = seedId("staff:demo.helpdesk"), PLAIN = seedId("staff:demo.plain");
const bell = async uid => q("select * from notifications where type = 'faq_review' and user_id = $1 order by \"timestamp\"", [uid]);
const admin = (fn, ...a) => call(FAQ, fn, ...a);

// 1. nothing to review yet
check("1. no FAQ at all: no reminder", (await call(FAQ, "faq_review_remind")).r === 0 && (await bell(FAQ)).length === 0);

const topics = (await admin("faq_admin_topics")).r;
const renewal = topics.find(t => t.name === "Renewal");
const mk = async o => (await admin("faq_admin_save_item", { question: "", answer: "", keywords: [], status: "published", ...o })).r;
const f1 = await mk({ topic_id: renewal.id, question: "How do I renew?", answer: "Press Apply.", keywords: ["renew"] });
await admin("faq_admin_mark_reviewed", `{${f1}}`);
check("2. a FAQ reviewed just now: no reminder", (await call(FAQ, "faq_review_remind")).r === 0);

// 3. one old FAQ
await q("update faq_items set last_reviewed_at = now() - interval '2 years' where id = $1", [f1]);
const first = await call(FAQ, "faq_review_remind");
const b1 = await bell(FAQ);
check("3. a FAQ not reviewed for a long time: one reminder is added", first.r === 1 && b1.length === 1 && b1[0].read === false && b1[0].user_name === "");
check("4. the text is plain, says 1 FAQ and 6 months, names no one", /^1 FAQ has not been reviewed for 6 months\./.test(b1[0].message) && b1[0].title === "FAQs need a review" && !/@|\d{4,}/.test(b1[0].message));

// 5. not again while it is unread, nor within a week
check("5. a second call while it is unread adds nothing", (await call(FAQ, "faq_review_remind")).r === 0 && (await bell(FAQ)).length === 1);
await q("update notifications set read = true where type = 'faq_review'");
check("6. read, but less than a week old: still nothing", (await call(FAQ, "faq_review_remind")).r === 0 && (await bell(FAQ)).length === 1);
await q("update notifications set \"timestamp\" = now() - interval '8 days' where type = 'faq_review'");
check("7. read and older than a week: a new reminder", (await call(FAQ, "faq_review_remind")).r === 1 && (await bell(FAQ)).length === 2);

// 8. counts and wording follow the FAQs and the setting
await q("update notifications set read = true, \"timestamp\" = now() - interval '9 days' where type = 'faq_review'");
const f2 = await mk({ topic_id: renewal.id, question: "What documents?", answer: "See the list.", keywords: ["documents"], status: "draft" });   // never reviewed
const arch = await mk({ topic_id: renewal.id, question: "Old and archived", answer: "x", keywords: ["old"] });
await admin("faq_admin_set_status", `{${arch}}`, "archived");
await q("update faq_items set last_reviewed_at = null where id in ($1, $2)", [f2, arch]);   // never reviewed (the archived one must not count)
await call(FAQ, "faq_review_remind");
const b3 = await bell(FAQ);
check("8. counts every FAQ that is not archived and was never or long ago reviewed (2), plural wording", b3.length === 3 && /^2 FAQs have not been reviewed for 6 months\./.test(b3[2].message), b3[2]?.message);

// 9. who is NOT reminded
const before = (await q("select count(*)::int n from notifications where type = 'faq_review'"))[0].n;
check("9. Helpdesk staff without the FAQ tag: nothing", (await call(HA, "faq_review_remind")).r === 0);
check("10. staff with no tag at all: nothing", (await call(PLAIN, "faq_review_remind")).r === 0);
const anon = await attempt(null, "select public.faq_review_remind() r", [], "anon");
check("11. a signed-out visitor cannot call it", anon.ok === false);
check("12. no other notice was added for anyone else", (await q("select count(*)::int n from notifications where type = 'faq_review'"))[0].n === before);

// 13. the reminder is for the caller only, with no link to a scholar or a chat
check("13. the notice belongs to the FAQ editor only and has no reference", (await q("select distinct user_id, reference_id from notifications where type = 'faq_review'")).every(r => r.user_id === FAQ && r.reference_id === ""));

// 14. the setting is followed: a long period means nothing is overdue
await q("update faq_items set last_reviewed_at = now() - interval '2 years' where id = $1", [f1]);
await q("update faq_items set last_reviewed_at = now() where id = $1", [f2]);
await q("update notifications set read = true, \"timestamp\" = now() - interval '9 days' where type = 'faq_review'");
await admin("faq_admin_save_settings", { ...(await admin("faq_admin_settings")).r, review_months: 36 });
check("14. with a 36-month setting a 2-year-old FAQ is not overdue: no reminder", (await call(FAQ, "faq_review_remind")).r === 0);
await admin("faq_admin_save_settings", { ...(await admin("faq_admin_settings")).r, review_months: 1 });
const one = await call(FAQ, "faq_review_remind");
check("15. with a 1-month setting it says 'month' (singular)", one.r === 1 && /for 1 month\./.test((await bell(FAQ)).at(-1).message));

// 16. undo and again
await db.exec(read(UNDO));
check("16. undo removes the function and the reminder notices", (await q("select count(*)::int n from pg_proc where proname = 'faq_review_remind'"))[0].n === 0 && (await q("select count(*)::int n from notifications where type = 'faq_review'"))[0].n === 0);
check("17. other notifications are untouched by the undo", (await q("select count(*)::int n from notifications"))[0].n === (await q("select count(*)::int n from notifications where type <> 'faq_review'"))[0].n);
await db.exec(read(UNDO));
await db.exec(read(FILE));
check("18. the file can be run again after an undo", (await call(FAQ, "faq_review_remind")).r === 1);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
