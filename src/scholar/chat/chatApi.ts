// What the scholar's chat asks of the database (supabase_migration_chat_panel.sql). Each function finds the scholar from the sign-in, so a scholar can only reach their own chats.
import { supabase } from "@/lib/supabase";

export type Lang = "en" | "fil" | "ceb";
export type Answer<T> = { ok: true; data: T } | { ok: false; error: string };

export interface ChatMessage {
  id: string;
  /** The running number of the message in the database: the order of the chat, and what "new messages since" counts from. */
  seq: number;
  sender: "scholar" | "assistant" | "staff" | "system";
  kind: "text" | "menu" | "faq" | "status" | "handover" | "urgent" | "note";
  body: string;
  payload: Record<string, unknown>;
  created_at: string;
}
export interface ChatTopic { id: string; parent_id: string | null; name: string; name_fil: string; name_ceb: string; icon: string; needs_staff: boolean }
export interface Office { open: boolean; next_open: string; open_time: string; close_time: string; reply_time: string }
export interface ChatStart {
  language: Lang; privacy_accepted: boolean; greeting: string; urgent_message: string; privacy_notice: string; office: Office;
  topics: ChatTopic[];
  conversation: ChatConversation | null;
  messages: ChatMessage[];
}
/** assistant: the menu and the FAQs answer; waiting_staff / assigned / waiting_scholar: the chat is with staff; resolved: staff closed it (the scholar may re-open it for a few days). */
export type ChatState = "assistant" | "waiting_staff" | "assigned" | "waiting_scholar" | "resolved";
export interface ChatConversation { id: string; state: ChatState; urgent: boolean; created_at: string; updated_at: string; can_reopen: boolean; reopen_days: number }
export interface ChatReply { conversation_id: string; messages: ChatMessage[]; conversation?: ChatConversation }
export interface ChatPoll { conversation: ChatConversation; messages: ChatMessage[] }
export interface ChatUnread { count: number; conversation_id: string | null }
export interface ChatListItem { id: string; updated_at: string; urgent: boolean; preview: string; messages: number; state: ChatState; unread: boolean }

const friendly = (message: string): string =>
  /failed to fetch|network|load failed/i.test(message) ? "Couldn't reach the server. Check your connection and try again."
  : /could not find the function|schema cache/i.test(message) ? "The chat is not set up yet."
  : message;

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<Answer<T>> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) return { ok: false, error: friendly(error.message) };
  return { ok: true, data: data as T };
}

export const chatStart = (conversation?: string | null) => rpc<ChatStart>("chat_start", { p_conversation: conversation ?? null });
export const chatList = () => rpc<ChatListItem[]>("chat_list");
/** The new messages of a chat that is open with staff (the panel asks every few seconds while it is open). */
export const chatPoll = (conversation: string, afterSeq: number) => rpc<ChatPoll>("chat_poll", { p_conversation: conversation, p_after: afterSeq });
/** Is there an answer from staff the scholar has not read (for the dot on the chat button)? */
export const chatUnread = () => rpc<ChatUnread>("chat_unread");
export const chatSetPrefs = (language: Lang, accept: boolean) => rpc<null>("chat_set_prefs", { p_language: language, p_accept: accept });
export const chatNew = () => rpc<string>("chat_new");
export const chatPickTopic = (conversation: string | null, topic: string, language: Lang) => rpc<ChatReply>("chat_pick_topic", { p_conversation: conversation, p_topic: topic, p_language: language });
export const chatPickFaq = (conversation: string | null, item: string, language: Lang) => rpc<ChatReply>("chat_pick_faq", { p_conversation: conversation, p_item: item, p_language: language });
export const chatSend = (conversation: string | null, text: string, language: Lang) => rpc<ChatReply>("chat_send", { p_conversation: conversation, p_text: text, p_language: language });
export const chatFeedback = (conversation: string, message: string, helpful: boolean, language: Lang) => rpc<ChatReply>("chat_feedback", { p_conversation: conversation, p_message: message, p_helpful: helpful, p_language: language });
export const chatStatusView = (conversation: string | null, kind: StatusKind) => rpc<ChatReply>("chat_status_view", { p_conversation: conversation, p_kind: kind });
export const chatHandover = (conversation: string | null, category: string, description: string) => rpc<ChatReply>("chat_handover", { p_conversation: conversation, p_category: category, p_description: description });

export type StatusKind = "renewal" | "sdp" | "grades" | "consultation";

// ── Chats that staff started: one scholar or a group (supabase_migration_helpdesk_group_chats.sql) ──
export interface GroupItem { id: string; kind: "group" | "individual"; state: "open" | "closed"; updated_at: string; title: string; members: number; unread: boolean; preview: string }
export interface GroupMessage { id: string; seq: number; sender: "staff" | "scholar" | "system"; created_at: string; hidden: boolean; body: string; mine: boolean; name: string }
export interface GroupOpen { group: { id: string; kind: "group" | "individual"; state: "open" | "closed"; title: string; members: number }; messages: GroupMessage[] }
export interface GroupPoll { state: "open" | "closed"; messages: GroupMessage[]; members: number }
export interface GroupUnread { count: number; group_id: string | null }
export const chatGroups = () => rpc<GroupItem[]>("chat_groups");
export const chatGroupUnread = () => rpc<GroupUnread>("chat_group_unread");
export const chatGroupOpen = (group: string) => rpc<GroupOpen>("chat_group_open", { p_group: group });
export const chatGroupPoll = (group: string, afterSeq: number) => rpc<GroupPoll>("chat_group_poll", { p_group: group, p_after: afterSeq });
export const chatGroupSend = (group: string, text: string) => rpc<{ messages: GroupMessage[] }>("chat_group_send", { p_group: group, p_text: text });
export const chatGroupLeave = (group: string) => rpc<null>("chat_group_leave", { p_group: group });
