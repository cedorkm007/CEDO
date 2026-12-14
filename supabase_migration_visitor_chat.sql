-- ─────────────────────────────────────────────────────────────
-- VISITOR CHAT: people who are NOT signed in can use a chat on the public website (/CEDO).   Safe to run twice.   Undo: undo_visitor_chat.sql
-- Run AFTER supabase_migration_faq_manager.sql, supabase_migration_chat_panel.sql and supabase_migration_helpdesk.sql.
--
-- WHAT IT DOES
--   * The visitor browses and searches ONLY the FAQs that staff ticked "Show to visitors" (published, topic not hidden and not a "goes to staff" topic). Nothing is ticked at first.
--   * The visitor can send a message to staff: name + mobile number or email + a consent tick are required. Staff answer in Scholar Helpdesk > Visitors.
--   * The whole visitor chat is OFF until a Helpdesk staff member switches it on in Scholar Helpdesk > Visitors.
--   * Kept separate from the scholar chats (new tables visitor_chats and visitor_messages). No scholar table or function is changed.
-- SAFEGUARDS (people who are not signed in can call these functions, so): the tables cannot be read directly by anyone; a visitor can read only their own chat, with a long secret kept on their
--   device (only its fingerprint is stored); new chats are limited per network address (5 a day), per contact (3 open) and in total (30 an hour, 150 a day); messages are limited per chat (5 a minute,
--   60 a day) and in total (300 an hour). The network address is stored only as a fingerprint.
-- RETENTION: a resolved visitor chat is deleted after the "keep chats" months of FAQ Manager > Settings (12 at first). This happens when staff open the Visitors list.
-- Adds 1 column to faq_items, 1 to faq_settings, 2 tables and the functions below. Nothing existing is deleted or replaced.
-- ─────────────────────────────────────────────────────────────
begin;

do $$ begin
  if to_regprocedure('public._faq_search_core(text,boolean,integer)') is null or to_regprocedure('public._chat_office(timestamptz)') is null
     or to_regprocedure('public._hd_notify_staff(text,text,uuid,uuid,boolean)') is null or to_regprocedure('public._hd_need_full()') is null then
    raise exception 'STOPPED, nothing changed: run supabase_migration_faq_manager.sql, supabase_migration_chat_panel.sql and supabase_migration_helpdesk.sql first.';
  end if;
end $$;

alter table public.faq_items add column if not exists public_visible boolean not null default false;
alter table public.faq_settings add column if not exists visitor_enabled boolean not null default false;

create table if not exists public.visitor_chats (
  id              uuid primary key default gen_random_uuid(),
  token_hash      text not null unique,
  ip_hash         text not null default '',
  name            text not null,
  mobile          text not null default '',
  email           text not null default '',
  language        text not null default 'en',
  status          text not null default 'open' check (status in ('open', 'resolved')),
  urgent          boolean not null default false,
  unread_staff    boolean not null default true,      -- a visitor message no staff member has opened yet
  consent_at      timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  resolved_at     timestamptz
);
create table if not exists public.visitor_messages (
  id         uuid primary key default gen_random_uuid(),
  chat_id    uuid not null references public.visitor_chats(id) on delete cascade,
  seq        bigint generated always as identity,
  sender     text not null check (sender in ('visitor', 'staff', 'system')),
  staff_id   uuid,
  body       text not null check (char_length(body) <= 2000),
  created_at timestamptz not null default now()
);
create index if not exists visitor_messages_chat_idx on public.visitor_messages (chat_id, seq);
create index if not exists visitor_messages_at_idx on public.visitor_messages (created_at);
create index if not exists visitor_chats_list_idx on public.visitor_chats (status, last_message_at desc);
alter table public.visitor_chats enable row level security;      -- no policy on purpose: only the functions below read or write
alter table public.visitor_messages enable row level security;
revoke all on public.visitor_chats, public.visitor_messages from public, anon, authenticated;

-- ── helpers (not callable from outside) ──
create or replace function public._visitor_on()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select s.visitor_enabled from public.faq_settings s), false);
$$;
revoke all on function public._visitor_on() from public, anon, authenticated;

-- an FAQ a visitor may see
create or replace function public._visitor_faq_ok(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.faq_items i left join public.faq_topics t on t.id = i.topic_id
    where i.id = p_id and i.status = 'published' and i.public_visible
      and (t.id is null or not exists (select 1 from public.faq_topics x where x.id in (t.id, t.parent_id) and (x.hidden or x.needs_staff))));
$$;
revoke all on function public._visitor_faq_ok(uuid) from public, anon, authenticated;

create or replace function public._visitor_chat(p_token text)
returns public.visitor_chats language plpgsql stable security definer set search_path = public as $$
declare c public.visitor_chats;
begin
  select * into c from public.visitor_chats v where v.token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'utf8')), 'hex');
  if not found then raise exception 'This chat is no longer available. Please start a new one.'; end if;
  return c;
end;
$$;
revoke all on function public._visitor_chat(text) from public, anon, authenticated;

create or replace function public._visitor_ip()
returns text language plpgsql stable security definer set search_path = public as $$
declare v text;
begin
  begin
    -- cf-connecting-ip is written by the network in front of the database, so the sender cannot make it up (the first x-forwarded-for entry they can)
    v := btrim(coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'cf-connecting-ip',
                        split_part(coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for', ''), ',', 1)));
  exception when others then v := '';
  end;
  return case when coalesce(v, '') = '' then '' else encode(sha256(convert_to(v, 'utf8')), 'hex') end;
end;
$$;
revoke all on function public._visitor_ip() from public, anon, authenticated;

-- ── for visitors (anyone) ──
create or replace function public.visitor_menu(p_language text default 'en')
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_lang text := public._chat_lang(p_language);
  s public.faq_settings;
begin
  if not public._visitor_on() then return jsonb_build_object('enabled', false); end if;
  select * into s from public.faq_settings;
  return jsonb_build_object(
    'enabled', true,
    'office', public._chat_office(),
    'keep_months', s.retention_months,
    'faqs', coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'topic', coalesce(public._chat_pick(v_lang, t.name, t.name_fil, t.name_ceb), ''),
               'question', public._chat_pick(v_lang, i.question, i.question_fil, i.question_ceb)) order by coalesce(t.sort_order, 9999), t.name, i.question)
      from public.faq_items i left join public.faq_topics t on t.id = i.topic_id
      where public._visitor_faq_ok(i.id)), '[]'::jsonb));
end;
$$;

create or replace function public.visitor_answer(p_id uuid, p_language text default 'en')
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_lang text := public._chat_lang(p_language);
begin
  if not public._visitor_on() or not public._visitor_faq_ok(p_id) then raise exception 'That answer is not available.'; end if;
  return (select jsonb_build_object('id', i.id, 'question', public._chat_pick(v_lang, i.question, i.question_fil, i.question_ceb),
            'answer', public._chat_pick(v_lang, i.answer, i.answer_fil, i.answer_ceb), 'link_url', i.link_url, 'link_label', i.link_label)
          from public.faq_items i where i.id = p_id);
end;
$$;

-- What a typed question finds: the best public FAQs (ids), and the crisis message when the words ask for it. Nothing is stored.
create or replace function public.visitor_search(p_query text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_text text := left(btrim(coalesce(p_query, '')), 200);
  v_flags jsonb;
begin
  if not public._visitor_on() or v_text = '' then return jsonb_build_object('ids', '[]'::jsonb, 'urgent', null); end if;
  v_flags := public._faq_check_message(v_text);
  return jsonb_build_object(
    'urgent', case when (v_flags ->> 'urgent')::boolean then (select s.urgent_message from public.faq_settings s) end,
    'ids', coalesce((select jsonb_agg(x.id order by x.score desc) from (
             select m.id, m.score from public._faq_search_core(v_text, false, 100) m where public._visitor_faq_ok(m.id) order by m.score desc limit 5) x), '[]'::jsonb));
end;
$$;

create or replace function public.visitor_start(p_name text, p_mobile text, p_email text, p_consent boolean, p_text text, p_language text default 'en')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_mobile text := regexp_replace(coalesce(p_mobile, ''), '[\s\-().]', '', 'g');
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_text text := btrim(coalesce(p_text, ''));
  v_ip text := public._visitor_ip();
  v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_urgent boolean;
  v_id uuid;
begin
  if not public._visitor_on() then raise exception 'The chat is not available right now.'; end if;
  if char_length(v_name) < 2 or char_length(v_name) > 80 then raise exception 'Please write your name.'; end if;
  if v_mobile = '' and v_email = '' then raise exception 'Please give a mobile number or an email address.'; end if;
  if v_mobile <> '' and v_mobile !~ '^\+?[0-9]{7,15}$' then raise exception 'Please check the mobile number.'; end if;
  if v_email <> '' and (v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_email) > 120) then raise exception 'Please check the email address.'; end if;
  if not coalesce(p_consent, false) then raise exception 'Please tick the consent box.'; end if;
  if v_text = '' then raise exception 'Write your message.'; end if;
  if char_length(v_text) > 1000 then raise exception 'Your message is too long (1000 letters at most).'; end if;

  perform pg_advisory_xact_lock(hashtext('visitor_start'));      -- so the limits cannot be passed by sending many at the same moment
  if (select count(*) from public.visitor_chats c where c.created_at > now() - interval '1 hour') >= 30
     or (select count(*) from public.visitor_chats c where c.created_at > now() - interval '1 day') >= 150 then
    raise exception 'The chat is very busy. Please try again later, or visit the CEDO office.';
  end if;
  if v_ip <> '' and (select count(*) from public.visitor_chats c where c.ip_hash = v_ip and c.created_at > now() - interval '1 day') >= 5 then
    raise exception 'You have started several chats today. Please try again tomorrow, or visit the CEDO office.';
  end if;
  if (select count(*) from public.visitor_chats c where c.status = 'open' and ((v_mobile <> '' and c.mobile = v_mobile) or (v_email <> '' and c.email = v_email))) >= 3 then
    raise exception 'There are already open chats for this contact. Please wait for staff to answer them.';
  end if;

  v_urgent := (public._faq_check_message(v_text) ->> 'urgent')::boolean;
  insert into public.visitor_chats (token_hash, ip_hash, name, mobile, email, language, urgent)
    values (encode(sha256(convert_to(v_token, 'utf8')), 'hex'), v_ip, v_name, v_mobile, v_email, public._chat_lang(p_language), v_urgent) returning id into v_id;
  insert into public.visitor_messages (chat_id, sender, body) values (v_id, 'visitor', v_text);
  perform public._hd_notify_staff(case when v_urgent then 'URGENT visitor chat' else 'New visitor chat' end, 'A visitor sent a message. Open Scholar Helpdesk > Visitors.', v_id, null, false);
  return jsonb_build_object('token', v_token, 'urgent', case when v_urgent then (select s.urgent_message from public.faq_settings s) end);
end;
$$;

create or replace function public.visitor_send(p_token text, p_text text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c public.visitor_chats := public._visitor_chat(p_token);
  v_text text := btrim(coalesce(p_text, ''));
  v_urgent boolean;
  v_reopen integer;
begin
  if not public._visitor_on() then raise exception 'The chat is not available right now.'; end if;
  if v_text = '' then raise exception 'Write your message.'; end if;
  if char_length(v_text) > 1000 then raise exception 'Your message is too long (1000 letters at most).'; end if;
  perform pg_advisory_xact_lock(hashtext('visitor_send'));
  if (select count(*) from public.visitor_messages m where m.chat_id = c.id and m.sender = 'visitor' and m.created_at > now() - interval '1 minute') >= 5 then
    raise exception 'You are sending messages very fast. Please wait a minute.';
  end if;
  if (select count(*) from public.visitor_messages m where m.chat_id = c.id and m.sender = 'visitor' and m.created_at > now() - interval '1 day') >= 60
     or (select count(*) from public.visitor_messages m where m.sender = 'visitor' and m.created_at > now() - interval '1 hour') >= 300 then
    raise exception 'Too many messages for now. Please try again later, or visit the CEDO office.';
  end if;
  if c.status = 'resolved' then
    select s.reopen_days into v_reopen from public.faq_settings s;
    if c.resolved_at < now() - make_interval(days => v_reopen) then raise exception 'This chat is closed. Please start a new one.'; end if;
  end if;
  v_urgent := (public._faq_check_message(v_text) ->> 'urgent')::boolean;
  insert into public.visitor_messages (chat_id, sender, body) values (c.id, 'visitor', v_text);
  update public.visitor_chats set status = 'open', resolved_at = null, urgent = urgent or v_urgent, unread_staff = true, last_message_at = now() where id = c.id;
  -- one notice per unread stretch, so a long message run does not fill the bell
  if not c.unread_staff or (v_urgent and not c.urgent) then
    perform public._hd_notify_staff(case when v_urgent then 'URGENT visitor chat' else 'Visitor chat' end, 'A visitor sent a message. Open Scholar Helpdesk > Visitors.', c.id, null, false);
  end if;
  return jsonb_build_object('urgent', case when v_urgent then (select s.urgent_message from public.faq_settings s) end);
end;
$$;

-- The visitor's own chat: the messages after p_after. Staff appear as "CEDO staff" (no names).
create or replace function public.visitor_poll(p_token text, p_after bigint default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c public.visitor_chats := public._visitor_chat(p_token);
begin
  return jsonb_build_object('status', c.status, 'messages', coalesce((
    select jsonb_agg(jsonb_build_object('seq', x.seq, 'sender', x.sender, 'body', x.body, 'at', x.created_at) order by x.seq)
    from (select * from public.visitor_messages m where m.chat_id = c.id and m.seq > coalesce(p_after, 0) order by m.seq desc limit 200) x), '[]'::jsonb));
end;
$$;

-- ── for Helpdesk staff ──
create or replace function public.hd_visitor_counts()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._hd_need_full();
  return jsonb_build_object('unread', (select count(*) from public.visitor_chats c where c.status = 'open' and c.unread_staff), 'enabled', public._visitor_on(),
    'public_faqs', (select count(*) from public.faq_items i where public._visitor_faq_ok(i.id)));
end;
$$;

create or replace function public.hd_visitor_list(p_state text default 'open', p_search text default '', p_limit integer default 25, p_offset integer default 0)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_q text := replace(replace(replace(btrim(coalesce(p_search, '')), '\', '\\'), '%', '\%'), '_', '\_');
  v_state text := case when p_state = 'resolved' then 'resolved' else 'open' end;
begin
  perform public._hd_need_full();
  delete from public.visitor_chats c where c.status = 'resolved' and c.resolved_at < now() - make_interval(months => (select s.retention_months from public.faq_settings s));
  return jsonb_build_object(
    'total', (select count(*) from public.visitor_chats c where c.status = v_state and (v_q = '' or c.name ilike '%' || v_q || '%' or c.mobile ilike '%' || v_q || '%' or c.email ilike '%' || v_q || '%')),
    'rows', coalesce((select jsonb_agg(to_jsonb(x)) from (
      select c.id, c.name, c.mobile, c.email, c.status, c.urgent, c.unread_staff as unread, c.last_message_at,
             (select left(m.body, 120) from public.visitor_messages m where m.chat_id = c.id and m.sender <> 'system' order by m.seq desc limit 1) as preview
      from public.visitor_chats c
      where c.status = v_state and (v_q = '' or c.name ilike '%' || v_q || '%' or c.mobile ilike '%' || v_q || '%' or c.email ilike '%' || v_q || '%')
      order by c.urgent desc, c.unread_staff desc, c.last_message_at desc
      limit greatest(1, least(coalesce(p_limit, 25), 100)) offset greatest(0, coalesce(p_offset, 0))) x), '[]'::jsonb));
end;
$$;

create or replace function public.hd_visitor_open(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.visitor_chats;
begin
  perform public._hd_need_full();
  update public.visitor_chats set unread_staff = false where id = p_id returning * into c;
  if not found then raise exception 'That chat was not found.'; end if;
  return jsonb_build_object(
    'chat', jsonb_build_object('id', c.id, 'name', c.name, 'mobile', c.mobile, 'email', c.email, 'status', c.status, 'urgent', c.urgent, 'language', c.language, 'created_at', c.created_at),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('seq', m.seq, 'sender', m.sender, 'staff', case when m.sender = 'staff' then public._faq_name(m.staff_id) end, 'body', m.body, 'at', m.created_at) order by m.seq)
                          from public.visitor_messages m where m.chat_id = c.id), '[]'::jsonb));
end;
$$;

create or replace function public.hd_visitor_reply(p_id uuid, p_text text)
returns void language plpgsql security definer set search_path = public as $$
declare v_text text := btrim(coalesce(p_text, ''));
begin
  perform public._hd_need_full();
  if v_text = '' then raise exception 'Write the message.'; end if;
  if char_length(v_text) > 2000 then raise exception 'The message is too long (2000 letters at most).'; end if;
  update public.visitor_chats set last_message_at = now(), unread_staff = false where id = p_id and status = 'open';
  if not found then raise exception 'That chat is not open.'; end if;
  insert into public.visitor_messages (chat_id, sender, staff_id, body) values (p_id, 'staff', auth.uid(), v_text);
end;
$$;

create or replace function public.hd_visitor_resolve(p_id uuid, p_resolve boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._hd_need_full();
  update public.visitor_chats set status = case when p_resolve then 'resolved' else 'open' end, resolved_at = case when p_resolve then now() end, unread_staff = false
    where id = p_id and status = case when p_resolve then 'open' else 'resolved' end;
  if not found then raise exception 'That chat was already changed. Refresh the list.'; end if;
  insert into public.visitor_messages (chat_id, sender, staff_id, body) values (p_id, 'system', auth.uid(), case when p_resolve then 'resolved' else 'reopened' end);
end;
$$;

create or replace function public.hd_visitor_set_enabled(p_on boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._hd_need_full();
  update public.faq_settings set visitor_enabled = coalesce(p_on, false), updated_at = now(), updated_by = auth.uid() where id;
end;
$$;

-- ── for the FAQ Manager: which FAQs visitors may see ──
create or replace function public.faq_admin_public_ids()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._faq_need_admin();
  return coalesce((select jsonb_agg(i.id) from public.faq_items i where i.public_visible), '[]'::jsonb);
end;
$$;

create or replace function public.faq_admin_set_public(p_ids uuid[], p_public boolean)
returns integer language plpgsql security definer set search_path = public as $$
declare v_n integer;
begin
  perform public._faq_need_admin();
  update public.faq_items set public_visible = coalesce(p_public, false) where id = any (coalesce(p_ids, '{}'::uuid[])) and public_visible is distinct from coalesce(p_public, false);
  get diagnostics v_n = row_count;
  if v_n > 0 then perform public._faq_log('item', '', case when p_public then 'Showed ' else 'Hid ' end || v_n || ' FAQ(s) ' || case when p_public then 'to' else 'from' end || ' visitors.'); end if;
  return v_n;
end;
$$;

revoke all on function public.visitor_menu(text), public.visitor_answer(uuid, text), public.visitor_search(text), public.visitor_start(text, text, text, boolean, text, text), public.visitor_send(text, text), public.visitor_poll(text, bigint) from public;
grant execute on function public.visitor_menu(text), public.visitor_answer(uuid, text), public.visitor_search(text), public.visitor_start(text, text, text, boolean, text, text), public.visitor_send(text, text), public.visitor_poll(text, bigint) to anon, authenticated;
revoke all on function public.hd_visitor_counts(), public.hd_visitor_list(text, text, integer, integer), public.hd_visitor_open(uuid), public.hd_visitor_reply(uuid, text), public.hd_visitor_resolve(uuid, boolean), public.hd_visitor_set_enabled(boolean), public.faq_admin_public_ids(), public.faq_admin_set_public(uuid[], boolean) from public, anon;
grant execute on function public.hd_visitor_counts(), public.hd_visitor_list(text, text, integer, integer), public.hd_visitor_open(uuid), public.hd_visitor_reply(uuid, text), public.hd_visitor_resolve(uuid, boolean), public.hd_visitor_set_enabled(boolean), public.faq_admin_public_ids(), public.faq_admin_set_public(uuid[], boolean) to authenticated;

notify pgrst, 'reload schema';
commit;
