-- ─────────────────────────────────────────────────────────────
-- SCHOLAR HELPDESK: NO MORE LIMIT OF 30 NEW INDIVIDUAL CHATS PER DAY.   Safe to run twice.   Undo: undo_helpdesk_remove_individual_chat_limit.sql
-- Run AFTER supabase_migration_helpdesk_group_chats.sql.
--
-- WHAT IT DOES: a staff member could start at most 30 new individual chats a day (Philippine date) and then got "You have already started 30 individual chats today." That check is
-- removed. Everything else about starting an individual chat stays: only staff with the Scholar Helpdesk tag, the message may be 2000 letters at most, the scholar must exist and not be
-- Removed, and a message to a scholar who already has an open chat from staff goes into that chat.
-- NOT CHANGED: the limit of 3 new GROUP chats a day and of 500 scholars in a group; the scholar-side message limits (FAQ Manager > Settings). No table is changed. Nothing is deleted.
-- ─────────────────────────────────────────────────────────────
do $$ begin
  if to_regprocedure('public.hd_individual_create(text,text)') is null then
    raise exception 'STOPPED, nothing changed: run supabase_migration_helpdesk_group_chats.sql first.';
  end if;
end $$;

create or replace function public.hd_individual_create(p_scholar text, p_text text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := auth.uid();
  v_text text := btrim(coalesce(p_text, ''));
  v_id uuid;
begin
  perform public._hd_need_full();
  if v_text = '' then raise exception 'Write the message.'; end if;
  if char_length(v_text) > 2000 then raise exception 'The message is too long (2000 letters at most).'; end if;
  if not exists (select 1 from public.scholars s where s.scholar_id_number = p_scholar and s.status <> 'Removed') then raise exception 'That scholar was not found.'; end if;
  select g.id into v_id from public.helpdesk_groups g join public.helpdesk_group_members m on m.group_id = g.id
   where g.kind = 'individual' and g.state = 'open' and m.scholar_id_number = p_scholar and m.left_at is null order by g.updated_at desc limit 1;
  if v_id is null then
    insert into public.helpdesk_groups (kind, title, created_by) values ('individual', '', v_me) returning id into v_id;
    insert into public.helpdesk_group_members (group_id, scholar_id_number) values (v_id, p_scholar);
  end if;
  perform public._hdg_add(v_id, 'staff', null, v_me, v_text);
  perform public._hdg_notify(p_scholar, 'CEDO staff sent you a message. Open the portal and tap the chat button to read it.');
  return v_id;
end;
$$;
revoke all on function public.hd_individual_create(text, text) from public, anon;
grant execute on function public.hd_individual_create(text, text) to authenticated;
