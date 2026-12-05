-- ─────────────────────────────────────────────────────────────
-- undo_helpdesk.sql
-- Undoes supabase_migration_helpdesk.sql (scholar chat Phase 3): the Scholar Helpdesk functions, internal notes, transfers and quick replies are removed.
-- IT ERASES every internal note, every transfer record and every quick reply. The chat messages themselves stay.
-- The phone-push texts and the standard urgent message go back to what they were.
--
-- IMPORTANT, afterwards run supabase_migration_chat_panel.sql again (it is safe to run twice): it puts the Phase 2 versions of the chat functions back.
-- Until then the scholar chat does not work (this file removes the four Phase 3 versions of chat_start, chat_list, chat_send and chat_handover).
-- Chats that were already forwarded to staff stay in the database as they are; the Phase 2 chat shows them as ordinary chats.
-- Safe to run twice.
-- ─────────────────────────────────────────────────────────────
begin;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(j.jobid) from cron.job j where j.jobname = 'helpdesk-purge-old';
  end if;
end $$;

-- the phone-push texts
do $$
declare v_def text;
begin
  if to_regclass('public.push_outbox') is null or to_regprocedure('public._push_enqueue_scholar()') is null or to_regprocedure('public._push_enqueue_staff()') is null then return; end if;
  v_def := pg_get_functiondef('public._push_enqueue_scholar()'::regprocedure);
  if v_def like '%helpdesk%' then
    execute $f$
      create or replace function public._push_enqueue_scholar()
      returns trigger language plpgsql security definer set search_path = public as $body$
      begin
        if exists (select 1 from public.push_subscriptions s where s.scholar_id_number = new.scholar_id_number) then
          insert into public.push_outbox (owner_kind, scholar_id_number, title, body, url)
          values ('scholar', new.scholar_id_number, new.title, new.body,
                  case when new.kind = 'survey' then '/CEDO/portal' else '/CEDO/portal?formsTab=services&service=renewal&panel=services' end);
        end if;
        return null;
      end; $body$;
    $f$;
  end if;
  v_def := pg_get_functiondef('public._push_enqueue_staff()'::regprocedure);
  if v_def like '%helpdesk%' then
    execute $f$
      create or replace function public._push_enqueue_staff()
      returns trigger language plpgsql security definer set search_path = public as $body$
      begin
        if exists (select 1 from public.push_subscriptions s where s.staff_id = new.user_id) then
          insert into public.push_outbox (owner_kind, staff_id, title, body, url)
          values ('staff', new.user_id,
            case new.type when 'renewal' then 'Scholar Renewal' when 'storage' then 'Storage Tool' else 'CEDO' end,
            case new.type when 'renewal' then 'You have a new notification about a renewal case. Open the portal to read it.'
                          when 'storage' then 'You have a new notification about your files. Open the portal to read it.'
                          else 'You have a new notification. Open the portal to read it.' end,
            case new.type when 'renewal' then '/?page=scholarRenewal' when 'storage' then '/?page=storageTool' else '/?page=notifications' end);
        end if;
        return null;
      end; $body$;
    $f$;
  end if;
end $$;

-- the standard urgent message goes back to the wording of the scholar chat Phase 2 (only if it still has the wording Phase 3 gave it)
update public.faq_settings
   set urgent_message = 'I''m really sorry you are going through this. You are not alone. Please call the NCMH Crisis Hotline at 1553 (free) or 911 right now.'
 where urgent_message = 'I''m really sorry you are going through this. You are not alone. Please call the NCMH Crisis Hotline at 1553 (free) or 911 right now. I am also sending your message to CEDO staff.';

-- the Phase 3 versions of the scholar's functions (supabase_migration_chat_panel.sql puts the Phase 2 ones back)
drop function if exists public.chat_handover(uuid, text, text);
drop function if exists public.chat_send(uuid, text, text);
drop function if exists public.chat_start(uuid);
drop function if exists public.chat_list();
drop function if exists public.chat_poll(uuid, bigint);
drop function if exists public.chat_unread();
drop function if exists public._chat_forward(uuid, boolean);
drop function if exists public._chat_conv_json(public.helpdesk_conversations);
drop function if exists public._chat_can_reopen(timestamptz);

-- the staff's side
drop function if exists public.helpdesk_purge_old();
drop function if exists public.hd_quick_delete(uuid);
drop function if exists public.hd_quick_save(jsonb);
drop function if exists public.hd_quick_list();
drop function if exists public.hd_reopen(uuid);
drop function if exists public.hd_resolve(uuid);
drop function if exists public.hd_transfer(uuid, uuid, text);
drop function if exists public.hd_staff_list(uuid);
drop function if exists public.hd_note(uuid, text);
drop function if exists public.hd_reply(uuid, text);
drop function if exists public.hd_claim(uuid);
drop function if exists public.hd_open(uuid);
drop function if exists public.hd_queue(text, text, text, boolean, integer, integer);
drop function if exists public.hd_counts();
drop function if exists public._hd_notify_scholar(text);
drop function if exists public._hd_notify_staff(text, text, uuid, uuid, boolean);
drop function if exists public._hd_can_receive(uuid, boolean);
drop function if exists public._hd_name(uuid);
drop function if exists public._hd_can_open(uuid);
drop function if exists public._hd_need_full();
drop function if exists public._hd_need();
drop function if exists public._hd_is_counselor();
drop function if exists public.is_scholar_helpdesk();

drop table if exists public.helpdesk_quick_replies;
drop table if exists public.helpdesk_transfers;
drop table if exists public.helpdesk_notes;

-- bell notices of this chat are removed (the staff's and the scholars')
delete from public.notifications where type = 'helpdesk';
delete from public.scholar_notifications where kind = 'helpdesk';

notify pgrst, 'reload schema';
commit;
