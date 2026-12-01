// scripts/bridgingdemo/start.mjs — try /bridging on this computer with a throwaway database. Nothing here can reach the real projects.
//   node scripts/bridgingdemo/start.mjs        then open  http://127.0.0.1:5173/bridging
// Everything entered is forgotten when it stops. One approved test teacher exists: username test.teacher, password Teacher#Demo26
// One test staff administrator for /bridging/admin: username test.admin, password Admin#Demo2026
// A second student (test.student2, same password) has already been confirmed by test.teacher and has answered a quest; test.student is still waiting.
// One test Grade 7 student: username test.student, password Student#26. Practice quests for today and a test come from bridging_phase3_test_content.sql.
// (Here the staff accounts of the main website are stand-ins in the same throwaway database.)
import { createServer } from "vite";
import fs from "node:fs";
import path from "node:path";
import { openBridgingDb, bridgingRegisterStandIn, bridgingAdminStandIn, addDemoStaff } from "./db.mjs";
import { startServer, hasVerifiedFactor } from "../../localdemo/server.mjs";
import { ANON_KEY, hashPassword } from "../../localdemo/jwt.mjs";
import { ROOT } from "../../localdemo/build.mjs";

const API_PORT = 54321, WEB_PORT = 5173;
// the website is pointed ONLY at this computer (these beat the values in .env.local)
process.env.VITE_BRIDGING_SUPABASE_URL = `http://127.0.0.1:${API_PORT}`;
process.env.VITE_BRIDGING_SUPABASE_ANON_KEY = ANON_KEY;
process.env.VITE_BRIDGING_TURNSTILE_SITE_KEY = "";
process.env.VITE_SUPABASE_URL = `http://127.0.0.1:${API_PORT}`;
process.env.VITE_SUPABASE_ANON_KEY = ANON_KEY;

const db = await openBridgingDb();
const teacher = (await db.query("insert into auth.users (email, encrypted_password) values ('test.teacher@bridging.cedo.local', $1) returning id", [hashPassword("Teacher#Demo26")])).rows[0].id;
const school = (await db.query("select id from bridging_schools where name = 'TEST National High School'")).rows[0].id;
await db.query("insert into bridging_profiles (user_id, role, username, last_name, first_name, middle_name, school_id, employee_id, status) values ($1, 'teacher', 'test.teacher', 'Reyes', 'Ana', 'N/A', $2, 'E-001', 'active')", [teacher, school]);
await db.query("insert into bridging_teacher_levels (teacher_id, level) select $1, unnest(array['g7','g8','g9','g10'])", [teacher]);
await db.query("insert into bridging_teacher_subjects (teacher_id, subject_key) values ($1, 'math')", [teacher]);
await db.query("insert into bridging_consents (user_id, notice_version) values ($1, 1)", [teacher]);

const student = (await db.query("insert into auth.users (email, encrypted_password) values ('test.student@bridging.cedo.local', $1) returning id", [hashPassword("Student#26")])).rows[0].id;
await db.query("insert into bridging_profiles (user_id, role, username, last_name, first_name, middle_name, school_id, level, status) values ($1, 'student', 'test.student', 'Cruz', 'Juan', 'N/A', $2, 'g7', 'active')", [student, school]);
await db.query("insert into bridging_consents (user_id, notice_version) values ($1, 1)", [student]);
await db.exec(fs.readFileSync(path.join(ROOT, "bridging_sql", "bridging_phase3_test_content.sql"), "utf8"));
await db.query("insert into bridging_links (student_id, teacher_id, status) values ($1, $2, 'pending')", [student, teacher]);
const student2 = (await db.query("insert into auth.users (email, encrypted_password) values ('test.student2@bridging.cedo.local', $1) returning id", [hashPassword("Student#26")])).rows[0].id;
await db.query("insert into bridging_profiles (user_id, role, username, last_name, first_name, middle_name, school_id, level, status) values ($1, 'student', 'test.student2', 'Lim', 'Maria', 'N/A', $2, 'g7', 'active')", [student2, school]);
await db.query("insert into bridging_consents (user_id, notice_version) values ($1, 1)", [student2]);
await db.query("insert into bridging_links (student_id, teacher_id, status) values ($1, $2, 'confirmed')", [student2, teacher]);
await db.transaction(async tx => {
  await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)", [student2, JSON.stringify({ sub: student2, role: "authenticated" })]);
  const set = (await tx.query("select id from bridging_sets where kind = 'quest' and subject_key = 'math' and tier = 'easy'")).rows[0].id;
  const id = (await tx.query("select bridging_start($1) r", [set])).rows[0].r;
  await tx.query("select bridging_answer($1, 1, 'B')", [id]);
  await tx.query("select bridging_answer($1, 2, 'A')", [id]);
});
await addDemoStaff(db, { username: "test.admin", password: "Admin#Demo2026" });
// the function signs the administrator in the same way the real one does: through the sign-in service
const signIn = async (email, password) => {
  const r = await fetch(`http://127.0.0.1:${API_PORT}/auth/v1/token?grant_type=password`, { method: "POST", headers: { "content-type": "application/json", apikey: ANON_KEY }, body: JSON.stringify({ email, password }) });
  const out = await r.json();
  return r.ok ? out : { error: out.msg ?? "sign-in failed" };
};
await startServer({ db, port: API_PORT, log: m => console.error(m), openFunctions: {
  "bridging-register": await bridgingRegisterStandIn(db),
  "bridging-admin": await bridgingAdminStandIn(db, { signIn, hasTwoStep: hasVerifiedFactor }),
} });
const vite = await createServer({ root: ROOT, server: { host: "127.0.0.1", port: WEB_PORT, strictPort: true }, logLevel: "warn" });
await vite.listen();
console.log(`Bridging demo running:  http://127.0.0.1:${WEB_PORT}/bridging`);
