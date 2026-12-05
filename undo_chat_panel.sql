-- ─────────────────────────────────────────────────────────────
-- undo_chat_panel.sql
-- Undoes supabase_migration_chat_panel.sql (scholar chat, Phase 2): removes the chat functions and tables.
-- IT ERASES every chat message written so far, the scholars' language choices and the Yes / No answers.
-- The FAQ Manager (Phase 1) and everything else in the project are not touched. Safe to run twice.
-- If the Scholar Helpdesk (Phase 3, supabase_migration_helpdesk.sql) was run, run undo_helpdesk.sql FIRST; this file stops with an error otherwise.
-- ─────────────────────────────────────────────────────────────
begin;

drop function if exists public.chat_handover(uuid, text, text);
drop function if exists public.chat_status_view(uuid, text);
drop function if exists public.chat_feedback(uuid, uuid, boolean, text);
drop function if exists public.chat_send(uuid, text, text);
drop function if exists public.chat_pick_faq(uuid, uuid, text);
drop function if exists public.chat_pick_topic(uuid, uuid, text);
drop function if exists public.chat_new();
drop function if exists public.chat_set_prefs(text, boolean);
drop function if exists public.chat_list();
drop function if exists public.chat_start(uuid);

drop function if exists public._chat_related(text, text, uuid, integer);
drop function if exists public._chat_visible_faq(uuid);
drop function if exists public._chat_faq_payload(uuid, text, text);
drop function if exists public._chat_office(timestamptz);
drop function if exists public._chat_clean_query(text);
drop function if exists public._chat_limit(text);
drop function if exists public._chat_conv(text, uuid);
drop function if exists public._chat_say(uuid, text, text, text, jsonb);
drop function if exists public._chat_msg_json(public.helpdesk_messages);
drop function if exists public._chat_pick(text, text, text, text);
drop function if exists public._chat_lang(text);
drop function if exists public._chat_scholar();

drop table if exists public.faq_feedback;
drop table if exists public.helpdesk_messages;
drop table if exists public.helpdesk_conversations;
drop table if exists public.helpdesk_scholar_prefs;

-- Puts back the standard urgent message of the FAQ Manager (only if it still has the wording this update gave it).
update public.faq_settings
   set urgent_message = 'I''m really sorry you are going through this. You are not alone. Please call the NCMH Crisis Hotline at 1553 (free) or 911 right now. I am also sending your message to CEDO staff.'
 where urgent_message = 'I''m really sorry you are going through this. You are not alone. Please call the NCMH Crisis Hotline at 1553 (free) or 911 right now.';

notify pgrst, 'reload schema';
commit;
