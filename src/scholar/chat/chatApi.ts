// What the scholar's chat asks of the database (supabase_migration_chat_panel.sql). Each function finds the scholar from the sign-in, so a scholar can only reach their own chats.
import { supabase } from "@/lib/supabase";

export type Lang = "en" | "fil" | "ceb";
export type Answer<T> = { ok: true; data: T } | { ok: false; error: string };

export interface ChatMessage {
  id: string;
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
  conversation: { id: string; state: string; urgent: boolean; created_at: string; updated_at: string } | null;
  messages: ChatMessage[];
}
export interface ChatReply { conversation_id: string; messages: ChatMessage[] }
export interface ChatListItem { id: string; updated_at: string; urgent: boolean; preview: string; messages: number }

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
export const chatSetPrefs = (language: Lang, accept: boolean) => rpc<null>("chat_set_prefs", { p_language: language, p_accept: accept });
export const chatNew = () => rpc<string>("chat_new");
export const chatPickTopic = (conversation: string | null, topic: string, language: Lang) => rpc<ChatReply>("chat_pick_topic", { p_conversation: conversation, p_topic: topic, p_language: language });
export const chatPickFaq = (conversation: string | null, item: string, language: Lang) => rpc<ChatReply>("chat_pick_faq", { p_conversation: conversation, p_item: item, p_language: language });
export const chatSend = (conversation: string | null, text: string, language: Lang) => rpc<ChatReply>("chat_send", { p_conversation: conversation, p_text: text, p_language: language });
export const chatFeedback = (conversation: string, message: string, helpful: boolean, language: Lang) => rpc<ChatReply>("chat_feedback", { p_conversation: conversation, p_message: message, p_helpful: helpful, p_language: language });
export const chatStatusView = (conversation: string | null, kind: StatusKind) => rpc<ChatReply>("chat_status_view", { p_conversation: conversation, p_kind: kind });
export const chatHandover = (conversation: string | null, category: string, description: string) => rpc<ChatReply>("chat_handover", { p_conversation: conversation, p_category: category, p_description: description });

export type StatusKind = "renewal" | "sdp" | "grades" | "consultation";
