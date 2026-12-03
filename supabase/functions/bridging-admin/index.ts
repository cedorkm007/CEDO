// bridging-admin — administrator sign-in, password reset and account deletion for the Kagay-anon Bridging Application. For the BRIDGING project ONLY.
//
//   Deploy:   supabase functions deploy bridging-admin --project-ref <BRIDGING project ref> --no-verify-jwt
//   Secrets:  MAIN_SUPABASE_URL        the MAIN CEDO project's URL (the same value as VITE_SUPABASE_URL in Vercel)
//             MAIN_SUPABASE_ANON_KEY   its anon / publishable key (the same value as VITE_SUPABASE_ANON_KEY; it is public)
//             Never put a service_role or secret key of the main project here: it is not needed.
//
// The function checks who is calling itself (see _shared/bridgingAdmin.ts), which is why the gateway check is off.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { corsHeaders } from "../_shared/cors.ts";
import { handleBridgingAdmin, type BridgingAdminDeps } from "../_shared/bridgingAdmin.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const noSession = { auth: { persistSession: false, autoRefreshToken: false } };

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Not allowed." }, 405);

  const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, noSession);
  const mainUrl = Deno.env.get("MAIN_SUPABASE_URL"), mainKey = Deno.env.get("MAIN_SUPABASE_ANON_KEY");
  if (!mainUrl || !mainKey) return json({ error: "The administrator sign-in is not set up yet (MAIN_SUPABASE_URL and MAIN_SUPABASE_ANON_KEY)." }, 500);

  const asStaff = (token: string) => createClient(mainUrl, mainKey, { ...noSession, global: { headers: { Authorization: `Bearer ${token}` } } });
  const asCaller = (token: string) => createClient(url, anon, { ...noSession, global: { headers: { Authorization: `Bearer ${token}` } } });
  const bearer = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";

  const deps: BridgingAdminDeps = {
    isReady: async () => !(await admin.rpc("bridging_admin_account", { p_email: "" })).error,
    allowAttempt: async (address, perHour, perDay) => {
      const { data, error } = await admin.rpc("bridging_rate_limit", { p_kind: "admin_session", p_ip: address, p_per_hour: perHour, p_per_day: perDay });
      return !error && data === true;
    },
    main: {
      user: async token => {
        const { data, error } = await createClient(mainUrl, mainKey, noSession).auth.getUser(token);
        if (error || !data?.user) return null;
        const twoStep = (data.user.factors ?? []).some((f: { factor_type?: string; status?: string }) => f.factor_type === "totp" && f.status === "verified");
        return { id: data.user.id, twoStep };
      },
      profile: async (token, userId) => {
        const { data, error } = await asStaff(token).from("users").select("username, first_name, last_name").eq("id", userId).maybeSingle();
        if (error || !data) return null;
        return { username: String(data.username ?? ""), name: `${data.first_name ?? ""} ${data.last_name ?? ""}`.trim() };
      },
      hasTag: async (token, userId, tag) => {
        const { data, error } = await asStaff(token).from("staff_account_tags").select("tag_key").eq("staff_id", userId).eq("tag_key", tag);
        return !error && (data?.length ?? 0) > 0;
      },
      passwordChangeRequired: async token => {
        const { data, error } = await asStaff(token).rpc("my_password_change_required");
        // a main website without that update has nothing to require; any other failure keeps the person out
        return error ? !/could not find the function|does not exist/i.test(error.message) : data === true;
      },
    },
    findAdminAccount: async email => ((await admin.rpc("bridging_admin_account", { p_email: email })).data as string | null) ?? null,
    createAccount: async (email, password) => {
      const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
      return error || !data?.user ? { error: error?.message ?? "no user" } : { id: data.user.id };
    },
    setPassword: async (userId, password) => ({ error: (await admin.auth.admin.updateUserById(userId, { password })).error?.message }),
    signIn: async (email, password) => {
      const { data, error } = await createClient(url, anon, noSession).auth.signInWithPassword({ email, password });
      return error || !data?.session ? { error: error?.message ?? "no session" } : { access_token: data.session.access_token, refresh_token: data.session.refresh_token };
    },
    openSession: async (userId, staffId, username, name) => ({
      error: (await admin.rpc("bridging_admin_session_open", { p_user: userId, p_staff: staffId, p_username: username, p_name: name })).error?.message,
    }),
    isAdmin: async token => !!(await asCaller(token).rpc("bridging_admin_me")).data,
    hasProfile: async userId => !!(await admin.from("bridging_profiles").select("user_id").eq("user_id", userId).maybeSingle()).data,
    isTeacherOf: async (token, userId) => (await asCaller(token).rpc("bridging_teacher_can_reset", { p_student: userId })).data === true,
    afterTeacherReset: async (token, userId) => ({ error: (await asCaller(token).rpc("bridging_teacher_after_reset", { p_student: userId })).error?.message }),
    afterReset: async (token, userId) => ({ error: (await asCaller(token).rpc("bridging_admin_after_reset", { p_user: userId })).error?.message }),
    beforeDelete: async (token, userId) => ({ error: (await asCaller(token).rpc("bridging_admin_before_delete", { p_user: userId })).error?.message }),
    deleteAccount: async userId => ({ error: (await admin.auth.admin.deleteUser(userId)).error?.message }),
  };

  try {
    return await handleBridgingAdmin(await req.json(), ip, bearer, deps).then(out => json(out.json, out.status));
  } catch {
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
});
