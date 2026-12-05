-- ─────────────────────────────────────────────────────────────
-- undo_faq_manager.sql
-- Undoes supabase_migration_faq_manager.sql: removes the FAQ Manager's functions and tables.
-- IT ERASES everything made with the FAQ Manager: the FAQs and their history, the topics, the ignored / urgent / "talk to staff" word lists, the settings and the change log.
-- Nothing else in the project is touched. Safe to run twice.
-- If the scholar chat (Phase 2) or the Scholar Helpdesk (Phase 3) was run, undo them first (undo_helpdesk.sql, then undo_chat_panel.sql); this file stops with an error otherwise.
-- ─────────────────────────────────────────────────────────────
begin;

drop function if exists public.faq_admin_activity(integer);
drop function if exists public.faq_admin_save_words(jsonb);
drop function if exists public.faq_admin_words();
drop function if exists public.faq_admin_save_settings(jsonb);
drop function if exists public.faq_admin_settings();
drop function if exists public.faq_admin_export(jsonb, integer, integer);
drop function if exists public.faq_admin_import(jsonb, boolean);
drop function if exists public.faq_admin_test_search(text, boolean);
drop function if exists public.faq_admin_menu_preview();
drop function if exists public.faq_admin_form_list();
drop function if exists public.faq_admin_restore_version(uuid);
drop function if exists public.faq_admin_versions(uuid);
drop function if exists public.faq_admin_delete_item(uuid);
drop function if exists public.faq_admin_mark_reviewed(uuid[]);
drop function if exists public.faq_admin_set_status(uuid[], text);
drop function if exists public.faq_admin_save_item(jsonb);
drop function if exists public.faq_admin_item(uuid);
drop function if exists public.faq_admin_items(jsonb, integer, integer);
drop function if exists public.faq_admin_overview();
drop function if exists public.faq_admin_delete_topic(uuid);
drop function if exists public.faq_admin_reorder_topics(uuid, uuid[]);
drop function if exists public.faq_admin_save_topic(jsonb);
drop function if exists public.faq_admin_topics();

drop function if exists public._faq_item_row(uuid);
drop function if exists public._faq_write(uuid, jsonb, text, boolean);
drop function if exists public._faq_snapshot(public.faq_items);
drop function if exists public._faq_keywords(jsonb);
drop function if exists public._faq_validate(jsonb);
drop function if exists public._faq_check_message(text);
drop function if exists public._faq_search_core(text, boolean, integer);
drop function if exists public._faq_word_match(text, text);
drop function if exists public._faq_tokens(text);
drop function if exists public._faq_normalize(text);
drop function if exists public._faq_log(text, text, text);
drop function if exists public._faq_name(uuid);

drop table if exists public.faq_change_log;
drop table if exists public.faq_search_log;
drop table if exists public.faq_settings;
drop table if exists public.faq_trigger_words;
drop table if exists public.faq_stopwords;
drop table if exists public.faq_item_versions;
drop table if exists public.faq_items;
drop table if exists public.faq_topics;

drop function if exists public._faq_need_admin();
drop function if exists public.is_faq_admin();

notify pgrst, 'reload schema';
commit;
