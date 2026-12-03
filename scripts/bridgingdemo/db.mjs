// scripts/bridgingdemo/db.mjs — a private, in-memory stand-in for the NEW Bridging Supabase project (for tests and the local demo).
// It has the parts of Supabase the Bridging SQL relies on, then runs the same setup files you run on the real project.
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import fs from "node:fs";
import path from "node:path";
import { splitSql } from "../../localdemo/sqlsplit.mjs";
import { ROOT } from "../../localdemo/build.mjs";
import { hashPassword, verify } from "../../localdemo/jwt.mjs";
import { build } from "esbuild";
import os from "node:os";
import { pathToFileURL } from "node:url";

/** The server function "bridging-register" running against the private database: the same steps (supabase/functions/_shared/bridgingRegister.ts). */
export async function bridgingRegisterStandIn(db, { turnstile = null } = {}) {
  const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "bridging-fn-")), "register.mjs");
  await build({ entryPoints: [path.join(ROOT, "supabase/functions/_shared/bridgingRegister.ts")], bundle: true, format: "esm", platform: "node", outfile, logLevel: "error" });
  const { handleBridgingRegister } = await import(pathToFileURL(outfile).href);
  const asService = (sql, params) => db.transaction(async tx => { await tx.exec("set local role service_role"); return (await tx.query(sql, params)).rows; });
  const deps = {
    isBridgingDatabase: async () => (await db.query("select to_regprocedure('public.bridging_register(uuid,jsonb)') is not null ok")).rows[0].ok,
    allowAttempt: async (ip, perHour, perDay) => (await asService("select bridging_rate_limit('register', $1, $2, $3) ok", [ip, perHour, perDay]))[0].ok,
    turnstile,
    createUser: async (email, password) => {
      try { return (await db.query("insert into auth.users (email, encrypted_password) values ($1, $2) returning id", [email, hashPassword(password)])).rows[0]; }
      catch (e) { return { error: /duplicate|unique/i.test(e.message) ? "User already registered" : e.message }; }
    },
    register: async (userId, details) => {
      try { return { duplicate: (await asService("select bridging_register($1, $2::jsonb) r", [userId, JSON.stringify(details)]))[0].r.duplicate === true }; }
      catch (e) { return { error: e.message }; }
    },
    deleteUser: async userId => { await db.query("delete from auth.users where id = $1", [userId]); },
  };
  return (body, ip) => handleBridgingRegister(body, ip, deps);
}

// Stand-ins for the parts of the MAIN website that the administrator sign-in asks: staff accounts and their tags (demo and tests only).
export async function addDemoStaff(db, { username, password, firstName = "Test", lastName = "Admin", tags = ["bridging_admin"] }) {
  await db.exec(`create table if not exists public.users (id uuid primary key, username text, email text, first_name text, last_name text);
    create table if not exists public.staff_account_tags (staff_id uuid, tag_key text);`);
  const email = `${username}@staff.example.test`;
  const id = (await db.query("insert into auth.users (email, encrypted_password) values ($1, $2) returning id", [email, hashPassword(password)])).rows[0].id;
  await db.query("insert into public.users (id, username, email, first_name, last_name) values ($1, $2, $3, $4, $5)", [id, username, email, firstName, lastName]);
  for (const tag of tags) await db.query("insert into public.staff_account_tags (staff_id, tag_key) values ($1, $2)", [id, tag]);
  return { id, email };
}

/** The server function "bridging-admin" running against the private database (supabase/functions/_shared/bridgingAdmin.ts). */
export async function bridgingAdminStandIn(db, { signIn, hasTwoStep = () => false }) {
  const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "bridging-fn-")), "admin.mjs");
  await build({ entryPoints: [path.join(ROOT, "supabase/functions/_shared/bridgingAdmin.ts")], bundle: true, format: "esm", platform: "node", outfile, logLevel: "error" });
  const { handleBridgingAdmin } = await import(pathToFileURL(outfile).href);
  const as = (role, uid, sql, params) => db.transaction(async tx => {
    await tx.exec(`set local role ${role}`);
    await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', $2, true), set_config('request.jwt.claims', $3, true)", [uid, role, JSON.stringify(uid ? { sub: uid, role } : { role })]);
    return (await tx.query(sql, params)).rows;
  });
  const service = async (sql, params) => (await as("service_role", "", sql, params))[0];
  const caller = token => verify(token)?.sub ?? "";
  const asCaller = async (token, sql, params) => {
    try { return { value: (await as("authenticated", caller(token), sql, params))[0] }; } catch (e) { return { error: e.message }; }
  };
  const rows = async (sql, params) => (await db.query(sql, params)).rows;
  const deps = {
    isReady: async () => (await rows("select to_regprocedure('public.bridging_admin_account(text)') is not null ok"))[0].ok,
    allowAttempt: async (ip, perHour, perDay) => (await service("select bridging_rate_limit('admin_session', $1, $2, $3) ok", [ip, perHour, perDay])).ok,
    main: {
      user: async token => { const id = caller(token); return id ? { id, twoStep: hasTwoStep(id) } : null; },
      profile: async (_token, id) => { const u = (await rows("select * from public.users where id = $1", [id]))[0]; return u ? { username: u.username, name: `${u.first_name} ${u.last_name}` } : null; },
      hasTag: async (_token, id, tag) => (await rows("select 1 from public.staff_account_tags where staff_id = $1 and tag_key = $2", [id, tag])).length > 0,
      passwordChangeRequired: async () => false,
    },
    findAdminAccount: async email => (await service("select bridging_admin_account($1) r", [email])).r,
    createAccount: async (email, password) => (await rows("insert into auth.users (email, encrypted_password) values ($1, $2) returning id", [email, hashPassword(password)]))[0],
    setPassword: async (id, password) => { await db.query("update auth.users set encrypted_password = $2 where id = $1", [id, hashPassword(password)]); return {}; },
    signIn,
    openSession: async (...args) => { try { await service("select bridging_admin_session_open($1, $2, $3, $4)", args); return {}; } catch (e) { return { error: e.message }; } },
    isAdmin: async token => { const r = await asCaller(token, "select bridging_admin_me() r"); return !!r.value?.r; },
    hasProfile: async id => (await rows("select 1 from public.bridging_profiles where user_id = $1", [id])).length > 0,
    isTeacherOf: async (token, id) => { const r = await asCaller(token, "select bridging_teacher_can_reset($1) r", [id]); return r.value?.r === true; },
    afterTeacherReset: async (token, id) => ({ error: (await asCaller(token, "select bridging_teacher_after_reset($1)", [id])).error }),
    afterReset: async (token, id) => ({ error: (await asCaller(token, "select bridging_admin_after_reset($1)", [id])).error }),
    beforeDelete: async (token, id) => ({ error: (await asCaller(token, "select bridging_admin_before_delete($1)", [id])).error }),
    deleteAccount: async id => { await db.query("delete from auth.users where id = $1", [id]); return {}; },
  };
  return (body, ip, bearer) => handleBridgingAdmin(body, ip, bearer ?? "", deps);
}

export async function openBridgingDb({ install = true } = {}) {
  const db = new PGlite("memory://", { extensions: { pg_trgm, pgcrypto } });
  await db.waitReady;
  for (const stmt of splitSql(fs.readFileSync(path.join(ROOT, "localdemo/stubs.sql"), "utf8"))) await db.exec(stmt);
  if (install) for (const file of ["bridging_phase1_setup.sql", "bridging_phase1_test_schools.sql", "bridging_phase2_setup.sql", "bridging_phase3_setup.sql", "bridging_phase4_setup.sql", "bridging_phase5_setup.sql"]) await db.exec(fs.readFileSync(path.join(ROOT, "bridging_sql", file), "utf8"));
  return db;
}
