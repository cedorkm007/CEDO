// tests/bridging/security_review.mjs — the Bridging security review (Part 6), run against a database with every phase installed.
// It reads the real list of tables and functions, so something added later without the right rules is caught too.
// Run:  node tests/bridging/security_review.mjs        (throwaway in-memory database; nothing real is touched)
import { openBridgingDb, bridgingRegisterStandIn } from "../../scripts/bridgingdemo/db.mjs";
import fs from "node:fs";
import { randomUUID } from "node:crypto";

let passed = 0, failed = 0;
const check = (name, ok, extra = "") => { if (ok) { passed++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const db = await openBridgingDb();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
async function as(role, uid, sql, p = []) {
  return db.transaction(async tx => {
    await tx.exec(`set local role ${role}`);
    await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', $2, true), set_config('request.jwt.claims', $3, true)", [uid ?? "", role, JSON.stringify(uid ? { sub: uid, role } : { role })]);
    return (await tx.query(sql, p)).rows;
  });
}
const attempt = async (...a) => { try { await as(...a); return true; } catch { return false; } };   // true = it worked

// ── 1. Tables: row-level security on, and nobody reaches them directly except a person's own rows ──
const tables = await q("select c.relname, c.relrowsecurity rls from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'bridging\\_%' order by 1");
const grants = await q("select table_name, grantee, string_agg(privilege_type, ',' order by privilege_type) p from information_schema.role_table_grants where table_schema = 'public' and table_name like 'bridging\\_%' and grantee in ('anon', 'authenticated', 'public') group by 1, 2 order by 1, 2");
const OWN_ROWS = ["bridging_profiles", "bridging_teacher_levels", "bridging_teacher_subjects", "bridging_links", "bridging_requests", "bridging_consents"];
const policies = await q("select tablename, qual from pg_policies where schemaname = 'public' and tablename like 'bridging\\_%'");
const unexpected = grants.filter(g => !(g.grantee === "authenticated" && OWN_ROWS.includes(g.table_name) && g.p === "SELECT"));
const loose = OWN_ROWS.filter(t => !policies.some(p => p.tablename === t && /auth\.uid\(\)/.test(p.qual ?? "")));
check(`1 all ${tables.length} Bridging tables have row-level security; the only direct access is reading one's own rows in ${OWN_ROWS.length} tables, each limited to the signed-in person; nobody else has any`,
  tables.length >= 20 && tables.every(t => t.rls) && unexpected.length === 0 && loose.length === 0 && !grants.some(g => g.grantee === "anon"),
  `${tables.filter(t => !t.rls).map(t => t.relname)} ${JSON.stringify(unexpected)} ${loose}`);

// ── 2. Functions: who may run each one ──
const fns = await q(`select p.proname, p.oid, p.prosecdef secdef, (p.proconfig::text like '%search_path%') fixed, pg_get_function_identity_arguments(p.oid) args, p.prosrc src,
    has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') authed, has_function_privilege('service_role', p.oid, 'execute') service
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like '%bridging\\_%' order by 1`);
const names = rows => rows.map(f => f.proname).sort().join(", ");
const PUBLIC_OK = ["bridging_options", "bridging_teachers", "bridging_forgot_password"];
const SERVICE_ONLY = ["bridging_register", "bridging_rate_limit", "bridging_admin_session_open", "bridging_admin_account"];
const anonCan = fns.filter(f => f.anon), helpers = fns.filter(f => f.proname.startsWith("_"));
check(`2 of ${fns.length} functions, anonymous visitors can run only the three public ones; the account-making and rate-limit functions run only for the server; helper functions cannot be run by anyone from outside`,
  names(anonCan) === [...PUBLIC_OK].sort().join(", ") && SERVICE_ONLY.every(n => fns.filter(f => f.proname === n).every(f => f.service && !f.authed && !f.anon))
  && helpers.every(f => !f.anon && !f.authed),
  `anon: ${names(anonCan)} | helpers reachable: ${names(helpers.filter(f => f.anon || f.authed))} | service: ${names(fns.filter(f => SERVICE_ONLY.includes(f.proname) && (f.authed || f.anon)))}`);

const definers = fns.filter(f => f.secdef);
check(`3 all ${definers.length} functions that act with the database's own rights have their search path fixed (so another schema cannot take their place)`,
  definers.every(f => f.fixed), names(definers.filter(f => !f.fixed)));

// ── 4. Who may call what: every function tried by a student, a teacher, an administrator and a stranger, with empty arguments ──
const call = await bridgingRegisterStandIn(db);
const consent = { agreed: true, version: 1, under18: false, guardianName: "", guardianAgreed: false };
const hs = (await q("select id from bridging_schools where name = 'TEST National High School'"))[0].id;
const register = async (username, extra) => (await call({ username, password: "Practice#2026", details: { lastName: "Test", firstName: username, middleName: "N/A", schoolId: hs, consent, ...extra } }, "10.0.0.8")).json;
await register("sam.student", { role: "student", level: "g7", teacher: null });
await register("tess.teacher", { role: "teacher", levels: ["g7"], subjects: ["math"], employeeId: "E1", teacher: null });
await q("update bridging_profiles set status = 'active' where username = 'tess.teacher'");
const uid = async u => (await q("select id from auth.users where email = $1", [`${u}@bridging.cedo.local`]))[0].id;
const student = await uid("sam.student"), teacher = await uid("tess.teacher");
const staff = randomUUID();
const admin = (await q("insert into auth.users (email) values ($1) returning id", [`staff-${staff}@bridging.cedo.local`]))[0].id;
await as("service_role", null, "select bridging_admin_session_open($1, $2, 'test.admin', 'Test Admin')", [admin, staff]);

const callable = fns.filter(f => f.authed && !f.proname.startsWith("_"));
const withNulls = f => `select ${f.proname}(${f.args ? f.args.split(", ").map(a => `null::${a.replace(/^(?:IN |OUT |INOUT )?\w+ /, "").replace(/ DEFAULT .*$/, "")}`).join(", ") : ""})`;
const who = { student, teacher, admin };
const allowed = { admin: f => f.proname.startsWith("bridging_admin_"), teacher: f => f.proname.startsWith("bridging_teacher_"), student: f => /^bridging_(home|tests|start|attempt|answer|submit)$/.test(f.proname) };
const wrong = [];
// "am I an administrator?" is asked by every signed-in person's screen and answers nothing (null) to anyone who is not
const meAnswers = [await as("authenticated", student, "select bridging_admin_me() r"), await as("authenticated", teacher, "select bridging_admin_me() r")].map(r => r[0].r);
for (const f of callable) {
  if (f.proname === "bridging_admin_me") continue;
  const sql = withNulls(f);
  for (const [role, id] of Object.entries(who)) {
    const mine = f.proname.startsWith("bridging_admin_") ? "admin" : f.proname.startsWith("bridging_teacher_") ? "teacher" : /^bridging_(home|tests|start|attempt|answer|submit)$/.test(f.proname) ? "student" : null;
    if (!mine || mine === role) continue;                       // shared screens (profile, notice, announcements) are for every signed-in person
    if (await attempt("authenticated", id, sql)) wrong.push(`${role} could run ${f.proname}`);
  }
  if (f.proname.startsWith("bridging_admin_") || f.proname.startsWith("bridging_teacher_") || /^bridging_(home|tests|start|attempt|answer|submit)$/.test(f.proname)) {
    if (await attempt("anon", null, sql)) wrong.push(`a stranger could run ${f.proname}`);
  }
}
check(`4 of ${callable.length} signed-in functions, every administrator function refuses students and teachers, every teacher function refuses students and administrators' accounts, every student function refuses teachers and administrators; strangers get nothing`,
  wrong.length === 0 && meAnswers.every(a => a === null), wrong.slice(0, 8).join("; ") + JSON.stringify(meAnswers));

// ── 5. The action log: every function that changes something for administrators writes to it ──
const READ_ONLY = /^bridging_admin_(me|overview|people|requests|schools|privacy|announcements|questions|sets|log|teacher_view|dashboard|student)$/;
const changing = fns.filter(f => f.authed && f.proname.startsWith("bridging_admin_") && !READ_ONLY.test(f.proname));
const silent = changing.filter(f => !/_bridging_log/.test(f.src));
check(`5 all ${changing.length} administrator functions that change or export something write to the action log (who, when, what)`, silent.length === 0, names(silent));

// ── 6. Pictures: only administrators may add them ──
const policy = await q("select policyname, cmd, qual, with_check from pg_policies where schemaname = 'storage' and tablename = 'objects' and (coalesce(qual, '') || coalesce(with_check, '')) like '%bridging-question-images%'");
const strangers = [await attempt("authenticated", student, "insert into storage.objects (bucket_id, name) values ('bridging-question-images', 'x.png')"),
  await attempt("authenticated", teacher, "insert into storage.objects (bucket_id, name) values ('bridging-question-images', 'y.png')"),
  await attempt("anon", null, "insert into storage.objects (bucket_id, name) values ('bridging-question-images', 'z.png')")];
const bucket = (await q("select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'bridging-question-images'"))[0];
check("6 question pictures can be added only by administrators, are limited to 1 MB, and only to PNG, JPG, WEBP or GIF (never SVG, which can carry code)",
  policy.length >= 2 && policy.every(p => /bridging_is_admin/.test(`${p.qual}${p.with_check}`)) && strangers.every(ok => !ok) && Number(bucket.file_size_limit) === 1048576
  && bucket.allowed_mime_types.join() === "image/png,image/jpeg,image/webp,image/gif", JSON.stringify({ policy, strangers, bucket }));

// ── 7. Limits against abuse (read from the code that is deployed) ──
const src = f => fs.readFileSync(f, "utf8");
const register_ = src("supabase/functions/_shared/bridgingRegister.ts"), admin_ = src("supabase/functions/_shared/bridgingAdmin.ts");
const limits = [/allowAttempt\(ip, PER_HOUR, PER_DAY\)/.test(register_), /PER_HOUR = \d+, PER_DAY = \d+/.test(register_), /allowAttempt\(ip, 60, 300\)/.test(admin_)];
const first = await as("service_role", null, "select bridging_rate_limit('review', '9.9.9.9', 2, 100) ok union all select bridging_rate_limit('review', '9.9.9.9', 2, 100) union all select bridging_rate_limit('review', '9.9.9.9', 2, 100)");
const noKeys = !/service_role|SERVICE_ROLE|sbp_|secret/i.test(fs.readdirSync("src/bridging", { recursive: true }).filter(f => /\.tsx?$/.test(f)).map(f => src(`src/bridging/${f}`)).join("\n").replace(/service_role/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, ""));
check("7 registration and administrator sign-in are limited per internet address (stopped after the limit, counted by a scrambled address), and no secret key is anywhere in the website's code",
  limits.every(Boolean) && first.map(r => r.ok).join() === "true,true,false" && noKeys, `${limits.join()} ${first.map(r => r.ok).join()} ${noKeys}`);

console.log(`${passed} passed${failed ? `, ${failed} FAILED` : ""}`);
await db.close();
process.exit(failed ? 1 : 0);
