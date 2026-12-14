-- ─────────────────────────────────────────────────────────────
-- Undo of supabase_migration_visitor_chat.sql. Safe to run twice.
-- WARNING: this DELETES the visitor chats and their messages, and forgets which FAQs were marked "Show to visitors". The FAQs themselves and the scholar chats are not touched.
-- If you only want to stop visitors using the chat, do NOT run this: press "Turn off visitor chat" in Scholar Helpdesk > Visitors.
-- ─────────────────────────────────────────────────────────────
begin;
drop function if exists public.visitor_menu(text);
drop function if exists public.visitor_answer(uuid, text);
drop function if exists public.visitor_search(text);
drop function if exists public.visitor_start(text, text, text, boolean, text, text);
drop function if exists public.visitor_send(text, text);
drop function if exists public.visitor_poll(text, bigint);
drop function if exists public.hd_visitor_counts();
drop function if exists public.hd_visitor_list(text, text, integer, integer);
drop function if exists public.hd_visitor_open(uuid);
drop function if exists public.hd_visitor_reply(uuid, text);
drop function if exists public.hd_visitor_resolve(uuid, boolean);
drop function if exists public.hd_visitor_set_enabled(boolean);
drop function if exists public.faq_admin_public_ids();
drop function if exists public.faq_admin_set_public(uuid[], boolean);
drop function if exists public._visitor_chat(text);
drop function if exists public._visitor_faq_ok(uuid);
drop function if exists public._visitor_on();
drop function if exists public._visitor_ip();
drop table if exists public.visitor_messages;
drop table if exists public.visitor_chats;
alter table public.faq_items drop column if exists public_visible;
alter table public.faq_settings drop column if exists visitor_enabled;
notify pgrst, 'reload schema';
commit;
