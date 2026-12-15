// tests/financial-assistance/contact_remarks_db_tests.mjs — Financial Assistance: contact number and remarks (supabase_migration_financial_assistance_contact_remarks.sql)
// Run:  node tests/financial-assistance/contact_remarks_db_tests.mjs
import { buildDb } from "../../localdemo/build.mjs";
import { seedDb, seedId } from "../../localdemo/seed.mjs";
import fs from "node:fs";

let passed = 0, failed = 0;
const check = (name, ok, extra = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const { db } = await buildDb({ dataDir: "memory://", writeReport: false });
await seedDb(db);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const read = f => fs.readFileSync(f, "utf8");
const FILE = "supabase_migration_financial_assistance_contact_remarks.sql", UNDO = "undo_financial_assistance_contact_remarks.sql";
async function as(uid, sql, params = []) {
  return db.transaction(async tx => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claims', $2, true)", [uid, JSON.stringify({ sub: uid, role: "authenticated" })]);
    return (await tx.query(sql, params)).rows;
  });
}
const attempt = async (uid, sql, params = []) => { try { return { ok: true, rows: await as(uid, sql, params) }; } catch (e) { return { ok: false, msg: String(e.message) }; } };
await db.exec(read(FILE)); await db.exec(read(FILE));      // twice: safe
const STAFF = seedId("staff:demo.sead"), PLAIN = seedId("staff:demo.plain");
await q("insert into staff_account_tags (staff_id, tag_key) values ($1, 'financial_assistance') on conflict do nothing", [STAFF]);

const period = (await attempt(STAFF, "select public.create_financial_assistance_period('2030-2031', '1st Semester') id")).rows?.[0]?.id;
const made = await attempt(STAFF, "select * from public.create_financial_assistance_applicant($1, 'TEST Applicant', null, null, null, null, null, 'Walk-in', null, null, null, null, null, null, null)", [period]);
const id = made.rows?.[0]?.id, ref = made.rows?.[0]?.reference_number;
const set = (uid, sql, params) => attempt(uid, `update financial_assistance_applicants set ${sql} where id = $1 returning id`, [id, ...params]);
const num = await set(STAFF, "contact_number = $2", ["09171234567"]), rem = await set(STAFF, "remarks = $2", ["Bring the school ID"]);
const got = (await attempt(STAFF, "select contact_number, remarks from financial_assistance_applicants where id = $1", [id])).rows?.[0];
check("1 Financial Assistance staff add an applicant, then save and read the contact number and the remarks", num.ok && num.rows.length === 1 && rem.ok && rem.rows.length === 1 && got?.contact_number === "09171234567" && got?.remarks === "Bring the school ID", `${made.msg ?? ""} ${num.msg ?? ""} ${JSON.stringify(got)}`);

const other = await set(PLAIN, "remarks = $2", ["changed"]), peek = await attempt(PLAIN, "select contact_number, remarks from financial_assistance_applicants where id = $1", [id]);
check("2 staff without the Financial Assistance tag can neither read nor change them", (!other.ok || other.rows.length === 0) && (!peek.ok || peek.rows.length === 0)
  && (await q("select remarks from financial_assistance_applicants where id = $1", [id]))[0].remarks === "Bring the school ID", JSON.stringify([other, peek]));

const pub = (await q("select public.get_financial_assistance_status($1) s", [ref]))[0].s;
check("3 the public status page (QR code) does not show the contact number or the remarks", pub.found === true && !JSON.stringify(pub).includes("09171234567") && !JSON.stringify(pub).includes("school ID"), JSON.stringify(pub));

let refused = "";
try { await db.exec(read(UNDO)); } catch (e) { refused = String(e.message); await db.exec("rollback"); }
check("4 the undo stops while something is saved, so nothing typed is lost", /STOPPED/.test(refused) && (await q("select remarks from financial_assistance_applicants where id = $1", [id]))[0].remarks === "Bring the school ID", refused);
await q("update financial_assistance_applicants set contact_number = null, remarks = null");
await db.exec(read(UNDO));
const cols = await q("select column_name from information_schema.columns where table_name = 'financial_assistance_applicants' and column_name in ('contact_number', 'remarks')");
check("5 with nothing saved the undo removes the two columns; the applicant stays", cols.length === 0 && (await q("select name from financial_assistance_applicants where id = $1", [id])).length === 1, JSON.stringify(cols));

console.log(`\n${passed} passed${failed ? `, ${failed} FAILED` : ""}`);
process.exit(failed ? 1 : 0);
