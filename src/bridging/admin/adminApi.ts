// What the administrator screens ask of the databases. Staff sign in against the MAIN CEDO website's sign-in (their staff account); the server function
// "bridging-admin" checks the staff account there and gives back an administrator sign-in for the Bridging database. Everything else is Bridging only.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { db } from "../api";
import { authMessage } from "../logic";
import type { QuestionDraft } from "./adminLogic";

const MAIN_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? "";
const MAIN_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? "";

export type Answer<T> = { ok: true; data: T } | { ok: false; error: string };

const friendly = (message: string) => (/failed to fetch|network/i.test(message) ? "Couldn't reach the server. Check your connection and try again." : message);

async function rpc<T = unknown>(fn: string, args?: Record<string, unknown>): Promise<Answer<T>> {
  const { data, error } = await db.rpc(fn, args);
  if (!error) return { ok: true, data: data as T };
  // the 8-hour administrator sign-in ran out (or was never there): back to the sign-in screen
  if (/administrator sign-in has expired/i.test(error.message)) await db.auth.signOut({ scope: "local" });
  return { ok: false, error: friendly(error.message) };
}

// ── Signing in with the staff account ──
export interface StaffSignIn { client: SupabaseClient }
export type StaffStep = { ok: true; client: SupabaseClient; needsCode: boolean } | { ok: false; error: string };

export async function staffSignIn(loginName: string, password: string): Promise<StaffStep> {
  if (!MAIN_URL || !MAIN_KEY) return { ok: false, error: "The main website's settings are missing, so staff cannot sign in here." };
  // nothing about this sign-in is kept in the browser, and it never touches the sign-in of the main website
  const client = createClient(MAIN_URL, MAIN_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "bridging-admin-main" } });
  let email = loginName.trim();
  if (!email.includes("@")) {
    const { data, error } = await client.rpc("resolve_staff_login_email", { p_username: email });
    if (error && /too many attempts/i.test(error.message)) return { ok: false, error: "Too many attempts. Please wait a few minutes and try again." };
    email = (data as string | null) ?? "";
  }
  if (!email) return { ok: false, error: "Incorrect username or password." };
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) return { ok: false, error: authMessage(error) };
  const { data: level } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
  return { ok: true, client, needsCode: level?.nextLevel === "aal2" && level.currentLevel !== "aal2" };
}

export async function staffCode(client: SupabaseClient, code: string): Promise<string> {
  const { data } = await client.auth.mfa.listFactors();
  const factor = data?.totp?.[0];
  if (!factor) return "No authenticator app is set up for this account.";
  const { error } = await client.auth.mfa.challengeAndVerify({ factorId: factor.id, code: code.trim() });
  return error ? "That code is not right. Check your authenticator app and try again." : "";
}

/** Says WHY the server function could not be used, so the person (or whoever sets it up) is not left guessing. */
export async function explainFunctionError(error: unknown): Promise<string> {
  const res = (error as { context?: unknown }).context;
  if (!(res instanceof Response)) {
    // no answer at all: the browser could not reach the function (offline, blocked, or the function is not on that project)
    return "Couldn't reach the administrator service (no answer came back). Check your internet connection. If it keeps happening, the bridging-admin function may not be set up on the Bridging project.";
  }
  const text = await res.text().catch(() => "");
  let body: { error?: string; message?: string; code?: string | number } | null = null;
  try { body = JSON.parse(text); } catch { /* not JSON */ }
  if (body?.error) return body.error;                         // a message the function itself wrote
  const detail = String(body?.message ?? body?.code ?? text ?? "").trim().slice(0, 160);
  if (res.status === 404) return "The administrator service is not installed on the Bridging project (the function bridging-admin was not found). It needs to be deployed there.";
  if (res.status === 401 || /invalid jwt/i.test(detail)) return "The administrator service refused the request (\"Invalid JWT\"). It was probably deployed without --no-verify-jwt: deploy bridging-admin again with that option.";
  if (res.status >= 500) return `The administrator service failed to start or crashed (error ${res.status}${detail ? `: ${detail}` : ""}). Check its logs in the Bridging project under Edge Functions.`;
  return `The administrator service answered with error ${res.status}${detail ? `: ${detail}` : ""}.`;
}

async function callAdminFunction<T>(body: Record<string, unknown>): Promise<Answer<T>> {
  const { data, error } = await db.functions.invoke("bridging-admin", { body });
  if (error) return { ok: false, error: await explainFunctionError(error) };
  const answer = data as { error?: string };
  return answer?.error ? { ok: false, error: answer.error } : { ok: true, data: data as T };
}

/** Exchanges the finished staff sign-in for an administrator sign-in. Returns "" when it worked. */
export async function openAdminSession(client: SupabaseClient): Promise<string> {
  const token = (await client.auth.getSession()).data.session?.access_token;
  if (!token) return "Please sign in again.";
  await db.auth.signOut({ scope: "local" });
  const out = await callAdminFunction<{ access_token: string; refresh_token: string }>({ action: "session", mainToken: token });
  // only this temporary sign-in is ended; the staff member stays signed in on the main website
  await client.auth.signOut({ scope: "local" });
  if (out.ok === false) return out.error;
  const { error } = await db.auth.setSession({ access_token: out.data.access_token, refresh_token: out.data.refresh_token });
  return error ? "Couldn't open the administrator sign-in. Please try again." : "";
}

export interface AdminMe { name: string; username: string; until: string }
export const fetchAdminMe = async (): Promise<AdminMe | null> => {
  const { data, error } = await db.rpc("bridging_admin_me");
  return error ? null : ((data as AdminMe | null) ?? null);
};

// ── Overview, people, requests ──
export interface Overview { students: number; teachers: number; pendingTeachers: number; requests: number; schools: number; publishedQuestions: number; draftQuestions: number; sets: number }
export const overview = () => rpc<Overview>("bridging_admin_overview");

export interface Person {
  userId: string; username: string; lastName: string; firstName: string; middleName: string; school: string; schoolListed: boolean; level: string | null;
  status: string; createdAt: string; contactEmail: string | null; employeeId: string | null; workEmail: string | null; levels: string[]; subjects: string[];
  teacher: string | null; under18: boolean | null;
}
export interface PeopleFilter { role: "student" | "teacher"; search: string; school: string; level: string; status: string; teacher: string }
export const people = (f: PeopleFilter, limit: number, offset: number) => rpc<{ total: number; rows: Person[] }>("bridging_admin_people", {
  p_role: f.role, p_search: f.search, p_school: f.school || null, p_level: f.level || null, p_status: f.status || null, p_teacher: f.teacher || null, p_limit: limit, p_offset: offset,
});
export const decideTeacher = (userId: string, approve: boolean) => rpc("bridging_admin_decide_teacher", { p_user: userId, p_approve: approve });
export const setActive = (userId: string, active: boolean) => rpc("bridging_admin_set_active", { p_user: userId, p_active: active });
export const resetPassword = (userId: string) => callAdminFunction<{ password: string; warning?: string }>({ action: "reset_password", userId });
export const deleteAccount = (userId: string) => callAdminFunction<{ ok: true }>({ action: "delete_account", userId });

export interface AccountRequest { id: string; kind: string; details: { name?: string; schoolId?: string; reason?: string }; createdAt: string; userId: string; username: string; name: string; role: string; level: string | null; school: string }
export const requests = () => rpc<AccountRequest[]>("bridging_admin_requests");
export const handleRequest = (id: string, approve: boolean, schoolId?: string) => rpc("bridging_admin_handle_request", { p_request: id, p_approve: approve, p_school: schoolId || null });

// ── Schools, privacy, announcements, log ──
export interface AdminSchool { id: string; name: string; jhs: boolean; shs: boolean; college: boolean; als: boolean; active: boolean; people: number }
export const schools = () => rpc<AdminSchool[]>("bridging_admin_schools");
export const saveSchool = (p: Partial<AdminSchool>) => rpc<string>("bridging_admin_save_school", { p });

export interface Privacy { settings: { dpoName: string; dpoEmail: string; retention: string; under18Mode: "guardian" | "notice" }; notice: { version: number; en: string; ceb: string; publishedAt: string } }
export const privacy = () => rpc<Privacy>("bridging_admin_privacy");
export const saveSettings = (p: Privacy["settings"]) => rpc("bridging_admin_save_settings", { p });
export const publishNotice = (en: string, ceb: string) => rpc<number>("bridging_admin_publish_notice", { p_en: en, p_ceb: ceb });

export interface Announcement { id: string; title: string; body: string; urgent: boolean; audience: string; schoolId: string | null; school: string | null; level: string | null; by: string; createdAt: string; archived: boolean }
export const announcements = () => rpc<Announcement[]>("bridging_admin_announcements");
export const postAnnouncement = (p: Record<string, unknown>) => rpc<string>("bridging_admin_post_announcement", { p });
export const removeAnnouncement = (id: string) => rpc("bridging_admin_archive_announcement", { p_id: id });

export interface LogEntry { id: number; at: string; admin_name: string; action: string; target: string; details: Record<string, unknown> }
export const auditLog = (limit: number, offset: number) => rpc<{ total: number; rows: LogEntry[] }>("bridging_admin_log", { p_limit: limit, p_offset: offset });

// ── Monitoring ──
export interface Dashboard {
  registered: number; newStudents: number; testsHidden: boolean; active: number; answers: number;
  questsDone: number; questAverage: number | null; testsDone: number; testAverage: number | null;
  subjects: { subject: string; quests: number; average: number }[];
  days: { date: string; active: number; answers: number }[];
  prePost: { kind: string; pairs: number; pre: number; post: number; change: number }[];
  missed: { questionId: string; subject: string; level: string; topic: string | null; question: string; answer: string; answered: number; wrong: number; wrongPercent: number }[];
  helpCount: number;
  help: { userId: string; name: string; level: string; school: string; teacher: string | null; average: number | null; quests: number | null; lastActive: string | null; reasons: string[] }[];
}
export const dashboard = (filter: Record<string, string>) => rpc<Dashboard>("bridging_admin_dashboard", { p_filter: filter });

export interface StudentDetail {
  name: string; username: string; level: string; status: string; createdAt: string; school: string; teacher: string | null; lastActive: string | null; minutes30: number;
  days: { date: string; answers: number }[];
  quests: { date: string; subject: string; tier: string; tries: number; correct: number; total: number }[];
  tests: { title: string; testType: string; correct: number; total: number; at: string }[];
}
export const studentDetail = (id: string) => rpc<StudentDetail>("bridging_admin_student", { p_user: id });

export interface ExportStudent { name: string; username: string; level: string; registeredAt: string; school: string; teacher: string | null; lastActive: string | null; quests: number; questAverage: number | null; tests: number; testAverage: number | null; minutes30: number }
export interface ExportQuestion { subject: string; level: string; tier: string; topic: string | null; question: string; answer: string; answered: number; wrong: number; wrongPercent: number }
export const exportStudents = (filter: Record<string, string>, offset: number) => rpc<{ total: number; rows: ExportStudent[] }>("bridging_admin_export_students", { p_filter: filter, p_limit: 1000, p_offset: offset });
export const exportQuestions = (filter: Record<string, string>, offset: number) => rpc<{ total: number; rows: ExportQuestion[] }>("bridging_admin_export_questions", { p_filter: filter, p_limit: 2000, p_offset: offset });
export const noteExport = (what: string, rows: number) => rpc("bridging_admin_note_export", { p_what: what, p_rows: rows });

// ── What teachers see ──
export const teacherView = () => rpc<Record<string, boolean>>("bridging_admin_teacher_view");
export const setTeacherView = (key: string, enabled: boolean) => rpc("bridging_admin_set_teacher_view", { p_key: key, p_enabled: enabled });

// ── Question bank, upload, schedules ──
export interface Question extends QuestionDraft { id: string; status: "draft" | "published"; version: number; sets: number; topic: string }
export interface Topic { id: string; subject: string; level: string; name: string }
export interface QuestionFilter { subject: string; level: string; tier: string; status: string; topic: string; search: string }
export const emptyFilter: QuestionFilter = { subject: "", level: "", tier: "", status: "", topic: "", search: "" };
export async function questions(filter: Partial<QuestionFilter>, limit: number, offset: number): Promise<Answer<{ total: number; rows: Question[]; topics: Topic[] }>> {
  const out = await rpc<{ total: number; rows: Question[]; topics: Topic[] }>("bridging_admin_questions", { p_filter: filter, p_limit: limit, p_offset: offset });
  if (out.ok) out.data.rows = out.data.rows.map(q => ({ ...q, topic: q.topic ?? "" }));
  return out;
}
export const saveQuestion = (q: QuestionDraft) => rpc<string>("bridging_admin_save_question", { p: q });
export const setQuestionStatus = (ids: string[], status: "draft" | "published") => rpc<number>("bridging_admin_question_status", { p_ids: ids, p_status: status });
export const deleteQuestion = (id: string) => rpc("bridging_admin_delete_question", { p_id: id });
export const importRows = (rows: unknown[], dryRun: boolean) => rpc<{ rows: { i: number; ok: boolean; error: string | null }[]; saved: number }>("bridging_admin_import", { p_rows: rows, p_dry_run: dryRun });

const BUCKET = "bridging-question-images";
export const PICTURE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
export const PICTURE_LIMIT = 1024 * 1024;
export async function uploadPicture(file: File): Promise<Answer<string>> {
  if (!PICTURE_TYPES.includes(file.type)) return { ok: false, error: "Use a PNG, JPG, WEBP or GIF picture." };
  if (file.size > PICTURE_LIMIT) return { ok: false, error: "The picture is larger than 1 MB. Make it smaller first (students use mobile data)." };
  const path = `${crypto.randomUUID()}.${file.type.split("/")[1].replace("jpeg", "jpg")}`;
  const { error } = await db.storage.from(BUCKET).upload(path, file, { contentType: file.type });
  return error ? { ok: false, error: "Couldn't upload the picture. Please try again." } : { ok: true, data: path };
}
export const pictureUrl = (path: string) => db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;

export interface QuestSet {
  id: string; kind: "quest" | "test"; subject: string | null; level: string; tier: string | null; setLabel: string | null; testType: string | null; title: string;
  opensAt: string | null; closesAt: string | null; status: "draft" | "published"; questionIds: string[]; drafts: number;
  /** Daily quests: the one day it is open, "2027-01-05" (Philippine time). */
  date: string | null;
}
export const sets = (kind: "quest" | "test", level: string) => rpc<QuestSet[]>("bridging_admin_sets", { p_kind: kind, p_level: level || null });
export const saveSet = (p: Record<string, unknown>) => rpc<string>("bridging_admin_save_set", { p });
export const deleteSet = (id: string) => rpc("bridging_admin_delete_set", { p_id: id });
export const publishSets = (ids: string[]) => rpc<{ sets: number; questions: number; skipped: { id: string; reason: string }[] }>("bridging_admin_publish_sets", { p_ids: ids });
