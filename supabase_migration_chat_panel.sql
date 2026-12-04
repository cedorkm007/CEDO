-- ─────────────────────────────────────────────────────────────
-- supabase_migration_chat_panel.sql
-- Scholar chat, PHASE 2: the chat panel a scholar uses in the Scholar Portal.
-- Needs supabase_migration_faq_manager.sql (Phase 1) to be run first.
--
-- Adds (all new, nothing existing is changed or deleted):
--   helpdesk_scholar_prefs   a scholar's chosen language and whether they accepted the privacy notice
--   helpdesk_conversations   one chat of one scholar (Phase 3 adds the staff side to it)
--   helpdesk_messages        every message: the scholar's, the assistant's (menu, FAQ answers) and system notes
--   faq_feedback             the Yes / No answers to "Did this answer your question?" (no scholar identity)
--   chat_* functions         what the portal calls. Each one finds the scholar from the sign-in, so a scholar can only ever read their own chats.
-- In this phase nothing is forwarded to staff: the hand-over only shows what will happen (staff reply comes in Phase 3).
-- Safe to run twice. To remove it: undo_chat_panel.sql (that erases every chat message written so far).
-- ─────────────────────────────────────────────────────────────
begin;

-- ── 1. Tables ───────────────────────────────────────────────
create table if not exists public.helpdesk_scholar_prefs (
  scholar_id_number   text primary key,
  language            text not null default 'en' check (language in ('en', 'fil', 'ceb')),
  privacy_accepted_at timestamptz,
  updated_at          timestamptz not null default now()
);

create table if not exists public.helpdesk_conversations (
  id                   uuid primary key default gen_random_uuid(),
  scholar_id_number    text not null,
  state                text not null default 'assistant' check (state in ('assistant', 'waiting_staff', 'assigned', 'waiting_scholar', 'resolved')),
  category             text not null default '' check (char_length(category) <= 120),
  description          text not null default '' check (char_length(description) <= 1000),
  urgent               boolean not null default false,
  assigned_to          uuid,
  no_streak            integer not null default 0,          -- "No, that did not help" answers in a row (two in a row offers staff)
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  forwarded_at         timestamptz,
  first_staff_reply_at timestamptz,
  resolved_at          timestamptz,
  scholar_last_read_at timestamptz
);
create index if not exists helpdesk_conversations_scholar_idx on public.helpdesk_conversations (scholar_id_number, updated_at desc);

create table if not exists public.helpdesk_messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.helpdesk_conversations(id) on delete cascade,
  sender          text not null check (sender in ('scholar', 'assistant', 'staff', 'system')),
  kind            text not null default 'text' check (kind in ('text', 'menu', 'faq', 'status', 'handover', 'urgent', 'note')),
  body            text not null default '' check (char_length(body) <= 4000),
  payload         jsonb not null default '{}'::jsonb,
  staff_id        uuid,
  created_at      timestamptz not null default now()
);
create index if not exists helpdesk_messages_conv_idx on public.helpdesk_messages (conversation_id, created_at);

create table if not exists public.faq_feedback (
  id         uuid primary key default gen_random_uuid(),
  item_id    uuid not null references public.faq_items(id) on delete cascade,
  helpful    boolean not null,
  day        date not null default ((now() at time zone 'Asia/Manila')::date),
  created_at timestamptz not null default now()
);
create index if not exists faq_feedback_item_idx on public.faq_feedback (item_id, day);

alter table public.helpdesk_scholar_prefs enable row level security;
alter table public.helpdesk_conversations enable row level security;
alter table public.helpdesk_messages enable row level security;
alter table public.faq_feedback enable row level security;
-- No policy on purpose: only the functions below read or write these tables.
revoke all on public.helpdesk_scholar_prefs, public.helpdesk_conversations, public.helpdesk_messages, public.faq_feedback from anon, authenticated;

-- ── 2. Helpers (not callable from the website) ──────────────
-- Who is asking: the signed-in scholar, or an error.
create or replace function public._chat_scholar()
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare v text;
begin
  select s.scholar_id_number into v from public.scholars s where s.id = auth.uid();
  if v is null then raise exception 'Please sign in as a scholar to use the chat.'; end if;
  return v;
end;
$$;
revoke all on function public._chat_scholar() from public, anon, authenticated;

create or replace function public._chat_lang(p text)
returns text
language sql
immutable
as $$ select case when p in ('fil', 'ceb') then p else 'en' end; $$;
revoke all on function public._chat_lang(text) from public, anon, authenticated;

-- the text in the chosen language, or the English one when that translation is not written
create or replace function public._chat_pick(p_lang text, p_en text, p_fil text, p_ceb text)
returns text
language sql
immutable
as $$
  select case when p_lang = 'fil' and btrim(coalesce(p_fil, '')) <> '' then p_fil
              when p_lang = 'ceb' and btrim(coalesce(p_ceb, '')) <> '' then p_ceb
              else p_en end;
$$;
revoke all on function public._chat_pick(text, text, text, text) from public, anon, authenticated;

create or replace function public._chat_msg_json(m public.helpdesk_messages)
returns jsonb
language sql
immutable
as $$
  select jsonb_build_object('id', m.id, 'sender', m.sender, 'kind', m.kind, 'body', m.body, 'payload', m.payload, 'created_at', m.created_at);
$$;
revoke all on function public._chat_msg_json(public.helpdesk_messages) from public, anon, authenticated;

-- Writes one message and returns it as JSON.
create or replace function public._chat_say(p_conv uuid, p_sender text, p_kind text, p_body text, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare m public.helpdesk_messages;
begin
  insert into public.helpdesk_messages (conversation_id, sender, kind, body, payload)
  values (p_conv, p_sender, p_kind, left(coalesce(p_body, ''), 4000), coalesce(p_payload, '{}'::jsonb)) returning * into m;
  update public.helpdesk_conversations set updated_at = now() where id = p_conv;
  return public._chat_msg_json(m);
end;
$$;
revoke all on function public._chat_say(uuid, text, text, text, jsonb) from public, anon, authenticated;

-- The conversation to write into: the one asked for (it must be the scholar's own) or a new one.
create or replace function public._chat_conv(p_scholar text, p_conv uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare v uuid;
begin
  if p_conv is null then
    insert into public.helpdesk_conversations (scholar_id_number) values (p_scholar) returning id into v;
    return v;
  end if;
  select c.id into v from public.helpdesk_conversations c where c.id = p_conv and c.scholar_id_number = p_scholar;
  if v is null then raise exception 'That chat was not found.'; end if;
  return v;
end;
$$;
revoke all on function public._chat_conv(text, uuid) from public, anon, authenticated;

-- Too many messages in a minute or a day (the limits are in the FAQ Manager's Settings).
create or replace function public._chat_limit(p_scholar text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare s public.faq_settings; n_min integer; n_day integer;
begin
  select * into s from public.faq_settings;
  select count(*) filter (where m.created_at > now() - interval '1 minute'), count(*)
    into n_min, n_day
    from public.helpdesk_messages m join public.helpdesk_conversations c on c.id = m.conversation_id
   where c.scholar_id_number = p_scholar and m.sender = 'scholar' and m.created_at > now() - interval '1 day';
  if n_min >= s.per_minute then raise exception 'You are sending messages very fast. Please wait a minute and try again.'; end if;
  if n_day >= s.per_day then raise exception 'You have reached the number of messages for today. Please try again tomorrow, or visit the CEDO office.'; end if;
end;
$$;
revoke all on function public._chat_limit(text) from public, anon, authenticated;

-- What a typed question that found nothing is saved as: lower case, long digit strings and e-mail addresses removed, no scholar identity.
create or replace function public._chat_clean_query(p text)
returns text
language sql
immutable
as $$
  select left(btrim(regexp_replace(regexp_replace(regexp_replace(lower(coalesce(p, '')), '[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}', ' ', 'g'), '\d{3,}', ' ', 'g'), '\s+', ' ', 'g')), 200);
$$;
revoke all on function public._chat_clean_query(text) from public, anon, authenticated;

-- Are staff in the office now (Philippine time), and when are they next? Uses the office hours and holidays of the FAQ Manager's Settings.
create or replace function public._chat_office(p_now timestamptz default now())
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  s public.faq_settings;
  v_local timestamp := p_now at time zone 'Asia/Manila';
  v_day date;
  v_open boolean := false;
  v_next text := '';
  i integer;
  v_hol text[];
begin
  select * into s from public.faq_settings;
  select coalesce(array_agg(h->>'date'), '{}') into v_hol from jsonb_array_elements(s.holidays) h;
  v_day := v_local::date;
  if extract(isodow from v_day)::integer = any(s.office_days) and not (to_char(v_day, 'YYYY-MM-DD') = any(v_hol))
     and v_local::time >= s.open_time::time and v_local::time < s.close_time::time then
    v_open := true;
  end if;
  if not v_open then
    for i in 0..21 loop
      v_day := v_local::date + i;
      if extract(isodow from v_day)::integer = any(s.office_days) and not (to_char(v_day, 'YYYY-MM-DD') = any(v_hol))
         and (i > 0 or v_local::time < s.open_time::time) then
        v_next := to_char(v_day, 'FMDy, FMDD FMMon') || ' at ' || s.open_time;
        exit;
      end if;
    end loop;
  end if;
  return jsonb_build_object('open', v_open, 'next_open', v_next, 'open_time', s.open_time, 'close_time', s.close_time, 'reply_time', s.reply_time_text);
end;
$$;
revoke all on function public._chat_office(timestamptz) from public, anon, authenticated;

-- A FAQ as it is shown to the scholar, in their language. query = what the scholar typed (kept so "No" can look for other answers).
create or replace function public._chat_faq_payload(p_id uuid, p_lang text, p_query text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'item_id', i.id,
    'question', public._chat_pick(p_lang, i.question, i.question_fil, i.question_ceb),
    'action_page', i.action_page, 'action_label', i.action_label,
    'link_url', i.link_url, 'link_label', i.link_label,
    'form_id', i.form_material_id, 'form_title', (select m.title from public.form_materials m where m.id = i.form_material_id),
    'query', coalesce(p_query, ''))
  from public.faq_items i where i.id = p_id;
$$;
revoke all on function public._chat_faq_payload(uuid, text, text) from public, anon, authenticated;

-- A published FAQ a scholar may be shown (its topic and the topic above it are not hidden).
create or replace function public._chat_visible_faq(p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.faq_items i left join public.faq_topics t on t.id = i.topic_id
    where i.id = p_id and i.status = 'published'
      and (t.id is null or not exists (select 1 from public.faq_topics x where x.id in (t.id, t.parent_id) and x.hidden)));
$$;
revoke all on function public._chat_visible_faq(uuid) from public, anon, authenticated;

-- Up to p_limit FAQs found for a typed text (not p_skip), as small cards: id and the question in the scholar's language.
create or replace function public._chat_related(p_query text, p_lang text, p_skip uuid, p_limit integer)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'question', public._chat_pick(p_lang, i.question, i.question_fil, i.question_ceb)) order by m.score desc), '[]'::jsonb)
  from (select * from public._faq_search_core(p_query, false, 4)) m join public.faq_items i on i.id = m.id
  where i.id is distinct from p_skip
  limit p_limit;
$$;
revoke all on function public._chat_related(text, text, uuid, integer) from public, anon, authenticated;

-- ── 3. What the portal calls ────────────────────────────────
-- Opens the chat: settings, the menu, the scholar's preferences and their latest conversation (or a chosen one).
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
    'conversation', case when v_conv.id is null then null else jsonb_build_object('id', v_conv.id, 'state', v_conv.state, 'urgent', v_conv.urgent, 'created_at', v_conv.created_at, 'updated_at', v_conv.updated_at) end,
    'messages', coalesce((
      select jsonb_agg(public._chat_msg_json(x) order by x.created_at, x.id)
      from (select * from public.helpdesk_messages where conversation_id = v_conv.id order by created_at desc, id desc limit 150) x
    ), '[]'::jsonb));
end;
$$;
revoke all on function public.chat_start(uuid) from public, anon;
grant execute on function public.chat_start(uuid) to authenticated;

-- The scholar's earlier chats (newest first), each with the first thing they wrote.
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
    select jsonb_agg(jsonb_build_object('id', c.id, 'updated_at', c.updated_at, 'urgent', c.urgent,
      'preview', coalesce((select left(m.body, 80) from public.helpdesk_messages m where m.conversation_id = c.id and m.sender = 'scholar' order by m.created_at limit 1), ''),
      'messages', (select count(*) from public.helpdesk_messages m where m.conversation_id = c.id)) order by c.updated_at desc)
    from (select * from public.helpdesk_conversations where scholar_id_number = v_me order by updated_at desc limit 20) c
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.chat_list() from public, anon;
grant execute on function public.chat_list() to authenticated;

-- Remembers the language and that the privacy notice was accepted.
create or replace function public.chat_set_prefs(p_language text, p_accept boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_me text := public._chat_scholar();
begin
  insert into public.helpdesk_scholar_prefs (scholar_id_number, language, privacy_accepted_at)
  values (v_me, public._chat_lang(p_language), case when coalesce(p_accept, false) then now() end)
  on conflict (scholar_id_number) do update set
    language = public._chat_lang(p_language),
    privacy_accepted_at = case when coalesce(p_accept, false) then coalesce(public.helpdesk_scholar_prefs.privacy_accepted_at, now()) else public.helpdesk_scholar_prefs.privacy_accepted_at end,
    updated_at = now();
end;
$$;
revoke all on function public.chat_set_prefs(text, boolean) from public, anon;
grant execute on function public.chat_set_prefs(text, boolean) to authenticated;

-- A new, empty chat.
create or replace function public.chat_new()
returns uuid
language plpgsql
security definer
set search_path = public
as $$
begin
  return public._chat_conv(public._chat_scholar(), null);
end;
$$;
revoke all on function public.chat_new() from public, anon;
grant execute on function public.chat_new() to authenticated;

-- The scholar taps a topic: the sub-topics and published FAQs inside it (a topic that "always goes to staff" offers staff instead).
create or replace function public.chat_pick_topic(p_conversation uuid, p_topic uuid, p_language text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me text := public._chat_scholar();
  v_lang text := public._chat_lang(p_language);
  v_conv uuid;
  t public.faq_topics;
  v_out jsonb := '[]'::jsonb;
  v_subs jsonb;
  v_faqs jsonb;
begin
  perform public._chat_limit(v_me);
  select * into t from public.faq_topics x
   where x.id = p_topic and not x.hidden and not exists (select 1 from public.faq_topics p where p.id = x.parent_id and p.hidden);
  if not found then raise exception 'That topic is not available.'; end if;
  v_conv := public._chat_conv(v_me, p_conversation);
  v_out := v_out || public._chat_say(v_conv, 'scholar', 'menu', public._chat_pick(v_lang, t.name, t.name_fil, t.name_ceb), jsonb_build_object('topic_id', t.id));
  if t.needs_staff then
    v_out := v_out || public._chat_say(v_conv, 'assistant', 'handover', 'This topic is handled by our staff.', jsonb_build_object('reason', 'topic', 'topic_id', t.id, 'topic', t.name));
  else
    select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'name_fil', c.name_fil, 'name_ceb', c.name_ceb, 'icon', c.icon) order by c.sort_order, c.name), '[]'::jsonb) into v_subs
      from public.faq_topics c where c.parent_id = t.id and not c.hidden
       and (c.needs_staff or exists (select 1 from public.faq_items i where i.topic_id = c.id and i.status = 'published'));
    select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'question', public._chat_pick(v_lang, i.question, i.question_fil, i.question_ceb)) order by i.question), '[]'::jsonb) into v_faqs
      from public.faq_items i where i.topic_id = t.id and i.status = 'published';
    v_out := v_out || public._chat_say(v_conv, 'assistant', 'menu', t.name, jsonb_build_object('topic_id', t.id, 'subtopics', v_subs, 'faqs', v_faqs));
  end if;
  return jsonb_build_object('conversation_id', v_conv, 'messages', v_out);
end;
$$;
revoke all on function public.chat_pick_topic(uuid, uuid, text) from public, anon;
grant execute on function public.chat_pick_topic(uuid, uuid, text) to authenticated;

-- The scholar taps a FAQ question: its answer.
create or replace function public.chat_pick_faq(p_conversation uuid, p_item uuid, p_language text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me text := public._chat_scholar();
  v_lang text := public._chat_lang(p_language);
  v_conv uuid;
  i public.faq_items;
  v_out jsonb := '[]'::jsonb;
begin
  perform public._chat_limit(v_me);
  if not public._chat_visible_faq(p_item) then raise exception 'That answer is not available any more.'; end if;
  select * into i from public.faq_items where id = p_item;
  v_conv := public._chat_conv(v_me, p_conversation);
  v_out := v_out || public._chat_say(v_conv, 'scholar', 'menu', public._chat_pick(v_lang, i.question, i.question_fil, i.question_ceb), jsonb_build_object('item_id', i.id));
  v_out := v_out || public._chat_say(v_conv, 'assistant', 'faq', public._chat_pick(v_lang, i.answer, i.answer_fil, i.answer_ceb), public._chat_faq_payload(i.id, v_lang, ''));
  return jsonb_build_object('conversation_id', v_conv, 'messages', v_out);
end;
$$;
revoke all on function public.chat_pick_faq(uuid, uuid, text) from public, anon;
grant execute on function public.chat_pick_faq(uuid, uuid, text) to authenticated;

-- The scholar types something: urgent words first, then "talk to staff", then the search over the FAQs.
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
  v_flags jsonb;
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
  v_out := v_out || public._chat_say(v_conv, 'scholar', 'text', v_text, '{}'::jsonb);
  v_flags := public._faq_check_message(v_text);
  if (v_flags->>'urgent')::boolean then
    update public.helpdesk_conversations set urgent = true where id = v_conv;
    v_out := v_out || public._chat_say(v_conv, 'assistant', 'urgent', s.urgent_message, jsonb_build_object('phrase', v_flags->>'urgent_phrase'));
    return jsonb_build_object('conversation_id', v_conv, 'messages', v_out);
  end if;
  if (v_flags->>'wants_staff')::boolean then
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

-- Yes / No under an answer. "No" looks for other answers; a second "No" in a row offers staff.
create or replace function public.chat_feedback(p_conversation uuid, p_message uuid, p_helpful boolean, p_language text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me text := public._chat_scholar();
  v_lang text := public._chat_lang(p_language);
  v_conv uuid := public._chat_conv(v_me, p_conversation);
  m public.helpdesk_messages;
  v_streak integer;
  v_rel jsonb;
  v_out jsonb := '[]'::jsonb;
  v_query text;
begin
  perform public._chat_limit(v_me);
  select * into m from public.helpdesk_messages where id = p_message and conversation_id = v_conv and kind = 'faq' and sender = 'assistant';
  if not found then raise exception 'That answer was not found.'; end if;
  if m.payload ? 'feedback' then raise exception 'You already answered this one.'; end if;
  update public.helpdesk_messages set payload = payload || jsonb_build_object('feedback', case when p_helpful then 'yes' else 'no' end) where id = m.id;
  insert into public.faq_feedback (item_id, helpful) select (m.payload->>'item_id')::uuid, p_helpful where exists (select 1 from public.faq_items where id = (m.payload->>'item_id')::uuid);
  v_out := v_out || public._chat_say(v_conv, 'scholar', 'menu', case when p_helpful then 'Yes' else 'No' end, jsonb_build_object('feedback', case when p_helpful then 'yes' else 'no' end));
  if p_helpful then
    update public.helpdesk_conversations set no_streak = 0 where id = v_conv;
    v_out := v_out || public._chat_say(v_conv, 'assistant', 'text', 'Glad that helped! Ask me anything else, or pick a topic.', jsonb_build_object('key', 'glad'));
  else
    update public.helpdesk_conversations set no_streak = no_streak + 1 where id = v_conv returning no_streak into v_streak;
    if v_streak >= 2 then
      v_out := v_out || public._chat_say(v_conv, 'assistant', 'handover', 'Sorry these did not help.', jsonb_build_object('reason', 'not_helpful'));
    else
      v_query := coalesce(m.payload->>'query', '');
      v_rel := case when v_query <> '' then public._chat_related(v_query, v_lang, (m.payload->>'item_id')::uuid, 3) else '[]'::jsonb end;
      if jsonb_array_length(v_rel) = 0 then
        v_out := v_out || public._chat_say(v_conv, 'assistant', 'handover', 'Sorry, I have nothing else on this.', jsonb_build_object('reason', 'no_other'));
      else
        v_out := v_out || public._chat_say(v_conv, 'assistant', 'menu', 'Maybe one of these helps?', jsonb_build_object('key', 'maybe', 'faqs', v_rel));
      end if;
    end if;
  end if;
  return jsonb_build_object('conversation_id', v_conv, 'messages', v_out);
end;
$$;
revoke all on function public.chat_feedback(uuid, uuid, boolean, text) from public, anon;
grant execute on function public.chat_feedback(uuid, uuid, boolean, text) to authenticated;

-- "My status" buttons: a short note that the scholar looked at it. The status itself is read live by the portal from the scholar's own data, so it is always up to date and nothing can be faked in the chat.
create or replace function public.chat_status_view(p_conversation uuid, p_kind text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me text := public._chat_scholar();
  v_conv uuid;
  v_out jsonb := '[]'::jsonb;
begin
  if p_kind not in ('renewal', 'sdp', 'grades', 'consultation') then raise exception 'That status is not one of the choices.'; end if;
  perform public._chat_limit(v_me);
  v_conv := public._chat_conv(v_me, p_conversation);
  v_out := v_out || public._chat_say(v_conv, 'scholar', 'menu', 'My ' || p_kind || ' status', jsonb_build_object('status', p_kind));
  v_out := v_out || public._chat_say(v_conv, 'assistant', 'status', '', jsonb_build_object('status', p_kind));
  return jsonb_build_object('conversation_id', v_conv, 'messages', v_out);
end;
$$;
revoke all on function public.chat_status_view(uuid, text) from public, anon;
grant execute on function public.chat_status_view(uuid, text) to authenticated;

-- "Talk to a staff member": the scholar picks a category and writes a short description. In this phase nothing is sent to staff;
-- the chat saves what was written and tells the scholar what will happen once staff replies are switched on (Phase 3).
create or replace function public.chat_handover(p_conversation uuid, p_category text, p_description text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me text := public._chat_scholar();
  v_conv uuid;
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
  update public.helpdesk_conversations set category = v_cat, description = v_desc where id = v_conv;
  v_out := v_out || public._chat_say(v_conv, 'scholar', 'handover', v_desc, jsonb_build_object('category', v_cat));
  v_out := v_out || public._chat_say(v_conv, 'system', 'handover', 'Staff replies are not switched on yet. In the live chat, your message would now go to a CEDO staff member.',
    jsonb_build_object('key', 'handover_preview', 'office', public._chat_office(now())));
  return jsonb_build_object('conversation_id', v_conv, 'messages', v_out);
end;
$$;
revoke all on function public.chat_handover(uuid, text, text) from public, anon;
grant execute on function public.chat_handover(uuid, text, text) to authenticated;

-- Until staff can really receive a chat (Phase 3), the urgent message must not promise that the message is being sent to staff.
-- Only the standard wording from the FAQ Manager is replaced; a text that staff have already changed is left alone. Phase 3 puts the sentence back.
update public.faq_settings
   set urgent_message = 'I''m really sorry you are going through this. You are not alone. Please call the NCMH Crisis Hotline at 1553 (free) or 911 right now.'
 where urgent_message = 'I''m really sorry you are going through this. You are not alone. Please call the NCMH Crisis Hotline at 1553 (free) or 911 right now. I am also sending your message to CEDO staff.';

notify pgrst, 'reload schema';
commit;
