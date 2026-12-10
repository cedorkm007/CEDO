-- Undo of supabase_migration_helpdesk_remove_individual_chat_limit.sql: puts back the limit of 30 new individual chats per staff member per day (the function as it was in supabase_migration_helpdesk_group_chats.sql).
-- Nothing else is touched. Safe to run twice.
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
    if (select count(*) from public.helpdesk_groups g where g.created_by = v_me and g.kind = 'individual' and (g.created_at at time zone 'Asia/Manila')::date = (now() at time zone 'Asia/Manila')::date) >= 30 then
      raise exception 'You have already started 30 individual chats today. Try again tomorrow.';
    end if;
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
