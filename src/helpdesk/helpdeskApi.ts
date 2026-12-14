// What the Scholar Helpdesk asks of the database. Every call is a function that checks the tag again on the server (supabase_migration_helpdesk.sql),
// so hiding a button here is never the only protection.
import { supabase } from "@/lib/supabase";
import type { ChatState, ListTab } from "./helpdeskLogic";
import type { HdReport, StaffReportRow } from "./reportsLogic";

export type Answer<T> = { ok: true; data: T } | { ok: false; error: string };

const friendly = (message: string): string =>
  /failed to fetch|network|load failed/i.test(message) ? "Couldn't reach the server. Check your connection and try again."
  : /could not find the function|schema cache/i.test(message) ? "The Helpdesk's database part has not been set up yet. Ask the administrator to run the Helpdesk SQL file."
  : message;

async function rpc<T = unknown>(fn: string, args?: Record<string, unknown>): Promise<Answer<T>> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) return { ok: false, error: friendly(error.message) };
  return { ok: true, data: data as T };
}

export interface Counts { new: number; mine: number; waiting: number; urgent_open: number; full: boolean }
export interface QueueRow {
  id: string; scholar_id_number: string; scholar_name: string; category: string; description: string; urgent: boolean; state: ChatState;
  assigned_to: string | null; assigned_name: string; forwarded_at: string | null; updated_at: string; resolved_at: string | null; last_message: string; awaiting_reply: boolean;
}
export interface ThreadMessage {
  id: string; seq: number; sender: "scholar" | "assistant" | "staff" | "system"; kind: string; body: string; payload: Record<string, unknown>; created_at: string;
}
export interface Note { id: string; staff_name: string; body: string; created_at: string }
export interface Transfer { from_name: string; to_name: string; note: string; created_at: string }
export interface OpenChat {
  conversation: {
    id: string; state: ChatState; category: string; description: string; urgent: boolean; assigned_to: string | null; assigned_name: string; mine: boolean;
    forwarded_at: string | null; first_staff_reply_at: string | null; resolved_at: string | null; created_at: string; updated_at: string; reopened_count: number; can_act: boolean;
  };
  scholar: { scholar_id_number: string; name: string; school: string; course: string; year_level: string; status: string; earlier_chats: number };
  messages: ThreadMessage[]; notes: Note[]; transfers: Transfer[];
  office: { open: boolean; next_open: string; open_time: string; close_time: string; reply_time: string };
}
export interface QuickReply { id: string; title: string; body: string; shared: boolean; mine: boolean; owner_name: string }
export interface StaffChoice { id: string; name: string }

export const counts = () => rpc<Counts>("hd_counts");
export const queue = (tab: ListTab, search: string, category: string, urgentOnly: boolean, limit: number, offset: number) =>
  rpc<{ total: number; rows: QueueRow[] }>("hd_queue", { p_tab: tab, p_search: search, p_category: category, p_urgent: urgentOnly, p_limit: limit, p_offset: offset });
export const openChat = (id: string) => rpc<OpenChat>("hd_open", { p_conversation: id });
export const claim = (id: string) => rpc<null>("hd_claim", { p_conversation: id });
export const reply = (id: string, text: string) => rpc<{ ok: boolean }>("hd_reply", { p_conversation: id, p_text: text });
export const addNote = (id: string, text: string) => rpc<null>("hd_note", { p_conversation: id, p_text: text });
export const staffList = (id: string) => rpc<StaffChoice[]>("hd_staff_list", { p_conversation: id });
export const transfer = (id: string, to: string, note: string) => rpc<null>("hd_transfer", { p_conversation: id, p_to: to, p_note: note });
export const resolve = (id: string) => rpc<null>("hd_resolve", { p_conversation: id });
export const reopen = (id: string) => rpc<null>("hd_reopen", { p_conversation: id });
export const quickList = () => rpc<QuickReply[]>("hd_quick_list");
export const quickSave = (p: { id?: string; title: string; body: string; shared: boolean }) => rpc<string>("hd_quick_save", { p });
export const quickDelete = (id: string) => rpc<null>("hd_quick_delete", { p_id: id });

// ── Reports and "Turn into FAQ" (supabase_migration_chat_reports.sql) ──
export const report = (from: string, to: string) => rpc<HdReport>("hd_report", { p_from: from, p_to: to });
/** Per-person numbers: the database lets only the IT administrator account read them. */
export const reportStaff = (from: string, to: string) => rpc<{ from: string; to: string; people: StaffReportRow[] }>("hd_report_staff", { p_from: from, p_to: to });
/** Sends a question and an answer to the FAQ Manager as a draft request. The answer comes back as it was saved (names, e-mail addresses and long numbers taken out). */
export const draftFaq = (id: string, question: string, answer: string) => rpc<{ id: string; question: string; answer: string }>("hd_draft_faq", { p_conversation: id, p_question: question, p_answer: answer });

// ── Chats started by staff: individual and group (supabase_migration_helpdesk_group_chats.sql) ──
export interface GroupRow {
  id: string; kind: "group" | "individual"; state: "open" | "closed"; created_at: string; updated_at: string; title: string; created_by_name: string;
  members: number; messages: number; replies: number; last_sender: "staff" | "scholar" | null; last_body: string;
}
export interface GroupMessage { id: string; seq: number; sender: "staff" | "scholar" | "system"; created_at: string; body: string; hidden: boolean; name: string; scholar_id_number: string }
export interface GroupMember { scholar_id_number: string; name: string; active: boolean; removed_by_staff: boolean }
export interface OpenGroup {
  group: { id: string; kind: "group" | "individual"; state: "open" | "closed"; title: string; created_at: string; created_by_name: string; filter_text: string };
  members: GroupMember[]; messages: GroupMessage[];
}
export interface GroupPreview { count: number; sample: string[]; max: number; groups_left_today: number }
export interface ScholarHit { scholar_id_number: string; name: string; school: string; year_level: string; status: string }

export const groupPreview = (filter: Record<string, unknown>) => rpc<GroupPreview>("hd_group_preview", { p_filter: filter });
export const scholarFind = (q: string) => rpc<ScholarHit[]>("hd_scholar_find", { p_q: q });
export const groupCreate = (title: string, filter: Record<string, unknown>, filterText: string, text: string) =>
  rpc<string>("hd_group_create", { p_title: title, p_filter: filter, p_filter_text: filterText, p_text: text });
export const individualCreate = (scholar: string, text: string) => rpc<string>("hd_individual_create", { p_scholar: scholar, p_text: text });
export const groups = (state: "open" | "closed") => rpc<GroupRow[]>("hd_groups", { p_state: state });
export const groupOpen = (id: string) => rpc<OpenGroup>("hd_group_open", { p_group: id });
export const groupPoll = (id: string, after: number) => rpc<{ state: "open" | "closed"; messages: GroupMessage[] }>("hd_group_poll", { p_group: id, p_after: after });
export const groupSay = (id: string, text: string) => rpc<null>("hd_group_say", { p_group: id, p_text: text });
export const groupHide = (messageId: string, hide: boolean) => rpc<null>("hd_group_hide", { p_message: messageId, p_hide: hide });
export const groupRemoveMember = (id: string, scholar: string) => rpc<null>("hd_group_remove_member", { p_group: id, p_scholar: scholar });
export const groupClose = (id: string, closed: boolean) => rpc<null>("hd_group_close", { p_group: id, p_closed: closed });

// ── Visitors: people who are not signed in (supabase_migration_visitor_chat.sql) ──
export interface VisitorCounts { unread: number; enabled: boolean; public_faqs: number }
export interface VisitorRow { id: string; name: string; mobile: string; email: string; status: "open" | "resolved"; urgent: boolean; unread: boolean; last_message_at: string; preview: string | null }
export interface VisitorThread {
  chat: { id: string; name: string; mobile: string; email: string; status: "open" | "resolved"; urgent: boolean; language: string; created_at: string };
  messages: { seq: number; sender: "visitor" | "staff" | "system"; staff: string | null; body: string; at: string }[];
}
export const visitorCounts = () => rpc<VisitorCounts>("hd_visitor_counts");
export const visitorList = (state: "open" | "resolved", search: string, limit: number, offset: number) => rpc<{ total: number; rows: VisitorRow[] }>("hd_visitor_list", { p_state: state, p_search: search, p_limit: limit, p_offset: offset });
export const visitorOpen = (id: string) => rpc<VisitorThread>("hd_visitor_open", { p_id: id });
export const visitorReply = (id: string, text: string) => rpc("hd_visitor_reply", { p_id: id, p_text: text });
export const visitorResolve = (id: string, resolve: boolean) => rpc("hd_visitor_resolve", { p_id: id, p_resolve: resolve });
export const visitorEnable = (on: boolean) => rpc("hd_visitor_set_enabled", { p_on: on });
