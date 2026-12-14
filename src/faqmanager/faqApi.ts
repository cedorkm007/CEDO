// What the FAQ Manager asks of the database. Every call is a function that checks the "FAQ Manager" tag again on the server
// (supabase_migration_faq_manager.sql), so hiding a tab here is never the only protection.
import { supabase } from "@/lib/supabase";
import type { FaqSettings, ImportRow, ExportedFaq, Topic, WordLists } from "./faqLogic";
import type { DraftRequest, FaqReport } from "@/helpdesk/reportsLogic";

export type Answer<T> = { ok: true; data: T } | { ok: false; error: string };

const friendly = (message: string): string =>
  /failed to fetch|network|load failed/i.test(message) ? "Couldn't reach the server. Check your connection and try again."
  : /could not find the function|schema cache/i.test(message) ? "The FAQ Manager's database part has not been set up yet. Ask the administrator to run the FAQ Manager SQL file."
  : message;

async function rpc<T = unknown>(fn: string, args?: Record<string, unknown>): Promise<Answer<T>> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) return { ok: false, error: friendly(error.message) };
  return { ok: true, data: data as T };
}

export interface FaqRow {
  id: string; topic_id: string | null; topic_name: string | null;
  question: string; answer: string; question_fil: string; answer_fil: string; question_ceb: string; answer_ceb: string;
  keywords: string[]; action_page: string; action_label: string; link_url: string; link_label: string;
  form_material_id: string | null; form_title: string | null;
  status: "draft" | "published" | "archived";
  last_reviewed_at: string | null; last_reviewed_by: string | null; created_at: string; updated_at: string; updated_by: string | null; overdue: boolean;
}
export interface FaqFilter { search: string; topic_id: string; status: string; review: string }
export interface Overview { published: number; draft: number; archived: number; overdue: number; review_months: number }
export interface Version { id: string; version: number; action: string; changed_at: string; changed_by: string | null; snapshot: Record<string, unknown> }
export interface SearchMatch { id: string; question: string; status: string; score: number; topic_name: string | null; keywords: string[] }
export interface SearchTest {
  words_used: string[]; words_ignored: string[]; minimum: number;
  flags: { urgent: boolean; urgent_phrase: string; wants_staff: boolean; staff_phrase: string };
  matches: SearchMatch[];
}
export interface MenuTopic { id: string; parent_id: string | null; name: string; name_fil: string; name_ceb: string; icon: string; needs_staff: boolean; faqs: { id: string; question: string }[] }
export interface ImportOutcome { rows: { i: number; ok: boolean; error: string | null; action: "create" | "update" }[]; saved: number }
export interface Activity { at: string; by: string | null; what: string; target: string; summary: string }

export const overview = () => rpc<Overview>("faq_admin_overview");
export const topics = () => rpc<Topic[]>("faq_admin_topics");
export const saveTopic = (p: Record<string, unknown>) => rpc<string>("faq_admin_save_topic", { p });
export const reorderTopics = (parent: string | null, ids: string[]) => rpc("faq_admin_reorder_topics", { p_parent: parent, p_ids: ids });
export const deleteTopic = (id: string) => rpc("faq_admin_delete_topic", { p_id: id });

export const items = (filter: Partial<FaqFilter>, limit: number, offset: number) =>
  rpc<{ total: number; rows: FaqRow[] }>("faq_admin_items", { p_filter: filter, p_limit: limit, p_offset: offset });
export const item = (id: string) => rpc<FaqRow>("faq_admin_item", { p_id: id });
export const saveItem = (p: Record<string, unknown>) => rpc<string>("faq_admin_save_item", { p });
// which FAQs people who are not signed in may see (supabase_migration_visitor_chat.sql; before it is run these answer with an error and the screens hide the controls)
export const publicIds = () => rpc<string[]>("faq_admin_public_ids");
export const setPublic = (ids: string[], on: boolean) => rpc<number>("faq_admin_set_public", { p_ids: ids, p_public: on });
export const setStatus = (ids: string[], status: string) => rpc<{ changed: number; skipped: { id: string; question: string; reason: string }[] }>("faq_admin_set_status", { p_ids: ids, p_status: status });
export const markReviewed = (ids: string[]) => rpc("faq_admin_mark_reviewed", { p_ids: ids });
export const deleteItem = (id: string) => rpc("faq_admin_delete_item", { p_id: id });
export const versions = (id: string) => rpc<Version[]>("faq_admin_versions", { p_id: id });
export const restoreVersion = (id: string) => rpc("faq_admin_restore_version", { p_version: id });
export const formList = () => rpc<{ id: string; title: string }[]>("faq_admin_form_list");
export const menuPreview = () => rpc<MenuTopic[]>("faq_admin_menu_preview");
export const testSearch = (query: string, includeDrafts: boolean) => rpc<SearchTest>("faq_admin_test_search", { p_query: query, p_include_drafts: includeDrafts });

export const importRows = (rows: ImportRow[], dryRun: boolean) => rpc<ImportOutcome>("faq_admin_import", { p_rows: rows, p_dry_run: dryRun });
export const exportRows = (filter: Partial<FaqFilter>, offset: number) => rpc<{ total: number; rows: ExportedFaq[] }>("faq_admin_export", { p_filter: filter, p_limit: 500, p_offset: offset });

export const settings = () => rpc<FaqSettings>("faq_admin_settings");
export const saveSettings = (s: FaqSettings) => rpc("faq_admin_save_settings", { p: s });
export const words = () => rpc<WordLists>("faq_admin_words");
export const saveWords = (w: WordLists) => rpc("faq_admin_save_words", { p: w });
export const activity = (limit: number) => rpc<Activity[]>("faq_admin_activity", { p_limit: limit });

// ── Reports and requests from the Helpdesk (supabase_migration_chat_reports.sql) ──
export const report = (from: string, to: string) => rpc<FaqReport>("faq_admin_report", { p_from: from, p_to: to });
export const drafts = (status: "new" | "used" | "dismissed" | "all") => rpc<DraftRequest[]>("faq_admin_drafts", { p_status: status });
/** Makes a DRAFT FAQ from the request (never published here) and returns its id. */
export const draftUse = (id: string) => rpc<string>("faq_admin_draft_use", { p_id: id });
export const draftDismiss = (id: string) => rpc("faq_admin_draft_dismiss", { p_id: id });
/** Called when an FAQ editor signs in: adds a bell reminder if FAQs need a review (at most one a week). See supabase_migration_faq_review_reminder.sql. */
export const reviewRemind = () => rpc<number>("faq_review_remind");
