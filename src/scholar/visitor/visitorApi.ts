// What the visitor chat on the public website asks of the database (supabase_migration_visitor_chat.sql). The visitor is NOT signed in: they reach only the FAQs marked for visitors, and their own
// chat, with a secret the database gave them when they sent their first message (kept on their device).
import { supabase } from "@/lib/supabase";

export type VisitorLang = "en" | "fil" | "ceb";
export type Answer<T> = { ok: true; data: T } | { ok: false; error: string };

export interface VisitorFaqCard { id: string; topic: string; question: string }
export interface VisitorMenu {
  enabled: boolean;
  faqs?: VisitorFaqCard[];
  keep_months?: number;
  office?: { open: boolean; next_open: string; open_time: string; close_time: string; reply_time: string };
}
export interface VisitorAnswer { id: string; question: string; answer: string; link_url: string; link_label: string }
export interface VisitorMessage { seq: number; sender: "visitor" | "staff" | "system"; body: string; at: string }

const TOKEN_KEY = "cedo.visitorChat";
export const readToken = (): string => { try { return localStorage.getItem(TOKEN_KEY) ?? ""; } catch { return ""; } };
// the last message the visitor has read, so an old reply is not marked new again after the page is reloaded
const SEEN_KEY = "cedo.visitorChatSeen";
export const readSeen = (): number => { try { return Number(localStorage.getItem(SEEN_KEY)) || 0; } catch { return 0; } };
export const saveSeen = (seq: number): void => { try { localStorage.setItem(SEEN_KEY, String(seq)); } catch { /* private window */ } };
export const saveToken = (token: string): void => { try { if (token) localStorage.setItem(TOKEN_KEY, token); else localStorage.removeItem(TOKEN_KEY); } catch { /* private window: the chat lasts while the page is open */ } };

const friendly = (message: string): string =>
  /failed to fetch|network|load failed/i.test(message) ? "Couldn't reach the server. Check your connection and try again."
  : /could not find the function|schema cache/i.test(message) ? "The chat is not available right now."
  : message;

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<Answer<T>> {
  try {
    const { data, error } = await supabase.rpc(fn, args);
    if (error) return { ok: false, error: friendly(error.message) };
    return { ok: true, data: data as T };
  } catch (e) {
    return { ok: false, error: friendly(e instanceof Error ? e.message : String(e)) };
  }
}

export const menu = (lang: VisitorLang) => rpc<VisitorMenu>("visitor_menu", { p_language: lang });
export const answer = (id: string, lang: VisitorLang) => rpc<VisitorAnswer>("visitor_answer", { p_id: id, p_language: lang });
export const search = (query: string) => rpc<{ ids: string[]; urgent: string | null }>("visitor_search", { p_query: query });
export const start = (f: { name: string; mobile: string; email: string; consent: boolean; text: string; lang: VisitorLang }) =>
  rpc<{ token: string; urgent: string | null }>("visitor_start", { p_name: f.name, p_mobile: f.mobile, p_email: f.email, p_consent: f.consent, p_text: f.text, p_language: f.lang });
export const send = (token: string, text: string) => rpc<{ urgent: string | null }>("visitor_send", { p_token: token, p_text: text });
export const poll = (token: string, after: number) => rpc<{ status: "open" | "resolved"; messages: VisitorMessage[] }>("visitor_poll", { p_token: token, p_after: after });
/** The chat this device remembers is gone (deleted after the retention time, or never existed). */
export const isGone = (error: string): boolean => /no longer available/i.test(error);
