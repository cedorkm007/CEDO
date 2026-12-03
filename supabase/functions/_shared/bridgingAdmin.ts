// The steps behind the server function "bridging-admin", with no remote imports and no Deno-only calls, so the SAME code runs in the function, the local
// demo and the tests.
//   session         A CEDO staff member who signed in on the MAIN website, and has the tag bridging_admin there, gets an 8-hour administrator sign-in
//                   in the Bridging project. The staff password is never sent here, only the proof of the sign-in.
//   reset_password  An administrator gets a temporary password for a student or teacher (shown once; must be changed at the next sign-in).
//   delete_account  An administrator deletes a student or teacher account for good.
//   teacher_reset_password  A teacher gives a temporary password to a student they confirmed (the database checks the link and writes the action log).
import { generateTemporaryPassword } from "./passwordPolicy.ts";

export const ADMIN_TAG = "bridging_admin";
export const adminEmail = (staffId: string) => `staff-${staffId.toLowerCase()}@bridging.cedo.local`;

export interface MainUser { id: string; twoStep: boolean }

export interface BridgingAdminDeps {
  /** false when this is not a Bridging database with Phase 2 installed. */
  isReady(): Promise<boolean>;
  allowAttempt(ip: string, perHour: number, perDay: number): Promise<boolean>;
  /** The MAIN website, asked with the staff member's own sign-in (it can only see what that person may see). */
  main: {
    user(token: string): Promise<MainUser | null>;
    profile(token: string, userId: string): Promise<{ username: string; name: string } | null>;
    hasTag(token: string, userId: string, tag: string): Promise<boolean>;
    passwordChangeRequired(token: string): Promise<boolean>;
  };
  /** The Bridging project. */
  findAdminAccount(email: string): Promise<string | null>;
  createAccount(email: string, password: string): Promise<{ id: string } | { error: string }>;
  setPassword(userId: string, password: string): Promise<{ error?: string }>;
  signIn(email: string, password: string): Promise<{ access_token: string; refresh_token: string } | { error: string }>;
  openSession(userId: string, staffId: string, username: string, name: string): Promise<{ error?: string }>;
  /** Whether the person calling (their Bridging sign-in) is a current administrator. */
  isAdmin(callerToken: string): Promise<boolean>;
  /** Only students and teachers: administrators' own accounts have no profile and can never be reset or deleted from here. */
  hasProfile(userId: string): Promise<boolean>;
  /** Whether the person calling is an approved teacher with this student among their confirmed students. */
  isTeacherOf(callerToken: string, userId: string): Promise<boolean>;
  afterTeacherReset(callerToken: string, userId: string): Promise<{ error?: string }>;
  afterReset(callerToken: string, userId: string): Promise<{ error?: string }>;
  beforeDelete(callerToken: string, userId: string): Promise<{ error?: string }>;
  deleteAccount(userId: string): Promise<{ error?: string }>;
}

export interface AdminOutcome { status: number; json: Record<string, unknown> }
const fail = (status: number, error: string): AdminOutcome => ({ status, json: { error } });
const done = (json: Record<string, unknown>): AdminOutcome => ({ status: 200, json });

/** "aal2" in a sign-in token means the person also typed the code from their authenticator app. The token is checked by main.user() first. */
export function assuranceLevel(token: string): string | null {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, "="))).aal ?? null;
  } catch {
    return null;
  }
}

/** A long random password that nobody ever sees: it is replaced at every administrator sign-in. */
function hiddenPassword(): string {
  const bytes = new Uint8Array(24);
  globalThis.crypto.getRandomValues(bytes);
  return `Aa1-${Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("")}`;
}

async function openAdminSession(body: Record<string, unknown>, ip: string, deps: BridgingAdminDeps): Promise<AdminOutcome> {
  if (!(await deps.allowAttempt(ip, 60, 300))) return fail(429, "Too many sign-in attempts from this connection. Please wait a while and try again.");
  const token = String(body.mainToken ?? "");
  const staff = token ? await deps.main.user(token) : null;
  if (!staff) return fail(401, "Your staff sign-in could not be checked. Please sign in again.");
  if (staff.twoStep && assuranceLevel(token) !== "aal2") return fail(403, "Enter the code from your authenticator app to continue.");
  if (await deps.main.passwordChangeRequired(token)) return fail(403, "Please sign in to the main CEDO website and choose a new password first.");
  const profile = await deps.main.profile(token, staff.id);
  if (!profile) return fail(403, "This is not a CEDO staff account.");
  if (!(await deps.main.hasTag(token, staff.id, ADMIN_TAG))) return fail(403, "This staff account does not have the Bridging admin role. Ask it.admin1 to add it.");

  const email = adminEmail(staff.id);
  const password = hiddenPassword();
  let userId = await deps.findAdminAccount(email);
  if (userId) {
    if ((await deps.setPassword(userId, password)).error) return fail(500, "Couldn't open the administrator sign-in. Please try again.");
  } else {
    const made = await deps.createAccount(email, password);
    if ("error" in made) return fail(500, "Couldn't open the administrator sign-in. Please try again.");
    userId = made.id;
  }
  // recorded first, so the sign-in that follows is already an administrator's
  if ((await deps.openSession(userId, staff.id, profile.username, profile.name || profile.username)).error) return fail(500, "Couldn't open the administrator sign-in. Please try again.");
  const session = await deps.signIn(email, password);
  if ("error" in session) return fail(500, "Couldn't open the administrator sign-in. Please try again.");
  return done({ access_token: session.access_token, refresh_token: session.refresh_token });
}

export async function handleBridgingAdmin(body: Record<string, unknown>, ip: string, callerToken: string, deps: BridgingAdminDeps): Promise<AdminOutcome> {
  const action = String(body.action ?? "");
  if (!(await deps.isReady())) return fail(500, "The administrator side is not set up yet (run bridging_phase2_setup.sql in the Bridging project).");
  if (action === "session") return openAdminSession(body, ip, deps);
  if (action !== "reset_password" && action !== "delete_account" && action !== "teacher_reset_password") return fail(400, "Unknown request.");

  if (action === "teacher_reset_password") {
    const student = String(body.userId ?? "");
    if (!(await deps.allowAttempt(ip, 60, 300))) return fail(429, "Too many attempts from this connection. Please wait a while and try again.");
    if (!callerToken || !/^[0-9a-f-]{36}$/i.test(student) || !(await deps.isTeacherOf(callerToken, student))) return fail(403, "You can only give a new password to a student you confirmed.");
    const password = generateTemporaryPassword();
    if ((await deps.setPassword(student, password)).error) return fail(500, "Couldn't reset the password. Please try again.");
    const noted = await deps.afterTeacherReset(callerToken, student);
    return done({ password, warning: noted.error ? "The password was reset, but it could not be noted. The student is not forced to change it." : undefined });
  }

  if (!callerToken || !(await deps.isAdmin(callerToken))) return fail(403, "Your administrator sign-in has expired. Please sign in again.");
  const userId = String(body.userId ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(userId) || !(await deps.hasProfile(userId))) return fail(404, "That account was not found.");

  if (action === "reset_password") {
    const password = generateTemporaryPassword();
    if ((await deps.setPassword(userId, password)).error) return fail(500, "Couldn't reset the password. Please try again.");
    const noted = await deps.afterReset(callerToken, userId);
    return done({ password, warning: noted.error ? "The password was reset, but it could not be noted. The person is not forced to change it." : undefined });
  }
  const noted = await deps.beforeDelete(callerToken, userId);
  if (noted.error) return fail(400, noted.error);
  if ((await deps.deleteAccount(userId)).error) return fail(500, "Couldn't delete the account. Please try again.");
  return done({ ok: true });
}
