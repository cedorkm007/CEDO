-- ─────────────────────────────────────────────────────────────
-- undo_helpdesk_group_chats.sql
-- Undoes supabase_migration_helpdesk_group_chats.sql: staff can no longer start individual or group chats with scholars.
-- WARNING: this ERASES every thread that staff started (the group and individual chats, with their messages and member lists), and the
-- bell notices that were made for them. The scholars' FAQ chats, the Helpdesk queue and the reports are not touched.
-- Safe to run twice.
-- ─────────────────────────────────────────────────────────────
begin;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(j.jobid) from cron.job j where j.jobname = 'helpdesk-group-purge-old';
  end if;
end $$;

-- bell notices for staff about replies in these threads (their reference is a thread id)
do $$
begin
  if to_regclass('public.helpdesk_groups') is not null then
    delete from public.notifications n where n.type = 'helpdesk' and n.title = 'Scholars replied' and exists (select 1 from public.helpdesk_groups g where g.id::text = n.reference_id);
  end if;
end $$;

drop function if exists public.helpdesk_group_purge_old();
drop function if exists public.chat_group_leave(uuid);
drop function if exists public.chat_group_send(uuid, text);
drop function if exists public.chat_group_poll(uuid, bigint);
drop function if exists public.chat_group_open(uuid);
drop function if exists public.chat_group_unread();
drop function if exists public.chat_groups();
drop function if exists public._hdg_scholar_messages(uuid, text, bigint);
drop function if exists public.hd_group_close(uuid, boolean);
drop function if exists public.hd_group_remove_member(uuid, text);
drop function if exists public.hd_group_hide(uuid, boolean);
drop function if exists public.hd_group_say(uuid, text);
drop function if exists public.hd_group_poll(uuid, bigint);
drop function if exists public.hd_group_open(uuid);
drop function if exists public._hdg_staff_messages(uuid, bigint);
drop function if exists public.hd_groups(text);
drop function if exists public.hd_individual_create(text, text);
drop function if exists public.hd_group_create(text, jsonb, text, text);
drop function if exists public.hd_scholar_find(text);
drop function if exists public.hd_group_preview(jsonb);
drop function if exists public._hdg_notify_starter(uuid);
drop function if exists public._hdg_notify_members(uuid, text, text);
drop function if exists public._hdg_notify(text, text);
drop function if exists public._hdg_add(uuid, text, text, uuid, text);
drop function if exists public._hdg_scholars(jsonb);
drop function if exists public._hdg_like(text, boolean);
drop function if exists public._hdg_short(text, text);

drop table if exists public.helpdesk_group_messages;
drop table if exists public.helpdesk_group_members;
drop table if exists public.helpdesk_groups;

notify pgrst, 'reload schema';
commit;
