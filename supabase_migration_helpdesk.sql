-- ─────────────────────────────────────────────────────────────
-- supabase_migration_helpdesk.sql
-- Scholar chat, PHASE 3: the Scholar Helpdesk. A chat that the assistant cannot solve now REALLY goes to staff, staff answer it, and the scholar sees the answer.
-- Needs supabase_migration_faq_manager.sql (Phase 1) and supabase_migration_chat_panel.sql (Phase 2) to be run first.
--
-- What it does
--   • Tag "scholar_helpdesk" (set in Staff Accounts): staff with it see the Scholar Helpdesk tool. Staff with the Scholar Consultation tag can open URGENT chats only.
--   • New tables: helpdesk_notes (internal notes, never shown to a scholar), helpdesk_transfers (who handed a chat to whom), helpdesk_quick_replies.
--   • helpdesk_messages gets a running number (seq), so messages written in the same instant always keep their order (history, new-message check).
--   • "Talk to a staff member" now forwards the chat (state "waiting for staff"). Urgent words forward it at once as URGENT.
--   • A scholar's later messages in a forwarded chat go to staff (no menu or search), and a chat staff marked resolved can be re-opened by the scholar for the number of days in the FAQ Manager's Settings.
--   • Bell notifications: staff get one (generic text, no name) for new, urgent and handed-over chats; the scholar gets one when staff reply (phone push opens the chat).
--   • The standard urgent message gets its sentence "I am also sending your message to CEDO staff." back (it is true now).
--   • helpdesk_purge_old(): erases the text of chats 12 months (the FAQ Manager's setting) after they were resolved, and keeps the counts for reports. Scheduled daily when pg_cron is switched on.
-- Existing data is not deleted or changed. Two existing functions are replaced (the phone-push texts) with a "stop and change nothing if it does not look as expected" check.
-- Safe to run twice. To remove it: undo_helpdesk.sql (that erases every internal note, transfer and quick reply; the chat messages stay).
-- ─────────────────────────────────────────────────────────────
begin;

do $$
begin
  if to_regclass('public.helpdesk_conversations') is null or to_regprocedure('public.chat_send(uuid,text,text)') is null then
    raise exception 'STOPPED, nothing changed: run supabase_migration_faq_manager.sql and then supabase_migration_chat_panel.sql first.';
  end if;
  if to_regclass('public.notifications') is null or to_regclass('public.scholar_notifications') is null or to_regprocedure('public.is_it_admin()') is null then
    raise exception 'STOPPED, nothing changed: the notification tables or is_it_admin() are missing (older database files have not been run).';
  end if;
end $$;

-- ── 1. Tables ───────────────────────────────────────────────
alter table public.helpdesk_messages add column if not exists seq bigint generated always as identity;
create index if not exists helpdesk_messages_seq_idx on public.helpdesk_messages (conversation_id, seq);

alter table public.helpdesk_conversations add column if not exists resolved_by uuid;
alter table public.helpdesk_conversations add column if not exists reopened_count integer not null default 0;
alter table public.helpdesk_conversations add column if not exists erased_at timestamptz;
create index if not exists helpdesk_conversations_state_idx on public.helpdesk_conversations (state, updated_at desc) where state <> 'assistant';

create table if not exists public.helpdesk_notes (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.helpdesk_conversations(id) on delete cascade,
  staff_id        uuid not null,
  staff_name      text not null default '',
  body            text not null check (btrim(body) <> '' and char_length(body) <= 2000),
  created_at      timestamptz not null default now()
);
create index if not exists helpdesk_notes_conv_idx on public.helpdesk_notes (conversation_id, created_at);

create table if not exists public.helpdesk_transfers (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.helpdesk_conversations(id) on delete cascade,
  from_staff      uuid,
  from_name       text not null default '',
  to_staff        uuid not null,
  to_name         text not null default '',
  note            text not null default '' check (char_length(note) <= 500),
  created_at      timestamptz not null default now()
);
create index if not exists helpdesk_transfers_conv_idx on public.helpdesk_transfers (conversation_id, created_at);

create table if not exists public.helpdesk_quick_replies (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null,
  shared     boolean not null default false,
  title      text not null check (btrim(title) <> '' and char_length(title) <= 80),
  body       text not null check (btrim(body) <> '' and char_length(body) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.helpdesk_notes enable row level security;
alter table public.helpdesk_transfers enable row level security;
alter table public.helpdesk_quick_replies enable row level security;
revoke all on public.helpdesk_notes, public.helpdesk_transfers, public.helpdesk_quick_replies from anon, authenticated;      -- only through the functions below

-- ── 2. Who is who ───────────────────────────────────────────
create or replace function public.is_scholar_helpdesk()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.staff_account_tags t where t.staff_id = auth.uid() and t.tag_key = 'scholar_helpdesk');
$$;
revoke all on function public.is_scholar_helpdesk() from public, anon;
grant execute on function public.is_scholar_helpdesk() to authenticated;

create or replace function public._hd_is_counselor()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.staff_account_tags t where t.staff_id = auth.uid() and t.tag_key = 'scholar_counseling');
$$;
revoke all on function public._hd_is_counselor() from public, anon, authenticated;

-- Helpdesk staff, or consultation staff (who only ever see urgent chats): anyone else is stopped.
create or replace function public._hd_need()
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not (public.is_scholar_helpdesk() or public._hd_is_counselor()) then
    raise exception 'Not authorized: only staff with the Scholar Helpdesk tag can do this.';
  end if;
end;
$$;
revoke all on function public._hd_need() from public, anon, authenticated;

create or replace function public._hd_need_full()
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_scholar_helpdesk() then raise exception 'Not authorized: only staff with the Scholar Helpdesk tag can do this.'; end if;
end;
$$;
revoke all on function public._hd_need_full() from public, anon, authenticated;

-- May the signed-in staff member open this chat? Helpdesk staff: every forwarded chat. Consultation staff: only urgent ones.
create or replace function public._hd_can_open(p_conv uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.helpdesk_conversations c
    where c.id = p_conv and c.state <> 'assistant' and c.erased_at is null
      and (public.is_scholar_helpdesk() or (public._hd_is_counselor() and c.urgent)));
$$;
revoke all on function public._hd_can_open(uuid) from public, anon, authenticated;

create or replace function public._hd_name(p_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select nullif(btrim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')), '') from public.users u where u.id = p_id), 'Staff');
$$;
revoke all on function public._hd_name(uuid) from public, anon, authenticated;

-- May this person be given the chat? (Helpdesk tag; consultation tag for an urgent chat.)
create or replace function public._hd_can_receive(p_staff uuid, p_urgent boolean)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.staff_account_tags t where t.staff_id = p_staff and (t.tag_key = 'scholar_helpdesk' or (p_urgent and t.tag_key = 'scholar_counseling')));
$$;
revoke all on function public._hd_can_receive(uuid, boolean) from public, anon, authenticated;

-- ── 3. Notifications ────────────────────────────────────────
-- To one staff member, or to every Helpdesk staff member (and, for an urgent chat, every consultation staff member). Generic text: no name of a scholar.
create or replace function public._hd_notify_staff(p_title text, p_message text, p_conv uuid, p_only uuid, p_urgent boolean)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.notifications (id, type, user_id, user_name, title, message, "timestamp", read, reference_id)
  select gen_random_uuid(), 'helpdesk', t.staff_id, '', p_title, p_message, now(), false, p_conv::text
  from (select distinct a.staff_id from public.staff_account_tags a
        where case when p_only is not null then a.staff_id = p_only
                   else a.tag_key = 'scholar_helpdesk' or (coalesce(p_urgent, false) and a.tag_key = 'scholar_counseling') end) t
  where exists (select 1 from public.users u where u.id = t.staff_id);
$$;
revoke all on function public._hd_notify_staff(text, text, uuid, uuid, boolean) from public, anon, authenticated;

-- To the scholar's bell (and phone push). One unread notice at a time, so a long conversation does not fill the bell.
create or replace function public._hd_notify_scholar(p_scholar text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.scholar_notifications n where n.scholar_id_number = p_scholar and n.kind = 'helpdesk' and n.read_at is null and n.created_at > now() - interval '10 minutes') then return; end if;
  insert into public.scholar_notifications (scholar_id_number, kind, title, body)
  values (p_scholar, 'helpdesk', 'CEDO Helpdesk', 'You have a new reply to your chat. Open the portal to read it.');
end;
$$;
revoke all on function public._hd_notify_scholar(text) from public, anon, authenticated;

-- The phone-push texts: a scholar's chat notice opens the chat; a staff chat notice opens the Scholar Helpdesk.
-- The functions are replaced as a whole (the way the survey and Storage Tool files did it), after checking they are still a version this file knows (it keeps the survey and Storage Tool texts).
do $$
declare v_def text;
begin
  if to_regclass('public.push_outbox') is null or to_regprocedure('public._push_enqueue_scholar()') is null or to_regprocedure('public._push_enqueue_staff()') is null then
    return;       -- the phone-push file has not been run: nothing to change (the bell still works)
  end if;
  v_def := pg_get_functiondef('public._push_enqueue_scholar()'::regprocedure);
  if v_def not like '%helpdesk%' then
    if v_def not like '%service=renewal%' then
      raise exception 'STOPPED, nothing changed: _push_enqueue_scholar() does not look as expected. Please tell the developer.';
    end if;
    execute $f$
      create or replace function public._push_enqueue_scholar()
      returns trigger language plpgsql security definer set search_path = public as $body$
      begin
        if exists (select 1 from public.push_subscriptions s where s.scholar_id_number = new.scholar_id_number) then
          insert into public.push_outbox (owner_kind, scholar_id_number, title, body, url)
          values ('scholar', new.scholar_id_number, new.title, new.body,
                  case when new.kind = 'survey' then '/CEDO/portal'
                       when new.kind = 'helpdesk' then '/CEDO/portal?chat=open'
                       else '/CEDO/portal?formsTab=services&service=renewal&panel=services' end);
        end if;
        return null;
      end; $body$;
    $f$;
  end if;
  v_def := pg_get_functiondef('public._push_enqueue_staff()'::regprocedure);
  if v_def not like '%helpdesk%' then
    if v_def not like '%scholarRenewal%' or v_def not like '%push_outbox%' then
      raise exception 'STOPPED, nothing changed: _push_enqueue_staff() does not look as expected. Please tell the developer.';
    end if;
    execute $f$
      create or replace function public._push_enqueue_staff()
      returns trigger language plpgsql security definer set search_path = public as $body$
      begin
        if exists (select 1 from public.push_subscriptions s where s.staff_id = new.user_id) then
          -- Generic text on purpose: a lock screen never shows a scholar's name, a task title or a visitor's name. The full text is in the bell.
          insert into public.push_outbox (owner_kind, staff_id, title, body, url)
          values ('staff', new.user_id,
            case new.type when 'renewal' then 'Scholar Renewal' when 'storage' then 'Storage Tool' when 'helpdesk' then 'Scholar Helpdesk' else 'CEDO' end,
            case new.type when 'renewal' then 'You have a new notification about a renewal case. Open the portal to read it.'
                          when 'storage' then 'You have a new notification about your files. Open the portal to read it.'
                          when 'helpdesk' then 'A scholar chat needs you. Open the portal to read it.'
                          else 'You have a new notification. Open the portal to read it.' end,
            case new.type when 'renewal' then '/?page=scholarRenewal' when 'storage' then '/?page=storageTool' when 'helpdesk' then '/?page=scholarHelpdesk' else '/?page=notifications' end);
        end if;
        return null;
      end; $body$;
    $f$;
  end if;
end $$;

-- ── 4. The scholar's side (these replace the Phase 2 versions) ──
create or replace function public._chat_msg_json(m public.helpdesk_messages)
returns jsonb
language sql
immutable
as $$
  select jsonb_build_object('id', m.id, 'seq', m.seq, 'sender', m.sender, 'kind', m.kind, 'body', m.body, 'payload', m.payload, 'created_at', m.created_at);
$$;
revoke all on function public._chat_msg_json(public.helpdesk_messages) from public, anon, authenticated;

-- May the scholar still write in this resolved chat (it was closed less than "reopen days" ago)?
create or replace function public._chat_can_reopen(p_resolved_at timestamptz)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_resolved_at is not null and p_resolved_at > now() - make_interval(days => (select s.reopen_days from public.faq_settings s));
$$;
revoke all on function public._chat_can_reopen(timestamptz) from public, anon, authenticated;

create or replace function public._chat_conv_json(c public.helpdesk_conversations)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('id', c.id, 'state', c.state, 'urgent', c.urgent, 'created_at', c.created_at, 'updated_at', c.updated_at,
    'can_reopen', c.state = 'resolved' and public._chat_can_reopen(c.resolved_at),
    'reopen_days', (select s.reopen_days from public.faq_settings s));
$$;
revoke all on function public._chat_conv_json(public.helpdesk_conversations) from public, anon, authenticated;

create or replace function public.chat_start(p_conversation uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me text := public._chat_scholar();
  s public.faq_settings;
  v_prefs public.helpdesk_scholar_prefs;
  v_conv public.helpdesk_conversations;
begin
  select * into s from public.faq_settings;
  select * into v_prefs from public.helpdesk_scholar_prefs where scholar_id_number = v_me;
  if p_conversation is not null then
    select * into v_conv from public.helpdesk_conversations where id = p_conversation and scholar_id_number = v_me;
    if not found then raise exception 'That chat was not found.'; end if;
  else
    select * into v_conv from public.helpdesk_conversations where scholar_id_number = v_me order by updated_at desc limit 1;
  end if;
  if v_conv.id is not null and v_conv.state <> 'assistant' then
    update public.helpdesk_conversations set scholar_last_read_at = now() where id = v_conv.id;      -- opening the chat reads the staff's answers
  end if;
  return jsonb_build_object(
    'language', coalesce(v_prefs.language, 'en'),
    'privacy_accepted', v_prefs.privacy_accepted_at is not null,
    'greeting', s.greeting,
    'urgent_message', s.urgent_message,
    'privacy_notice', replace(s.privacy_notice, '{months}', s.retention_months::text),
    'office', public._chat_office(now()),
    'topics', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'parent_id', t.parent_id, 'name', t.name, 'name_fil', t.name_fil, 'name_ceb', t.name_ceb, 'icon', t.icon, 'needs_staff', t.needs_staff)
                       order by coalesce(p.sort_order, t.sort_order), coalesce(p.name, t.name), (t.parent_id is not null), t.sort_order, t.name)
      from public.faq_topics t left join public.faq_topics p on p.id = t.parent_id
      where not t.hidden and (p.id is null or not p.hidden)
        and (t.needs_staff or exists (select 1 from public.faq_items i where i.status = 'published' and (i.topic_id = t.id or i.topic_id in (select c.id from public.faq_topics c where c.parent_id = t.id and not c.hidden))))
    ), '[]'::jsonb),
    'conversation', case when v_conv.id is null then null else public._chat_conv_json(v_conv) end,
    'messages', coalesce((
      select jsonb_agg(public._chat_msg_json(x) order by x.seq)
      from (select * from public.helpdesk_messages where conversation_id = v_conv.id order by seq desc limit 150) x
    ), '[]'::jsonb));
end;
$$;
revoke all on function public.chat_start(uuid) from public, anon;
grant execute on function public.chat_start(uuid) to authenticated;

create or replace function public.chat_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare v_me text := public._chat_scholar();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', c.id, 'updated_at', c.updated_at, 'urgent', c.urgent, 'state', c.state,
      'unread', c.state <> 'assistant' and exists (select 1 from public.helpdesk_messages m where m.conversation_id = c.id and m.sender = 'staff' and (c.scholar_last_read_at is null or m.created_at > c.scholar_last_read_at)),
      'preview', coalesce((select left(m.body, 80) from public.helpdesk_messages m where m.conversation_id = c.id and m.sender = 'scholar' order by m.seq limit 1), ''),
      'messages', (select count(*) from public.helpdesk_messages m where m.conversation_id = c.id)) order by c.updated_at desc)
    from (select * from public.helpdesk_conversations where scholar_id_number = v_me and erased_at is null order by updated_at desc limit 20) c
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.chat_list() from public, anon;
grant execute on function public.chat_list() to authenticated;

-- Which chat has an answer from staff that the scholar has not read yet (for the dot on the chat button).
create or replace function public.chat_unread()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me text := public._chat_scholar();
  v_n integer;
  v_id uuid;
begin
  select count(*), (array_agg(c.id order by c.updated_at desc))[1] into v_n, v_id
  from public.helpdesk_conversations c
  where c.scholar_id_number = v_me and c.state <> 'assistant' and c.erased_at is null
    and exists (select 1 from public.helpdesk_messages m where m.conversation_id = c.id and m.sender = 'staff' and (c.scholar_last_read_at is null or m.created_at > c.scholar_last_read_at));
  return jsonb_build_object('count', coalesce(v_n, 0), 'conversation_id', v_id);
end;
$$;
revoke all on function public.chat_unread() from public, anon;
grant execute on function public.chat_unread() to authenticated;

-- The new messages of a chat that is open with staff (the panel asks every few seconds). Reading them marks the staff's answers as read.
create or replace function public.chat_poll(p_conversation uuid, p_after bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me text := public._chat_scholar();
  c public.helpdesk_conversations;
  v_msgs jsonb;
begin
  select * into c from public.helpdesk_conversations where id = p_conversation and scholar_id_number = v_me;
  if not found then raise exception 'That chat was not found.'; end if;
  select coalesce(jsonb_agg(public._chat_msg_json(x) order by x.seq), '[]'::jsonb) into v_msgs
  from (select * from public.helpdesk_messages where conversation_id = c.id and seq > coalesce(p_after, 0) order by seq limit 100) x;
  if c.state <> 'assistant' and exists (select 1 from public.helpdesk_messages m where m.conversation_id = c.id and m.sender = 'staff' and (c.scholar_last_read_at is null or m.created_at > c.scholar_last_read_at)) then
    update public.helpdesk_conversations set scholar_last_read_at = now() where id = c.id;
  end if;
  return jsonb_build_object('conversation', public._chat_conv_json(c), 'messages', v_msgs);
end;
$$;
revoke all on function public.chat_poll(uuid, bigint) from public, anon;
grant execute on function public.chat_poll(uuid, bigint) to authenticated;

-- Sends the chat to the Helpdesk: the state becomes "waiting for staff", and the staff are told (generic text).
create or replace function public._chat_forward(p_conv uuid, p_urgent boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v_msg jsonb;
begin
  update public.helpdesk_conversations
     set state = 'waiting_staff', assigned_to = null, forwarded_at = coalesce(forwarded_at, now()), urgent = urgent or p_urgent, resolved_at = null, updated_at = now()
   where id = p_conv;
  v_msg := public._chat_say(p_conv, 'system', 'text', 'Your chat was sent to a CEDO staff member.',
    jsonb_build_object('key', 'forwarded', 'urgent', p_urgent, 'office', public._chat_office(now())));
  perform public._hd_notify_staff(case when p_urgent then 'URGENT: a scholar chat needs a reply now' else 'A scholar chat needs you' end,
    case when p_urgent then 'An urgent scholar chat was forwarded to the Helpdesk. Open the Scholar Helpdesk to read it.' else 'A scholar chat was forwarded to the Helpdesk. Open the Scholar Helpdesk to read it.' end,
    p_conv, null, p_urgent);
  return v_msg;
end;
$$;
revoke all on function public._chat_forward(uuid, boolean) from public, anon, authenticated;

create or replace function public.chat_send(p_conversation uuid, p_text text, p_language text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me text := public._chat_scholar();
  v_lang text := public._chat_lang(p_language);
  v_text text := btrim(coalesce(p_text, ''));
  v_conv uuid;
  c public.helpdesk_conversations;
  v_flags jsonb;
  v_urgent boolean;
  v_best uuid;
  v_best_row public.faq_items;
  v_rel jsonb;
  v_out jsonb := '[]'::jsonb;
  s public.faq_settings;
  v_clean text;
begin
  if v_text = '' then raise exception 'Type your question first.'; end if;
  if char_length(v_text) > 500 then raise exception 'Your message is too long (500 letters at most).'; end if;
  perform public._chat_limit(v_me);
  v_conv := public._chat_conv(v_me, p_conversation);
  select * into s from public.faq_settings;
  select * into c from public.helpdesk_conversations where id = v_conv;
  v_flags := public._faq_check_message(v_text);
  v_urgent := coalesce((v_flags->>'urgent')::boolean, false);

  -- A chat that is already with staff (or was resolved lately): the message goes to staff. There is no menu or search here.
  if c.state <> 'assistant' then
    if c.state = 'resolved' then
      if not public._chat_can_reopen(c.resolved_at) then
        raise exception 'This chat was closed more than % days ago. Please start a new chat.', s.reopen_days;
      end if;
      update public.helpdesk_conversations
         set state = case when assigned_to is null then 'waiting_staff' else 'assigned' end, resolved_at = null, resolved_by = null, reopened_count = reopened_count + 1
       where id = v_conv;
      perform public._hd_notify_staff('A scholar chat was re-opened', 'A scholar wrote again in a chat that was resolved. Open the Scholar Helpdesk to read it.', v_conv, c.assigned_to, c.urgent);
    elsif c.state = 'waiting_scholar' then
      update public.helpdesk_conversations set state = case when assigned_to is null then 'waiting_staff' else 'assigned' end where id = v_conv;
      perform public._hd_notify_staff('A scholar answered your chat', 'A scholar replied in a chat you are handling. Open the Scholar Helpdesk to read it.', v_conv, c.assigned_to, c.urgent);
    end if;
    v_out := v_out || public._chat_say(v_conv, 'scholar', 'text', v_text, '{}'::jsonb);
    if v_urgent then
      v_out := v_out || public._chat_say(v_conv, 'assistant', 'urgent', s.urgent_message, jsonb_build_object('phrase', v_flags->>'urgent_phrase'));
      if not c.urgent then
        update public.helpdesk_conversations set urgent = true where id = v_conv;
        perform public._hd_notify_staff('URGENT: a scholar chat needs a reply now', 'A scholar chat now contains urgent words. Open the Scholar Helpdesk to read it.', v_conv, null, true);
      end if;
    end if;
    return jsonb_build_object('conversation_id', v_conv, 'messages', v_out, 'conversation', public._chat_conv_json((select x from public.helpdesk_conversations x where x.id = v_conv)));
  end if;

  v_out := v_out || public._chat_say(v_conv, 'scholar', 'text', v_text, '{}'::jsonb);
  if v_urgent then
    -- Safety first: the caring message and the hotlines at once, and the chat goes to staff as URGENT.
    v_out := v_out || public._chat_say(v_conv, 'assistant', 'urgent', s.urgent_message, jsonb_build_object('phrase', v_flags->>'urgent_phrase'));
    update public.helpdesk_conversations
       set category = case when btrim(category) = '' then 'Urgent concern' else category end,
           description = case when btrim(description) = '' then left(v_text, 1000) else description end
     where id = v_conv;
    v_out := v_out || public._chat_forward(v_conv, true);
    return jsonb_build_object('conversation_id', v_conv, 'messages', v_out, 'conversation', public._chat_conv_json((select x from public.helpdesk_conversations x where x.id = v_conv)));
  end if;
  if coalesce((v_flags->>'wants_staff')::boolean, false) then
    v_out := v_out || public._chat_say(v_conv, 'assistant', 'handover', 'You asked for a staff member.', jsonb_build_object('reason', 'asked'));
    return jsonb_build_object('conversation_id', v_conv, 'messages', v_out);
  end if;
  select m.id into v_best from public._faq_search_core(v_text, false, 3) m order by m.score desc limit 1;
  if v_best is null then
    v_clean := public._chat_clean_query(v_text);
    if char_length(v_clean) >= 3 then
      insert into public.faq_search_log (query) values (v_clean) on conflict (day, query) do update set times = public.faq_search_log.times + 1;
    end if;
    v_out := v_out || public._chat_say(v_conv, 'assistant', 'handover', 'I could not find an answer to that.', jsonb_build_object('reason', 'no_match'));
    return jsonb_build_object('conversation_id', v_conv, 'messages', v_out);
  end if;
  select * into v_best_row from public.faq_items where id = v_best;
  v_rel := public._chat_related(v_text, v_lang, v_best, 2);
  v_out := v_out || public._chat_say(v_conv, 'assistant', 'faq', public._chat_pick(v_lang, v_best_row.answer, v_best_row.answer_fil, v_best_row.answer_ceb),
    public._chat_faq_payload(v_best, v_lang, left(v_text, 200)) || jsonb_build_object('related', v_rel));
  return jsonb_build_object('conversation_id', v_conv, 'messages', v_out);
end;
$$;
revoke all on function public.chat_send(uuid, text, text) from public, anon;
grant execute on function public.chat_send(uuid, text, text) to authenticated;

create or replace function public.chat_handover(p_conversation uuid, p_category text, p_description text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me text := public._chat_scholar();
  v_conv uuid;
  v_state text;
  v_desc text := btrim(coalesce(p_description, ''));
  v_cat text := btrim(coalesce(p_category, ''));
  v_out jsonb := '[]'::jsonb;
begin
  if v_cat = '' then raise exception 'Choose what your concern is about.'; end if;
  if char_length(v_cat) > 120 then raise exception 'The category is too long.'; end if;
  if char_length(v_desc) < 5 then raise exception 'Please write a few words about your concern.'; end if;
  if char_length(v_desc) > 1000 then raise exception 'Your description is too long (1000 letters at most).'; end if;
  perform public._chat_limit(v_me);
  v_conv := public._chat_conv(v_me, p_conversation);
  select state into v_state from public.helpdesk_conversations where id = v_conv;
  if v_state <> 'assistant' then raise exception 'This chat is already with staff. Write your message in the chat, or start a new chat.'; end if;
  update public.helpdesk_conversations set category = v_cat, description = v_desc where id = v_conv;
  v_out := v_out || public._chat_say(v_conv, 'scholar', 'handover', v_desc, jsonb_build_object('category', v_cat));
  v_out := v_out || public._chat_forward(v_conv, false);
  return jsonb_build_object('conversation_id', v_conv, 'messages', v_out, 'conversation', public._chat_conv_json((select x from public.helpdesk_conversations x where x.id = v_conv)));
end;
$$;
revoke all on function public.chat_handover(uuid, text, text) from public, anon;
grant execute on function public.chat_handover(uuid, text, text) to authenticated;

-- The standard urgent message may promise staff again: it is true now. Only the standard wording is changed; a text staff wrote themselves is left alone.
update public.faq_settings
   set urgent_message = 'I''m really sorry you are going through this. You are not alone. Please call the NCMH Crisis Hotline at 1553 (free) or 911 right now. I am also sending your message to CEDO staff.'
 where urgent_message = 'I''m really sorry you are going through this. You are not alone. Please call the NCMH Crisis Hotline at 1553 (free) or 911 right now.';

-- ── 5. The staff's side ─────────────────────────────────────
-- Numbers for the tabs and the badge.
create or replace function public.hd_counts()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare v_full boolean := public.is_scholar_helpdesk();
begin
  perform public._hd_need();
  return (
    select jsonb_build_object(
      'new', count(*) filter (where c.state = 'waiting_staff'),
      'mine', count(*) filter (where c.state = 'assigned' and c.assigned_to = auth.uid()),
      'waiting', count(*) filter (where c.state = 'waiting_scholar'),
      'urgent_open', count(*) filter (where c.urgent and c.state <> 'resolved'),
      'full', v_full)
    from public.helpdesk_conversations c
    where c.state <> 'assistant' and c.erased_at is null and (v_full or c.urgent));
end;
$$;
revoke all on function public.hd_counts() from public, anon;
grant execute on function public.hd_counts() to authenticated;

create or replace function public.hd_queue(p_tab text, p_search text default '', p_category text default '', p_urgent boolean default false, p_limit integer default 25, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_full boolean := public.is_scholar_helpdesk();
  v_q text := nullif(lower(btrim(coalesce(p_search, ''))), '');
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 50);
  v_total integer := 0;
  v_rows jsonb;
begin
  perform public._hd_need();
  if coalesce(p_tab, '') not in ('new', 'mine', 'waiting', 'resolved', 'all') then raise exception 'Unknown list.'; end if;
  with f as (
    select c.*, s.first_name, s.last_name
    from public.helpdesk_conversations c join public.scholars s on s.scholar_id_number = c.scholar_id_number
    where c.state <> 'assistant' and c.erased_at is null and (v_full or c.urgent)
      and case p_tab when 'new' then c.state = 'waiting_staff'
                     when 'mine' then c.state = 'assigned' and c.assigned_to = auth.uid()
                     when 'waiting' then c.state = 'waiting_scholar'
                     when 'resolved' then c.state = 'resolved'
                     else true end
      and (nullif(btrim(coalesce(p_category, '')), '') is null or c.category = btrim(p_category))
      and (not coalesce(p_urgent, false) or c.urgent)
      and (v_q is null or position(v_q in lower(s.first_name || ' ' || s.last_name)) > 0 or position(v_q in lower(s.scholar_id_number)) > 0 or position(v_q in lower(c.description)) > 0)
  ), paged as (
    select f.*, count(*) over () as total
    from f
    order by (f.urgent and f.state <> 'resolved') desc,
             case when p_tab in ('new', 'mine') then extract(epoch from f.forwarded_at) else -extract(epoch from f.updated_at) end,
             f.id
    offset greatest(coalesce(p_offset, 0), 0) limit v_limit
  )
  select coalesce(max(p.total), 0)::integer,
         coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'scholar_id_number', p.scholar_id_number, 'scholar_name', btrim(p.first_name || ' ' || p.last_name),
           'category', p.category, 'description', left(p.description, 160), 'urgent', p.urgent, 'state', p.state, 'assigned_to', p.assigned_to,
           'assigned_name', case when p.assigned_to is null then '' else public._hd_name(p.assigned_to) end,
           'forwarded_at', p.forwarded_at, 'updated_at', p.updated_at, 'resolved_at', p.resolved_at,
           'last_message', coalesce((select left(m.body, 120) from public.helpdesk_messages m where m.conversation_id = p.id and m.sender in ('scholar', 'staff') order by m.seq desc limit 1), ''),
           'awaiting_reply', coalesce((select m.sender = 'scholar' from public.helpdesk_messages m where m.conversation_id = p.id and m.sender in ('scholar', 'staff') order by m.seq desc limit 1), false))
         order by (p.urgent and p.state <> 'resolved') desc,
                  case when p_tab in ('new', 'mine') then extract(epoch from p.forwarded_at) else -extract(epoch from p.updated_at) end, p.id), '[]'::jsonb)
    into v_total, v_rows
  from paged p;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end;
$$;
revoke all on function public.hd_queue(text, text, text, boolean, integer, integer) from public, anon;
grant execute on function public.hd_queue(text, text, text, boolean, integer, integer) to authenticated;

-- One whole chat for staff: the scholar's basic details (only for a chat that was forwarded), every message including what the assistant showed, the internal notes and the transfers.
create or replace function public.hd_open(p_conversation uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  c public.helpdesk_conversations;
  sc public.scholars;
  v_can_act boolean;
begin
  perform public._hd_need();
  if not public._hd_can_open(p_conversation) then raise exception 'That chat was not found, or you may not open it.'; end if;
  select * into c from public.helpdesk_conversations where id = p_conversation;
  select * into sc from public.scholars where scholar_id_number = c.scholar_id_number;
  v_can_act := c.state <> 'resolved' and (c.assigned_to is null or c.assigned_to = auth.uid());
  return jsonb_build_object(
    'conversation', jsonb_build_object('id', c.id, 'state', c.state, 'category', c.category, 'description', c.description, 'urgent', c.urgent, 'assigned_to', c.assigned_to,
       'assigned_name', case when c.assigned_to is null then '' else public._hd_name(c.assigned_to) end, 'mine', c.assigned_to = auth.uid(),
       'forwarded_at', c.forwarded_at, 'first_staff_reply_at', c.first_staff_reply_at, 'resolved_at', c.resolved_at, 'created_at', c.created_at, 'updated_at', c.updated_at,
       'reopened_count', c.reopened_count, 'can_act', v_can_act),
    'scholar', jsonb_build_object('scholar_id_number', sc.scholar_id_number, 'name', btrim(sc.first_name || ' ' || sc.last_name), 'school', sc.school, 'course', sc.course,
       'year_level', sc.year_level, 'status', sc.status,
       'earlier_chats', (select count(*) from public.helpdesk_conversations o where o.scholar_id_number = c.scholar_id_number and o.id <> c.id and o.state <> 'assistant')),
    'messages', coalesce((select jsonb_agg(public._chat_msg_json(x) order by x.seq) from (select * from public.helpdesk_messages where conversation_id = c.id order by seq desc limit 300) x), '[]'::jsonb),
    'notes', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'staff_name', n.staff_name, 'body', n.body, 'created_at', n.created_at) order by n.created_at) from public.helpdesk_notes n where n.conversation_id = c.id), '[]'::jsonb),
    'transfers', coalesce((select jsonb_agg(jsonb_build_object('from_name', t.from_name, 'to_name', t.to_name, 'note', t.note, 'created_at', t.created_at) order by t.created_at) from public.helpdesk_transfers t where t.conversation_id = c.id), '[]'::jsonb),
    'office', public._chat_office(now()));
end;
$$;
revoke all on function public.hd_open(uuid) from public, anon;
grant execute on function public.hd_open(uuid) to authenticated;

-- Take a chat that nobody has.
create or replace function public.hd_claim(p_conversation uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare c public.helpdesk_conversations;
begin
  perform public._hd_need();
  if not public._hd_can_open(p_conversation) then raise exception 'That chat was not found, or you may not open it.'; end if;
  select * into c from public.helpdesk_conversations where id = p_conversation for update;
  if c.state = 'resolved' then raise exception 'This chat is resolved. Re-open it first.'; end if;
  if c.assigned_to is not null and c.assigned_to <> auth.uid() then raise exception 'This chat is already assigned to %.', public._hd_name(c.assigned_to); end if;
  update public.helpdesk_conversations set assigned_to = auth.uid(), state = case when state = 'waiting_staff' then 'assigned' else state end, updated_at = now() where id = p_conversation;
end;
$$;
revoke all on function public.hd_claim(uuid) from public, anon;
grant execute on function public.hd_claim(uuid) to authenticated;

-- Answer the scholar. The first answer takes the chat (if nobody has it) and starts the reply clock.
create or replace function public.hd_reply(p_conversation uuid, p_text text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.helpdesk_conversations;
  v_text text := btrim(coalesce(p_text, ''));
  v_msg jsonb;
begin
  perform public._hd_need();
  if v_text = '' then raise exception 'Write your answer first.'; end if;
  if char_length(v_text) > 2000 then raise exception 'The answer is too long (2000 letters at most).'; end if;
  if not public._hd_can_open(p_conversation) then raise exception 'That chat was not found, or you may not open it.'; end if;
  select * into c from public.helpdesk_conversations where id = p_conversation for update;
  if c.state = 'resolved' then raise exception 'This chat is resolved. Re-open it to answer.'; end if;
  if c.assigned_to is not null and c.assigned_to <> auth.uid() then raise exception 'This chat is assigned to %. Ask them to transfer it to you.', public._hd_name(c.assigned_to); end if;
  insert into public.helpdesk_messages (conversation_id, sender, kind, body, payload, staff_id)
  values (c.id, 'staff', 'text', v_text, jsonb_build_object('staff_name', coalesce(nullif(btrim((select u.first_name from public.users u where u.id = auth.uid())), ''), 'CEDO staff')), auth.uid());
  update public.helpdesk_conversations
     set assigned_to = auth.uid(), state = 'waiting_scholar', first_staff_reply_at = coalesce(first_staff_reply_at, now()), updated_at = now()
   where id = c.id;
  perform public._hd_notify_scholar(c.scholar_id_number);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.hd_reply(uuid, text) from public, anon;
grant execute on function public.hd_reply(uuid, text) to authenticated;

-- An internal note: staff only, never shown to the scholar.
create or replace function public.hd_note(p_conversation uuid, p_text text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_text text := btrim(coalesce(p_text, ''));
begin
  perform public._hd_need();
  if v_text = '' then raise exception 'Write the note first.'; end if;
  if char_length(v_text) > 2000 then raise exception 'The note is too long (2000 letters at most).'; end if;
  if not public._hd_can_open(p_conversation) then raise exception 'That chat was not found, or you may not open it.'; end if;
  insert into public.helpdesk_notes (conversation_id, staff_id, staff_name, body) values (p_conversation, auth.uid(), public._hd_name(auth.uid()), v_text);
end;
$$;
revoke all on function public.hd_note(uuid, text) from public, anon;
grant execute on function public.hd_note(uuid, text) to authenticated;

-- The staff a chat can be handed to.
create or replace function public.hd_staff_list(p_conversation uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare v_urgent boolean;
begin
  perform public._hd_need();
  if not public._hd_can_open(p_conversation) then raise exception 'That chat was not found, or you may not open it.'; end if;
  select urgent into v_urgent from public.helpdesk_conversations where id = p_conversation;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', u.id, 'name', public._hd_name(u.id)) order by public._hd_name(u.id))
    from public.users u where u.id <> auth.uid() and public._hd_can_receive(u.id, v_urgent)), '[]'::jsonb);
end;
$$;
revoke all on function public.hd_staff_list(uuid) from public, anon;
grant execute on function public.hd_staff_list(uuid) to authenticated;

-- Hand a chat to another staff member, with a note. Only the person who has it (or anyone, when nobody has it, or IT) may do this.
create or replace function public.hd_transfer(p_conversation uuid, p_to uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.helpdesk_conversations;
  v_note text := btrim(coalesce(p_note, ''));
begin
  perform public._hd_need();
  if char_length(v_note) > 500 then raise exception 'The note is too long (500 letters at most).'; end if;
  if not public._hd_can_open(p_conversation) then raise exception 'That chat was not found, or you may not open it.'; end if;
  select * into c from public.helpdesk_conversations where id = p_conversation for update;
  if c.state = 'resolved' then raise exception 'This chat is resolved. Re-open it first.'; end if;
  if c.assigned_to is not null and c.assigned_to <> auth.uid() and not public.is_it_admin() then raise exception 'This chat is assigned to %. Only that person can hand it over.', public._hd_name(c.assigned_to); end if;
  if p_to is null or p_to = auth.uid() then raise exception 'Choose another staff member.'; end if;
  if p_to is not distinct from c.assigned_to then raise exception '% already has this chat.', public._hd_name(p_to); end if;
  if not public._hd_can_receive(p_to, c.urgent) then raise exception 'That person cannot take Helpdesk chats.'; end if;
  insert into public.helpdesk_transfers (conversation_id, from_staff, from_name, to_staff, to_name, note)
  values (c.id, auth.uid(), public._hd_name(auth.uid()), p_to, public._hd_name(p_to), v_note);
  update public.helpdesk_conversations set assigned_to = p_to, state = case when state = 'waiting_staff' then 'assigned' else state end, updated_at = now() where id = c.id;
  perform public._hd_notify_staff('A scholar chat was handed to you', 'A colleague handed a scholar chat to you. Open the Scholar Helpdesk to read it.', c.id, p_to, c.urgent);
end;
$$;
revoke all on function public.hd_transfer(uuid, uuid, text) from public, anon;
grant execute on function public.hd_transfer(uuid, uuid, text) to authenticated;

-- Close the chat. The scholar can still write for a few days (the FAQ Manager's "reopen days"), and that re-opens it.
create or replace function public.hd_resolve(p_conversation uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare c public.helpdesk_conversations;
begin
  perform public._hd_need();
  if not public._hd_can_open(p_conversation) then raise exception 'That chat was not found, or you may not open it.'; end if;
  select * into c from public.helpdesk_conversations where id = p_conversation for update;
  if c.state = 'resolved' then return; end if;
  if c.assigned_to is not null and c.assigned_to <> auth.uid() and not public.is_it_admin() then raise exception 'This chat is assigned to %. Only that person can resolve it.', public._hd_name(c.assigned_to); end if;
  update public.helpdesk_conversations
     set state = 'resolved', resolved_at = now(), resolved_by = auth.uid(), assigned_to = coalesce(assigned_to, auth.uid()), updated_at = now()
   where id = c.id;
  perform public._chat_say(c.id, 'system', 'text', 'This chat was marked as resolved.', jsonb_build_object('key', 'resolved', 'days', (select s.reopen_days from public.faq_settings s)));
end;
$$;
revoke all on function public.hd_resolve(uuid) from public, anon;
grant execute on function public.hd_resolve(uuid) to authenticated;

create or replace function public.hd_reopen(p_conversation uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare c public.helpdesk_conversations;
begin
  perform public._hd_need();
  if not public._hd_can_open(p_conversation) then raise exception 'That chat was not found, or you may not open it.'; end if;
  select * into c from public.helpdesk_conversations where id = p_conversation for update;
  if c.state <> 'resolved' then return; end if;
  update public.helpdesk_conversations
     set state = case when assigned_to is null then 'waiting_staff' else 'assigned' end, resolved_at = null, resolved_by = null, reopened_count = reopened_count + 1, updated_at = now()
   where id = c.id;
end;
$$;
revoke all on function public.hd_reopen(uuid) from public, anon;
grant execute on function public.hd_reopen(uuid) to authenticated;

-- Quick replies: your own, and the shared ones.
create or replace function public.hd_quick_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public._hd_need_full();
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', q.id, 'title', q.title, 'body', q.body, 'shared', q.shared, 'mine', q.owner_id = auth.uid(), 'owner_name', public._hd_name(q.owner_id)) order by q.shared desc, lower(q.title))
    from public.helpdesk_quick_replies q where q.shared or q.owner_id = auth.uid()), '[]'::jsonb);
end;
$$;
revoke all on function public.hd_quick_list() from public, anon;
grant execute on function public.hd_quick_list() to authenticated;

create or replace function public.hd_quick_save(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := nullif(p->>'id', '')::uuid;
  v_title text := btrim(coalesce(p->>'title', ''));
  v_body text := btrim(coalesce(p->>'body', ''));
  q public.helpdesk_quick_replies;
begin
  perform public._hd_need_full();
  if v_title = '' then raise exception 'Write a short title for the quick reply.'; end if;
  if char_length(v_title) > 80 then raise exception 'The title is too long (80 letters at most).'; end if;
  if v_body = '' then raise exception 'Write the quick reply.'; end if;
  if char_length(v_body) > 2000 then raise exception 'The quick reply is too long (2000 letters at most).'; end if;
  if v_id is null then
    insert into public.helpdesk_quick_replies (owner_id, shared, title, body) values (auth.uid(), coalesce((p->>'shared')::boolean, false), v_title, v_body) returning id into v_id;
  else
    select * into q from public.helpdesk_quick_replies where id = v_id;
    if not found then raise exception 'That quick reply no longer exists.'; end if;
    if q.owner_id <> auth.uid() and not q.shared and not public.is_it_admin() then raise exception 'You can change only your own quick replies and the shared ones.'; end if;
    update public.helpdesk_quick_replies set title = v_title, body = v_body, shared = coalesce((p->>'shared')::boolean, shared), updated_at = now() where id = v_id;
  end if;
  return v_id;
end;
$$;
revoke all on function public.hd_quick_save(jsonb) from public, anon;
grant execute on function public.hd_quick_save(jsonb) to authenticated;

create or replace function public.hd_quick_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare q public.helpdesk_quick_replies;
begin
  perform public._hd_need_full();
  select * into q from public.helpdesk_quick_replies where id = p_id;
  if not found then return; end if;
  if q.owner_id <> auth.uid() and not q.shared and not public.is_it_admin() then raise exception 'You can delete only your own quick replies and the shared ones.'; end if;
  delete from public.helpdesk_quick_replies where id = p_id;
end;
$$;
revoke all on function public.hd_quick_delete(uuid) from public, anon;
grant execute on function public.hd_quick_delete(uuid) to authenticated;

-- ── 6. Keeping chats only as long as promised ───────────────
-- Resolved chats: the messages, notes and transfers are erased when the retention months (FAQ Manager > Settings) have passed since they were resolved; the row stays (state, category,
-- times) so the reports keep their counts. Chats that never reached staff are erased completely after the same time. Only IT (or the scheduler) can run it.
create or replace function public.helpdesk_purge_old()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_months integer;
  v_cut timestamptz;
  v_erased integer := 0;
  v_dropped integer := 0;
begin
  if auth.uid() is not null and not public.is_it_admin() then raise exception 'Not authorized: only the IT administrator can run this.'; end if;
  select s.retention_months into v_months from public.faq_settings s;
  v_cut := now() - make_interval(months => v_months);
  with gone as (
    select c.id from public.helpdesk_conversations c where c.state = 'resolved' and c.erased_at is null and c.resolved_at < v_cut
  ), m as (delete from public.helpdesk_messages x using gone where x.conversation_id = gone.id returning x.id),
     n as (delete from public.helpdesk_notes x using gone where x.conversation_id = gone.id returning x.id),
     t as (delete from public.helpdesk_transfers x using gone where x.conversation_id = gone.id returning x.id),
     u as (update public.helpdesk_conversations c set erased_at = now(), description = '' from gone where c.id = gone.id returning c.id)
  select count(*) into v_erased from u;
  with d as (delete from public.helpdesk_conversations c where c.state = 'assistant' and c.updated_at < v_cut returning c.id)
  select count(*) into v_dropped from d;
  return jsonb_build_object('erased', v_erased, 'dropped', v_dropped, 'before', v_cut);
end;
$$;
revoke all on function public.helpdesk_purge_old() from public, anon;
grant execute on function public.helpdesk_purge_old() to authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(j.jobid) from cron.job j where j.jobname = 'helpdesk-purge-old';
    perform cron.schedule('helpdesk-purge-old', '30 19 * * *', 'select public.helpdesk_purge_old()');      -- 19:30 UTC = 03:30 in the Philippines
  end if;
end $$;

notify pgrst, 'reload schema';
commit;
