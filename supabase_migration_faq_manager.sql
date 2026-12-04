-- ─────────────────────────────────────────────────────────────
-- supabase_migration_faq_manager.sql
--
-- Scholar chat, PHASE 1: the FAQ Manager (staff tool, tag "faq_admin"). Run it in the MAIN CEDO project (SQL Editor). Additive and safe to run twice.
-- Undo: undo_faq_manager.sql   (it erases the FAQs, topics, keyword lists and settings made with this tool; nothing else)
--
--   What it adds (all new; no existing table, function or row is changed or deleted):
--     faq_topics          the guided menu: topics and sub-topics (names in 3 languages, icon, order, hidden, "always needs staff")
--     faq_items           the FAQs: question, answer, Filipino and Bisaya versions, keywords, button/link/form, status, last reviewed
--     faq_item_versions   every older version of a FAQ, so one can be restored
--     faq_stopwords       ignored words ("the", "ang", "unsa" ...)
--     faq_trigger_words   urgent words and "talk to staff" phrases
--     faq_settings        one row: office hours, holidays, message limits, minimum search score, texts
--     faq_search_log      what scholars typed that found no answer (cleaned, no names) — filled by the chat in Phase 2
--     faq_change_log      who changed what in the tool (topics, settings, word lists, imports)
--   Plus the functions the FAQ Manager uses. Every one of them refuses staff who do not have the "faq_admin" tag.
--   The tables themselves are locked: nobody reads or writes them directly, only through these functions.
--   The first topics, ignored words, urgent words and "talk to staff" phrases are filled in ONLY when the tables are still empty.
-- ─────────────────────────────────────────────────────────────
begin;

create extension if not exists pg_trgm;

-- ── 1. Who is an FAQ Manager ────────────────────────────────
create or replace function public.is_faq_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.staff_account_tags t where t.staff_id = auth.uid() and t.tag_key = 'faq_admin');
$$;
revoke all on function public.is_faq_admin() from public, anon;
grant execute on function public.is_faq_admin() to authenticated;

create or replace function public._faq_need_admin()
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_faq_admin() then raise exception 'Not authorized: only staff with the FAQ Manager tag can do this.'; end if;
end;
$$;
revoke all on function public._faq_need_admin() from public, anon, authenticated;

-- ── 2. Tables ───────────────────────────────────────────────
create table if not exists public.faq_topics (
  id          uuid primary key default gen_random_uuid(),
  parent_id   uuid references public.faq_topics(id) on delete restrict,
  name        text not null check (btrim(name) <> '' and char_length(name) <= 80),
  name_fil    text not null default '' check (char_length(name_fil) <= 80),
  name_ceb    text not null default '' check (char_length(name_ceb) <= 80),
  icon        text not null default '' check (icon ~ '^[A-Za-z0-9]{0,40}$'),
  sort_order  integer not null default 0,
  hidden      boolean not null default false,
  needs_staff boolean not null default false,      -- a topic that always goes to the office (complaints, appeals ...): the chat forwards it instead of answering
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid
);
create index if not exists faq_topics_parent_idx on public.faq_topics (parent_id, sort_order);

create table if not exists public.faq_items (
  id               uuid primary key default gen_random_uuid(),
  topic_id         uuid references public.faq_topics(id) on delete set null,
  question         text not null check (btrim(question) <> '' and char_length(question) <= 300),
  answer           text not null default '' check (char_length(answer) <= 4000),
  question_fil     text not null default '' check (char_length(question_fil) <= 300),
  answer_fil       text not null default '' check (char_length(answer_fil) <= 4000),
  question_ceb     text not null default '' check (char_length(question_ceb) <= 300),
  answer_ceb       text not null default '' check (char_length(answer_ceb) <= 4000),
  keywords         text[] not null default '{}',
  action_page      text not null default '' check (action_page in ('', 'home', 'profile', 'grades', 'sdp', 'forms', 'quests', 'calendar', 'renewal', 'consultation')),
  action_label     text not null default '' check (char_length(action_label) <= 60),
  link_url         text not null default '' check (link_url = '' or (link_url ~* '^https://' and char_length(link_url) <= 500)),
  link_label       text not null default '' check (char_length(link_label) <= 80),
  form_material_id uuid references public.form_materials(id) on delete set null,
  status           text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  last_reviewed_at timestamptz,
  last_reviewed_by uuid,
  created_at       timestamptz not null default now(),
  created_by       uuid,
  updated_at       timestamptz not null default now(),
  updated_by       uuid
);
create index if not exists faq_items_topic_idx on public.faq_items (topic_id);
create index if not exists faq_items_status_idx on public.faq_items (status, updated_at desc);

create table if not exists public.faq_item_versions (
  id         uuid primary key default gen_random_uuid(),
  item_id    uuid not null references public.faq_items(id) on delete cascade,
  version    integer not null,
  action     text not null,
  snapshot   jsonb not null,
  changed_by uuid,
  changed_at timestamptz not null default now(),
  unique (item_id, version)
);

create table if not exists public.faq_stopwords (
  word text primary key check (word = lower(word) and btrim(word) <> '' and char_length(word) <= 30)
);

create table if not exists public.faq_trigger_words (
  id       uuid primary key default gen_random_uuid(),
  kind     text not null check (kind in ('urgent', 'staff_phrase')),
  phrase   text not null check (btrim(phrase) <> '' and char_length(phrase) <= 80),
  language text not null default 'any' check (language in ('any', 'en', 'fil', 'ceb')),
  unique (kind, phrase)
);

create table if not exists public.faq_settings (
  id              boolean primary key default true check (id),
  office_days     integer[] not null default '{1,2,3,4,5}',           -- 1 = Monday ... 7 = Sunday
  open_time       text not null default '08:00' check (open_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  close_time      text not null default '17:00' check (close_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  holidays        jsonb not null default '[]',                          -- [{ "date": "2026-12-25", "label": "Christmas Day" }]
  reply_time_text text not null default 'within 1 working day' check (char_length(reply_time_text) <= 120),
  reopen_days     integer not null default 7 check (reopen_days between 1 and 60),
  retention_months integer not null default 12 check (retention_months between 1 and 120),
  review_months   integer not null default 6 check (review_months between 1 and 36),
  per_minute      integer not null default 15 check (per_minute between 1 and 60),
  per_day         integer not null default 300 check (per_day between 20 and 2000),
  min_score       numeric not null default 0.45 check (min_score between 0.2 and 0.95),
  greeting        text not null default 'Hi! I''m CEDO''s FAQ assistant. Choose a topic or type your question. You can talk to a staff member anytime.' check (char_length(greeting) <= 500),
  urgent_message  text not null default 'I''m really sorry you are going through this. You are not alone. Please call the NCMH Crisis Hotline at 1553 (free) or 911 right now. I am also sending your message to CEDO staff.' check (char_length(urgent_message) <= 1000),
  privacy_notice  text not null default E'Before you chat:\n- We keep your messages so you can come back to them, and so staff can answer you.\n- Only you and CEDO Helpdesk staff can read a chat that was sent to staff.\n- Chats are kept for {months} months after they are resolved, then erased.\n- Please do NOT type passwords, PINs or ID numbers in the chat.' check (char_length(privacy_notice) <= 3000),
  updated_at      timestamptz not null default now(),
  updated_by      uuid
);
insert into public.faq_settings (id) values (true) on conflict (id) do nothing;

create table if not exists public.faq_search_log (
  id    uuid primary key default gen_random_uuid(),
  day   date not null default ((now() at time zone 'Asia/Manila')::date),
  query text not null check (char_length(query) <= 200),
  times integer not null default 1,
  unique (day, query)
);

create table if not exists public.faq_change_log (
  id      uuid primary key default gen_random_uuid(),
  at      timestamptz not null default now(),
  by_id   uuid,
  kind    text not null,
  target  text not null default '',
  summary text not null default ''
);
create index if not exists faq_change_log_at_idx on public.faq_change_log (at desc);

alter table public.faq_topics enable row level security;
alter table public.faq_items enable row level security;
alter table public.faq_item_versions enable row level security;
alter table public.faq_stopwords enable row level security;
alter table public.faq_trigger_words enable row level security;
alter table public.faq_settings enable row level security;
alter table public.faq_search_log enable row level security;
alter table public.faq_change_log enable row level security;
-- No policy on purpose: only the functions below (which check the tag) read or write these tables.
revoke all on public.faq_topics, public.faq_items, public.faq_item_versions, public.faq_stopwords, public.faq_trigger_words, public.faq_settings, public.faq_search_log, public.faq_change_log from anon, authenticated;

-- ── 3. Starting content (only when the tables are still empty) ───────
do $$
begin
  if not exists (select 1 from public.faq_topics) then
    insert into public.faq_topics (name, name_fil, name_ceb, icon, sort_order, needs_staff) values
      ('Renewal', 'Renewal', 'Renewal', 'RotateCw', 10, false),
      ('SDP Credits', 'SDP Credits', 'SDP Credits', 'Lightbulb', 20, false),
      ('Grades', 'Mga Grado', 'Mga Grado', 'BookMarked', 30, false),
      ('Consultation Appointments', 'Appointment sa Konsultasyon', 'Appointment sa Konsultasyon', 'Calendar', 40, false),
      ('Requirements and Documents', 'Mga Kailangan at Dokumento', 'Mga Kinahanglan ug Dokumento', 'FileText', 50, false),
      ('Account and Login', 'Account at Pag-login', 'Account ug Pag-login', 'KeyRound', 60, false),
      ('Complaints and Concerns', 'Reklamo at Hinaing', 'Reklamo ug Kabalaka', 'MessageSquareWarning', 110, true),
      ('Appeals and Reconsideration', 'Apela at Muling Pagsasaalang-alang', 'Apela ug Pagbalik-tan', 'Scale', 120, true),
      ('Removal from the Scholarship', 'Pagkatanggal sa Scholarship', 'Pagkawala sa Scholarship', 'UserX', 130, true),
      ('Data Corrections', 'Pagwawasto ng Datos', 'Pagtul-id sa Datos', 'PencilLine', 140, true),
      ('Account Problems', 'Problema sa Account', 'Problema sa Account', 'ShieldAlert', 150, true),
      ('Personal or Family Emergency', 'Personal o Pampamilyang Emergency', 'Personal o Pamilyang Emergency', 'HeartHandshake', 160, true),
      ('Harassment', 'Panliligalig', 'Pagpanghasi', 'ShieldAlert', 170, true),
      ('Financial Assistance Concerns', 'Concern sa Financial Assistance', 'Kabalaka sa Financial Assistance', 'HandCoins', 180, true);
  end if;
  if not exists (select 1 from public.faq_stopwords) then
    insert into public.faq_stopwords (word) select unnest(string_to_array(
      'the,an,is,are,was,were,of,to,in,on,for,and,or,how,what,when,where,who,why,which,can,could,do,does,did,my,me,we,you,it,be,with,at,by,from,this,that,please,there,about,i,am,will,would,should,have,has,had,not,if,so,as,your,our,' ||
      'ang,ng,sa,na,at,ay,mga,ko,ako,ba,po,ho,paano,ano,kailan,saan,pwede,puwede,kung,para,naman,din,rin,ito,yan,yung,nang,si,ni,kay,ba,ka,mo,namin,natin,niya,siya,' ||
      'unsa,nga,ug,og,nako,mahimo,unsaon,kanus-a,asa,kani,kana,lang,man,gyud,ni,kini,kana,siya,ka,mo,pa,naa,wala,kay', ',')) on conflict do nothing;
  end if;
  if not exists (select 1 from public.faq_trigger_words) then
    insert into public.faq_trigger_words (kind, phrase, language) values
      ('staff_phrase', 'staff', 'any'), ('staff_phrase', 'tao', 'fil'), ('staff_phrase', 'kausap staff', 'fil'), ('staff_phrase', 'kausap ng staff', 'fil'),
      ('staff_phrase', 'talk to staff', 'en'), ('staff_phrase', 'talk to a staff', 'en'), ('staff_phrase', 'real person', 'en'), ('staff_phrase', 'human', 'en'),
      ('staff_phrase', 'makipag-usap sa staff', 'fil'), ('staff_phrase', 'gusto ko ng staff', 'fil'), ('staff_phrase', 'storya sa staff', 'ceb'), ('staff_phrase', 'kauban sa staff', 'ceb'),
      ('urgent', 'suicide', 'en'), ('urgent', 'kill myself', 'en'), ('urgent', 'end my life', 'en'), ('urgent', 'want to die', 'en'), ('urgent', 'hurt myself', 'en'), ('urgent', 'self harm', 'en'),
      ('urgent', 'abused', 'en'), ('urgent', 'being abused', 'en'), ('urgent', 'raped', 'en'), ('urgent', 'molested', 'en'), ('urgent', 'domestic violence', 'en'), ('urgent', 'i am in danger', 'en'), ('urgent', 'threatened me', 'en'),
      ('urgent', 'magpakamatay', 'any'), ('urgent', 'gusto kong mamatay', 'fil'), ('urgent', 'ayoko nang mabuhay', 'fil'), ('urgent', 'saktan ang sarili', 'fil'), ('urgent', 'sinasaktan ako', 'fil'),
      ('urgent', 'ginahasa', 'fil'), ('urgent', 'hinalay', 'fil'), ('urgent', 'minolestiya', 'fil'), ('urgent', 'binubugbog', 'fil'), ('urgent', 'pinagbabantaan', 'fil'), ('urgent', 'nasa panganib ako', 'fil'),
      ('urgent', 'gusto na nako mamatay', 'ceb'), ('urgent', 'gusto na ko mamatay', 'ceb'), ('urgent', 'dili na ko gusto mabuhi', 'ceb'), ('urgent', 'sakiton nako akong kaugalingon', 'ceb'),
      ('urgent', 'gilugos', 'ceb'), ('urgent', 'gimolestiya', 'ceb'), ('urgent', 'gibunalan ko', 'ceb'), ('urgent', 'gihulga ko', 'ceb'), ('urgent', 'naa ko sa katalagman', 'ceb');
  end if;
end $$;

-- ── 4. Small helpers (not callable from outside) ────────────
create or replace function public._faq_name(p_user uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(nullif(btrim(concat_ws(' ', u.first_name, u.last_name)), ''), u.username, '') from public.users u where u.id = p_user;
$$;
revoke all on function public._faq_name(uuid) from public, anon, authenticated;

create or replace function public._faq_log(p_kind text, p_target text, p_summary text)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.faq_change_log (by_id, kind, target, summary) values (auth.uid(), p_kind, left(coalesce(p_target, ''), 200), left(coalesce(p_summary, ''), 500));
$$;
revoke all on function public._faq_log(text, text, text) from public, anon, authenticated;

-- Lower case, every run of anything that is not a letter or digit becomes one space.
create or replace function public._faq_normalize(p_text text)
returns text
language sql
immutable
as $$
  select btrim(regexp_replace(lower(coalesce(p_text, '')), '[^a-z0-9ñáéíóúü]+', ' ', 'g'));
$$;

-- The meaningful words of a text (ignored words and one-letter words removed), each once.
create or replace function public._faq_tokens(p_text text)
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(distinct w), '{}'::text[])
  from regexp_split_to_table(public._faq_normalize(p_text), ' ') w
  where length(w) >= 2 and not exists (select 1 from public.faq_stopwords s where s.word = w);
$$;
revoke all on function public._faq_tokens(text) from public, anon, authenticated;

-- How well one typed word matches one word of a FAQ: 1 same, 0.85 one contains the other (Filipino/Bisaya prefixes: "magrenew" / "renew"), or typo-close (trigram).
create or replace function public._faq_word_match(a text, b text)
returns numeric
language sql
stable
set search_path = public, extensions
as $$
  select case
    when a = b then 1.0
    when length(a) >= 4 and length(b) >= 4 and (position(a in b) > 0 or position(b in a) > 0) then 0.85
    when length(a) >= 5 and length(b) >= 5 and similarity(a, b) >= 0.5 then similarity(a, b)::numeric
    else 0.0
  end;
$$;
revoke all on function public._faq_word_match(text, text) from public, anon, authenticated;

-- ── 5. The search (the chat of Phase 2 uses the very same function) ──
-- Score 0..1 per FAQ: for each meaningful word typed, the best match among the FAQ's keywords (full weight), its questions (0.75) and its answers (0.4);
-- the best word counts most, the second best helps; a typed text that contains a whole keyword phrase gets +0.3. Only FAQs at or above the minimum score are returned.
create or replace function public._faq_search_core(p_query text, p_include_drafts boolean, p_limit integer)
returns table(id uuid, score numeric)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_tokens text[] := public._faq_tokens(p_query);
  v_norm text := public._faq_normalize(p_query);
  v_min numeric;
begin
  select s.min_score into v_min from public.faq_settings s;
  if coalesce(array_length(v_tokens, 1), 0) = 0 then return; end if;
  return query
  with f as (
    select i.* from public.faq_items i
    left join public.faq_topics tp on tp.id = i.topic_id
    where (i.status = 'published' or (p_include_drafts and i.status = 'draft'))
      and (tp.id is null or not exists (select 1 from public.faq_topics x where x.id in (tp.id, tp.parent_id) and x.hidden))
  ),
  fw as (
    select f.id as fid, 'k'::text as src, w from f, unnest(f.keywords) k, regexp_split_to_table(public._faq_normalize(k), ' ') w where length(w) >= 2
    union all
    select f.id, 'q', w from f, regexp_split_to_table(public._faq_normalize(f.question || ' ' || f.question_fil || ' ' || f.question_ceb), ' ') w
      where length(w) >= 2 and not exists (select 1 from public.faq_stopwords s where s.word = w)
    union all
    select f.id, 'a', w from f, regexp_split_to_table(public._faq_normalize(f.answer || ' ' || f.answer_fil || ' ' || f.answer_ceb), ' ') w
      where length(w) >= 3 and not exists (select 1 from public.faq_stopwords s where s.word = w)
  ),
  tok as (select unnest(v_tokens) as t),
  pairs as (select fw.fid, fw.src, tok.t, public._faq_word_match(tok.t, fw.w) as m from fw cross join tok),
  per_token as (
    select p.fid, p.t, greatest(
      coalesce(max(p.m) filter (where p.src = 'k'), 0),
      0.75 * coalesce(max(p.m) filter (where p.src = 'q'), 0),
      0.4 * coalesce(max(p.m) filter (where p.src = 'a'), 0)) as s
    from pairs p group by p.fid, p.t
  ),
  ranked as (select pt.fid, array_agg(pt.s order by pt.s desc) as arr from per_token pt group by pt.fid),
  scored as (
    select r.fid,
      case when array_length(r.arr, 1) = 1 then r.arr[1] else 0.5 * r.arr[1] + 0.25 * (r.arr[1] + r.arr[2]) end
      + case when exists (
          select 1 from f x, unnest(x.keywords) k
          where x.id = r.fid and length(public._faq_normalize(k)) >= 3 and (' ' || v_norm || ' ') like ('% ' || public._faq_normalize(k) || ' %')
        ) then 0.3 else 0 end as raw
    from ranked r
  )
  select s.fid, round(least(1, s.raw)::numeric, 3)
  from scored s join f on f.id = s.fid
  where least(1, s.raw) >= v_min
  order by least(1, s.raw) desc, f.updated_at desc
  limit greatest(1, least(coalesce(p_limit, 3), 20));
end;
$$;
revoke all on function public._faq_search_core(text, boolean, integer) from public, anon, authenticated;

-- Urgent words and "talk to staff" phrases in a typed message. A "talk to staff" phrase counts only in a short message (up to 8 words).
create or replace function public._faq_check_message(p_text text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_norm text := public._faq_normalize(p_text);
  v_words integer := coalesce(array_length(string_to_array(nullif(v_norm, ''), ' '), 1), 0);
  v_urgent text;
  v_staff text;
begin
  select w.phrase into v_urgent from public.faq_trigger_words w
   where w.kind = 'urgent' and public._faq_normalize(w.phrase) <> '' and (' ' || v_norm || ' ') like ('% ' || public._faq_normalize(w.phrase) || ' %') limit 1;
  if v_words <= 8 then
    select w.phrase into v_staff from public.faq_trigger_words w
     where w.kind = 'staff_phrase' and public._faq_normalize(w.phrase) <> '' and (' ' || v_norm || ' ') like ('% ' || public._faq_normalize(w.phrase) || ' %') limit 1;
  end if;
  return jsonb_build_object('urgent', v_urgent is not null, 'urgent_phrase', coalesce(v_urgent, ''), 'wants_staff', v_staff is not null, 'staff_phrase', coalesce(v_staff, ''));
end;
$$;
revoke all on function public._faq_check_message(text) from public, anon, authenticated;

-- ── 6. Checking and writing one FAQ (used by saving, importing and restoring) ──
-- p: topic_id, question, answer, question_fil, answer_fil, question_ceb, answer_ceb, keywords (array of text), action_page, action_label, link_url, link_label, form_material_id, status
create or replace function public._faq_validate(p jsonb)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_status text := coalesce(p->>'status', 'draft');
  v_topic uuid := nullif(p->>'topic_id', '')::uuid;
  v_page text := coalesce(p->>'action_page', '');
  v_link text := btrim(coalesce(p->>'link_url', ''));
begin
  if btrim(coalesce(p->>'question', '')) = '' then return 'Write the question.'; end if;
  if char_length(p->>'question') > 300 then return 'The question is too long (300 letters at most).'; end if;
  if char_length(coalesce(p->>'answer', '')) > 4000 or char_length(coalesce(p->>'answer_fil', '')) > 4000 or char_length(coalesce(p->>'answer_ceb', '')) > 4000 then return 'An answer is too long (4000 letters at most).'; end if;
  if char_length(coalesce(p->>'question_fil', '')) > 300 or char_length(coalesce(p->>'question_ceb', '')) > 300 then return 'A translated question is too long (300 letters at most).'; end if;
  if v_status not in ('draft', 'published', 'archived') then return 'The status must be Draft, Published or Archived.'; end if;
  if v_page not in ('', 'home', 'profile', 'grades', 'sdp', 'forms', 'quests', 'calendar', 'renewal', 'consultation') then return 'That portal page for the button is not one of the choices.'; end if;
  if v_page <> '' and btrim(coalesce(p->>'action_label', '')) = '' then return 'Write the words on the portal-page button.'; end if;
  if char_length(coalesce(p->>'action_label', '')) > 60 or char_length(coalesce(p->>'link_label', '')) > 80 then return 'A button label is too long.'; end if;
  if v_link <> '' and (v_link !~* '^https://' or char_length(v_link) > 500) then return 'The link must start with https://'; end if;
  if v_link <> '' and btrim(coalesce(p->>'link_label', '')) = '' then return 'Write the words on the link button.'; end if;
  if v_topic is not null and not exists (select 1 from public.faq_topics where id = v_topic) then return 'That topic does not exist.'; end if;
  if nullif(p->>'form_material_id', '') is not null and not exists (select 1 from public.form_materials where id = (p->>'form_material_id')::uuid) then return 'That form does not exist in Forms Management.'; end if;
  if v_status = 'published' then
    if v_topic is null then return 'Choose a topic before publishing.'; end if;
    if btrim(coalesce(p->>'answer', '')) = '' then return 'Write the answer before publishing.'; end if;
  end if;
  return null;
end;
$$;
revoke all on function public._faq_validate(jsonb) from public, anon, authenticated;

create or replace function public._faq_keywords(p jsonb)
returns text[]
language sql
stable
as $$
  select coalesce(array_agg(distinct k), '{}'::text[])
  from (select btrim(lower(regexp_replace(x, '\s+', ' ', 'g'))) as k from jsonb_array_elements_text(case when jsonb_typeof(p->'keywords') = 'array' then p->'keywords' else '[]'::jsonb end) x) s
  where k <> '' and char_length(k) <= 60;
$$;
revoke all on function public._faq_keywords(jsonb) from public, anon, authenticated;

create or replace function public._faq_snapshot(i public.faq_items)
returns jsonb
language sql
immutable
as $$
  select jsonb_build_object('topic_id', i.topic_id, 'question', i.question, 'answer', i.answer, 'question_fil', i.question_fil, 'answer_fil', i.answer_fil,
    'question_ceb', i.question_ceb, 'answer_ceb', i.answer_ceb, 'keywords', to_jsonb(i.keywords), 'action_page', i.action_page, 'action_label', i.action_label,
    'link_url', i.link_url, 'link_label', i.link_label, 'form_material_id', i.form_material_id, 'status', i.status);
$$;
revoke all on function public._faq_snapshot(public.faq_items) from public, anon, authenticated;

-- Inserts (p_id null) or updates a FAQ and keeps the old version. p_reviewed: counts as reviewed today.
create or replace function public._faq_write(p_id uuid, p jsonb, p_action text, p_reviewed boolean)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := p_id;
  v_row public.faq_items;
  v_n integer;
begin
  if v_id is null then
    insert into public.faq_items (topic_id, question, answer, question_fil, answer_fil, question_ceb, answer_ceb, keywords, action_page, action_label, link_url, link_label, form_material_id, status, last_reviewed_at, last_reviewed_by, created_by, updated_by)
    values (nullif(p->>'topic_id', '')::uuid, btrim(p->>'question'), coalesce(p->>'answer', ''), coalesce(p->>'question_fil', ''), coalesce(p->>'answer_fil', ''), coalesce(p->>'question_ceb', ''), coalesce(p->>'answer_ceb', ''),
            public._faq_keywords(p), coalesce(p->>'action_page', ''), btrim(coalesce(p->>'action_label', '')), btrim(coalesce(p->>'link_url', '')), btrim(coalesce(p->>'link_label', '')), nullif(p->>'form_material_id', '')::uuid,
            coalesce(p->>'status', 'draft'), case when p_reviewed then now() end, case when p_reviewed then auth.uid() end, auth.uid(), auth.uid())
    returning * into v_row;
  else
    update public.faq_items set
      topic_id = nullif(p->>'topic_id', '')::uuid, question = btrim(p->>'question'), answer = coalesce(p->>'answer', ''),
      question_fil = coalesce(p->>'question_fil', ''), answer_fil = coalesce(p->>'answer_fil', ''), question_ceb = coalesce(p->>'question_ceb', ''), answer_ceb = coalesce(p->>'answer_ceb', ''),
      keywords = public._faq_keywords(p), action_page = coalesce(p->>'action_page', ''), action_label = btrim(coalesce(p->>'action_label', '')),
      link_url = btrim(coalesce(p->>'link_url', '')), link_label = btrim(coalesce(p->>'link_label', '')), form_material_id = nullif(p->>'form_material_id', '')::uuid,
      status = coalesce(p->>'status', status),
      last_reviewed_at = case when p_reviewed then now() else last_reviewed_at end, last_reviewed_by = case when p_reviewed then auth.uid() else last_reviewed_by end,
      updated_at = now(), updated_by = auth.uid()
    where id = v_id returning * into v_row;
    if not found then raise exception 'That FAQ no longer exists.'; end if;
  end if;
  select coalesce(max(version), 0) + 1 into v_n from public.faq_item_versions where item_id = v_row.id;
  insert into public.faq_item_versions (item_id, version, action, snapshot, changed_by) values (v_row.id, v_n, p_action, public._faq_snapshot(v_row), auth.uid());
  return v_row.id;
end;
$$;
revoke all on function public._faq_write(uuid, jsonb, text, boolean) from public, anon, authenticated;

create or replace function public._faq_item_row(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', i.id, 'topic_id', i.topic_id,
    'topic_name', (select case when p.name is null then t.name else p.name || ' › ' || t.name end from public.faq_topics t left join public.faq_topics p on p.id = t.parent_id where t.id = i.topic_id),
    'question', i.question, 'answer', i.answer, 'question_fil', i.question_fil, 'answer_fil', i.answer_fil, 'question_ceb', i.question_ceb, 'answer_ceb', i.answer_ceb,
    'keywords', to_jsonb(i.keywords), 'action_page', i.action_page, 'action_label', i.action_label, 'link_url', i.link_url, 'link_label', i.link_label,
    'form_material_id', i.form_material_id, 'form_title', (select m.title from public.form_materials m where m.id = i.form_material_id),
    'status', i.status, 'last_reviewed_at', i.last_reviewed_at, 'last_reviewed_by', public._faq_name(i.last_reviewed_by),
    'created_at', i.created_at, 'updated_at', i.updated_at, 'updated_by', public._faq_name(i.updated_by),
    'overdue', (i.status <> 'archived' and (i.last_reviewed_at is null or i.last_reviewed_at < now() - make_interval(months => (select s.review_months from public.faq_settings s))))
  ) from public.faq_items i where i.id = p_id;
$$;
revoke all on function public._faq_item_row(uuid) from public, anon, authenticated;

-- ── 7. Topics ───────────────────────────────────────────────
create or replace function public.faq_admin_topics()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public._faq_need_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', t.id, 'parent_id', t.parent_id, 'name', t.name, 'name_fil', t.name_fil, 'name_ceb', t.name_ceb, 'icon', t.icon, 'sort_order', t.sort_order, 'hidden', t.hidden, 'needs_staff', t.needs_staff,
      'faq_count', (select count(*) from public.faq_items i where i.topic_id = t.id and i.status <> 'archived'),
      'published_count', (select count(*) from public.faq_items i where i.topic_id = t.id and i.status = 'published'),
      'child_count', (select count(*) from public.faq_topics c where c.parent_id = t.id)
    ) order by coalesce(p.sort_order, t.sort_order), coalesce(p.name, t.name), (t.parent_id is not null), t.sort_order, t.name)
    from public.faq_topics t left join public.faq_topics p on p.id = t.parent_id
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.faq_admin_topics() from public, anon;
grant execute on function public.faq_admin_topics() to authenticated;

create or replace function public.faq_admin_save_topic(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := nullif(p->>'id', '')::uuid;
  v_parent uuid := nullif(p->>'parent_id', '')::uuid;
  v_name text := btrim(coalesce(p->>'name', ''));
  v_order integer;
begin
  perform public._faq_need_admin();
  if v_name = '' then raise exception 'Write the topic name.'; end if;
  if char_length(v_name) > 80 then raise exception 'The topic name is too long (80 letters at most).'; end if;
  if coalesce(p->>'icon', '') !~ '^[A-Za-z0-9]{0,40}$' then raise exception 'That icon is not one of the choices.'; end if;
  if v_parent is not null then
    if v_parent = v_id then raise exception 'A topic cannot be inside itself.'; end if;
    if not exists (select 1 from public.faq_topics where id = v_parent and parent_id is null) then raise exception 'A sub-topic can only be put under a main topic.'; end if;
    if v_id is not null and exists (select 1 from public.faq_topics where parent_id = v_id) then raise exception 'This topic has sub-topics, so it cannot become a sub-topic itself.'; end if;
  end if;
  if exists (select 1 from public.faq_topics t where lower(t.name) = lower(v_name) and t.parent_id is not distinct from v_parent and t.id is distinct from v_id) then
    raise exception 'There is already a topic called "%" here.', v_name;
  end if;
  if v_id is null then
    select coalesce(max(sort_order), 0) + 10 into v_order from public.faq_topics where parent_id is not distinct from v_parent;
    insert into public.faq_topics (parent_id, name, name_fil, name_ceb, icon, sort_order, hidden, needs_staff, updated_by)
    values (v_parent, v_name, btrim(coalesce(p->>'name_fil', '')), btrim(coalesce(p->>'name_ceb', '')), coalesce(p->>'icon', ''), v_order, coalesce((p->>'hidden')::boolean, false), coalesce((p->>'needs_staff')::boolean, false), auth.uid())
    returning id into v_id;
    perform public._faq_log('topic', v_name, 'Topic added');
  else
    update public.faq_topics set parent_id = v_parent, name = v_name, name_fil = btrim(coalesce(p->>'name_fil', '')), name_ceb = btrim(coalesce(p->>'name_ceb', '')), icon = coalesce(p->>'icon', ''),
      hidden = coalesce((p->>'hidden')::boolean, false), needs_staff = coalesce((p->>'needs_staff')::boolean, false), updated_at = now(), updated_by = auth.uid()
    where id = v_id;
    if not found then raise exception 'That topic no longer exists.'; end if;
    perform public._faq_log('topic', v_name, 'Topic changed');
  end if;
  return v_id;
end;
$$;
revoke all on function public.faq_admin_save_topic(jsonb) from public, anon;
grant execute on function public.faq_admin_save_topic(jsonb) to authenticated;

create or replace function public.faq_admin_reorder_topics(p_parent uuid, p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._faq_need_admin();
  update public.faq_topics t set sort_order = o.n * 10, updated_at = now(), updated_by = auth.uid()
  from unnest(p_ids) with ordinality as o(id, n)
  where t.id = o.id and t.parent_id is not distinct from p_parent;
  perform public._faq_log('topic', '', 'Topics reordered');
end;
$$;
revoke all on function public.faq_admin_reorder_topics(uuid, uuid[]) from public, anon;
grant execute on function public.faq_admin_reorder_topics(uuid, uuid[]) to authenticated;

create or replace function public.faq_admin_delete_topic(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_name text;
begin
  perform public._faq_need_admin();
  select name into v_name from public.faq_topics where id = p_id;
  if v_name is null then raise exception 'That topic no longer exists.'; end if;
  if exists (select 1 from public.faq_topics where parent_id = p_id) then raise exception 'This topic still has sub-topics. Move or delete them first, or hide the topic instead.'; end if;
  if exists (select 1 from public.faq_items where topic_id = p_id) then raise exception 'This topic still has FAQs. Move them to another topic first, or hide the topic instead.'; end if;
  delete from public.faq_topics where id = p_id;
  perform public._faq_log('topic', v_name, 'Topic deleted');
end;
$$;
revoke all on function public.faq_admin_delete_topic(uuid) from public, anon;
grant execute on function public.faq_admin_delete_topic(uuid) to authenticated;

-- ── 8. FAQs ─────────────────────────────────────────────────
create or replace function public.faq_admin_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare v_months integer;
begin
  perform public._faq_need_admin();
  select review_months into v_months from public.faq_settings;
  return jsonb_build_object(
    'published', (select count(*) from public.faq_items where status = 'published'),
    'draft', (select count(*) from public.faq_items where status = 'draft'),
    'archived', (select count(*) from public.faq_items where status = 'archived'),
    'overdue', (select count(*) from public.faq_items where status <> 'archived' and (last_reviewed_at is null or last_reviewed_at < now() - make_interval(months => v_months))),
    'review_months', v_months);
end;
$$;
revoke all on function public.faq_admin_overview() from public, anon;
grant execute on function public.faq_admin_overview() to authenticated;

-- p_filter: search, topic_id (a main topic includes its sub-topics), status, review ('overdue')
create or replace function public.faq_admin_items(p_filter jsonb, p_limit integer, p_offset integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_q text := replace(replace(replace(btrim(coalesce(p_filter->>'search', '')), '\', '\\'), '%', '\%'), '_', '\_');
  v_topic uuid := nullif(p_filter->>'topic_id', '')::uuid;
  v_status text := coalesce(p_filter->>'status', '');
  v_review text := coalesce(p_filter->>'review', '');
  v_months integer;
  v_total bigint;
  v_rows jsonb;
begin
  perform public._faq_need_admin();
  select review_months into v_months from public.faq_settings;
  with pick as (
    select i.id, i.answer, i.updated_at from public.faq_items i
    where (v_q = '' or i.question ilike '%' || v_q || '%' or i.question_fil ilike '%' || v_q || '%' or i.question_ceb ilike '%' || v_q || '%'
           or i.answer ilike '%' || v_q || '%' or array_to_string(i.keywords, ' ') ilike '%' || v_q || '%')
      and (v_topic is null or i.topic_id = v_topic or i.topic_id in (select c.id from public.faq_topics c where c.parent_id = v_topic))
      and (v_status = '' or i.status = v_status)
      and (v_review <> 'overdue' or (i.status <> 'archived' and (i.last_reviewed_at is null or i.last_reviewed_at < now() - make_interval(months => v_months))))
  )
  select (select count(*) from pick),
         coalesce((select jsonb_agg((public._faq_item_row(x.id) - 'answer_fil' - 'answer_ceb') || jsonb_build_object('answer', left(x.answer, 160)) order by x.updated_at desc)
                   from (select p.id, p.answer, p.updated_at from pick p order by p.updated_at desc limit greatest(1, least(coalesce(p_limit, 50), 100)) offset greatest(0, coalesce(p_offset, 0))) x), '[]'::jsonb)
  into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end;
$$;
revoke all on function public.faq_admin_items(jsonb, integer, integer) from public, anon;
grant execute on function public.faq_admin_items(jsonb, integer, integer) to authenticated;

create or replace function public.faq_admin_item(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare v_row public.faq_items;
begin
  perform public._faq_need_admin();
  select * into v_row from public.faq_items where id = p_id;
  if not found then raise exception 'That FAQ no longer exists.'; end if;
  return public._faq_item_row(v_row.id);
end;
$$;
revoke all on function public.faq_admin_item(uuid) from public, anon;
grant execute on function public.faq_admin_item(uuid) to authenticated;

-- p: id (empty for a new FAQ) and the fields; reviewed (true = counts as reviewed today)
create or replace function public.faq_admin_save_item(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := nullif(p->>'id', '')::uuid;
  v_err text;
  v_old public.faq_items;
  v_action text := 'create';
begin
  perform public._faq_need_admin();
  v_err := public._faq_validate(p);
  if v_err is not null then raise exception '%', v_err; end if;
  if v_id is not null then
    select * into v_old from public.faq_items where id = v_id;
    if not found then raise exception 'That FAQ no longer exists.'; end if;
    v_action := case when v_old.status is distinct from coalesce(p->>'status', v_old.status) then 'status' else 'edit' end;
  end if;
  return public._faq_write(v_id, p, v_action, coalesce((p->>'reviewed')::boolean, true));
end;
$$;
revoke all on function public.faq_admin_save_item(jsonb) from public, anon;
grant execute on function public.faq_admin_save_item(jsonb) to authenticated;

-- Publish, move back to draft or archive several FAQs; the ones that cannot be published (no topic or no answer) are skipped and listed.
create or replace function public.faq_admin_set_status(p_ids uuid[], p_status text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.faq_items;
  v_done integer := 0;
  v_skipped jsonb := '[]'::jsonb;
  v_err text;
begin
  perform public._faq_need_admin();
  if p_status not in ('draft', 'published', 'archived') then raise exception 'The status must be Draft, Published or Archived.'; end if;
  for r in select * from public.faq_items where id = any(p_ids) loop
    v_err := public._faq_validate(public._faq_snapshot(r) || jsonb_build_object('status', p_status));
    if v_err is not null then
      v_skipped := v_skipped || jsonb_build_object('id', r.id, 'question', r.question, 'reason', v_err);
    elsif r.status <> p_status then
      perform public._faq_write(r.id, public._faq_snapshot(r) || jsonb_build_object('status', p_status), 'status', false);
      v_done := v_done + 1;
    end if;
  end loop;
  return jsonb_build_object('changed', v_done, 'skipped', v_skipped);
end;
$$;
revoke all on function public.faq_admin_set_status(uuid[], text) from public, anon;
grant execute on function public.faq_admin_set_status(uuid[], text) to authenticated;

create or replace function public.faq_admin_mark_reviewed(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare v_n integer;
begin
  perform public._faq_need_admin();
  with u as (update public.faq_items set last_reviewed_at = now(), last_reviewed_by = auth.uid() where id = any(p_ids) returning id)
  select count(*) into v_n from u;
  return v_n;
end;
$$;
revoke all on function public.faq_admin_mark_reviewed(uuid[]) from public, anon;
grant execute on function public.faq_admin_mark_reviewed(uuid[]) to authenticated;

-- Only a FAQ that is still a Draft can be deleted; a published one is archived instead, so nothing the scholars saw disappears.
create or replace function public.faq_admin_delete_item(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_row public.faq_items;
begin
  perform public._faq_need_admin();
  select * into v_row from public.faq_items where id = p_id;
  if not found then raise exception 'That FAQ no longer exists.'; end if;
  if v_row.status <> 'draft' then raise exception 'Only a draft can be deleted. Archive this FAQ instead.'; end if;
  delete from public.faq_items where id = p_id;
  perform public._faq_log('faq', left(v_row.question, 120), 'Draft FAQ deleted');
end;
$$;
revoke all on function public.faq_admin_delete_item(uuid) from public, anon;
grant execute on function public.faq_admin_delete_item(uuid) to authenticated;

create or replace function public.faq_admin_versions(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public._faq_need_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version, 'action', v.action, 'changed_at', v.changed_at, 'changed_by', public._faq_name(v.changed_by), 'snapshot', v.snapshot) order by v.version desc)
                   from public.faq_item_versions v where v.item_id = p_id), '[]'::jsonb);
end;
$$;
revoke all on function public.faq_admin_versions(uuid) from public, anon;
grant execute on function public.faq_admin_versions(uuid) to authenticated;

-- Puts an older version's wording back (the status stays as it is now); the restore itself is saved as a new version.
create or replace function public.faq_admin_restore_version(p_version uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.faq_item_versions;
  cur public.faq_items;
  snap jsonb;
begin
  perform public._faq_need_admin();
  select * into v from public.faq_item_versions where id = p_version;
  if not found then raise exception 'That version no longer exists.'; end if;
  select * into cur from public.faq_items where id = v.item_id;
  if not found then raise exception 'That FAQ no longer exists.'; end if;
  snap := v.snapshot || jsonb_build_object('status', cur.status);
  if (snap->>'topic_id') is null or not exists (select 1 from public.faq_topics where id = (snap->>'topic_id')::uuid) then snap := snap || jsonb_build_object('topic_id', cur.topic_id); end if;
  if (snap->>'form_material_id') is not null and not exists (select 1 from public.form_materials where id = (snap->>'form_material_id')::uuid) then snap := snap || jsonb_build_object('form_material_id', null); end if;
  return public._faq_write(cur.id, snap, 'restore', true);
end;
$$;
revoke all on function public.faq_admin_restore_version(uuid) from public, anon;
grant execute on function public.faq_admin_restore_version(uuid) to authenticated;

-- The forms of Forms Management that a FAQ can point to (just the id and the title).
create or replace function public.faq_admin_form_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public._faq_need_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'title', m.title) order by m.title) from public.form_materials m), '[]'::jsonb);
end;
$$;
revoke all on function public.faq_admin_form_list() from public, anon;
grant execute on function public.faq_admin_form_list() to authenticated;

-- The menu as scholars will see it: shown topics and sub-topics with their published FAQs.
create or replace function public.faq_admin_menu_preview()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public._faq_need_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', t.id, 'parent_id', t.parent_id, 'name', t.name, 'name_fil', t.name_fil, 'name_ceb', t.name_ceb, 'icon', t.icon, 'needs_staff', t.needs_staff,
      'faqs', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'question', i.question) order by i.question) from public.faq_items i where i.topic_id = t.id and i.status = 'published'), '[]'::jsonb))
      order by coalesce(p.sort_order, t.sort_order), coalesce(p.name, t.name), (t.parent_id is not null), t.sort_order, t.name)
    from public.faq_topics t left join public.faq_topics p on p.id = t.parent_id
    where not t.hidden and (t.parent_id is null or not p.hidden)
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.faq_admin_menu_preview() from public, anon;
grant execute on function public.faq_admin_menu_preview() to authenticated;

-- ── 9. "Test the search" ────────────────────────────────────
create or replace function public.faq_admin_test_search(p_query text, p_include_drafts boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_tokens text[];
  v_all text[];
  v_min numeric;
begin
  perform public._faq_need_admin();
  v_tokens := public._faq_tokens(p_query);
  v_all := (select coalesce(array_agg(distinct w), '{}') from regexp_split_to_table(public._faq_normalize(p_query), ' ') w where w <> '');
  select min_score into v_min from public.faq_settings;
  return jsonb_build_object(
    'words_used', to_jsonb(v_tokens),
    'words_ignored', to_jsonb(array(select w from unnest(v_all) w where not (w = any(v_tokens)))),
    'minimum', v_min,
    'flags', public._faq_check_message(p_query),
    'matches', coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'question', i.question, 'status', i.status, 'score', m.score,
        'topic_name', (select case when pt.name is null then t.name else pt.name || ' › ' || t.name end from public.faq_topics t left join public.faq_topics pt on pt.id = t.parent_id where t.id = i.topic_id),
        'keywords', to_jsonb(i.keywords)) order by m.score desc, i.updated_at desc)
      from public._faq_search_core(p_query, coalesce(p_include_drafts, false), 3) m join public.faq_items i on i.id = m.id
    ), '[]'::jsonb));
end;
$$;
revoke all on function public.faq_admin_test_search(text, boolean) from public, anon;
grant execute on function public.faq_admin_test_search(text, boolean) to authenticated;

-- ── 10. Import and export ───────────────────────────────────
-- Row fields: id (empty = new), topic, subtopic, question, answer, question_fil, answer_fil, question_ceb, answer_ceb, keywords (comma separated), status, action_page, action_label, link_url, link_label
-- A row never replaces an existing FAQ unless it carries that FAQ's id. A new row whose question already exists is refused.
create or replace function public.faq_admin_import(p_rows jsonb, p_dry_run boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r jsonb;
  v_i integer := 0;
  v_out jsonb := '[]'::jsonb;
  v_saved integer := 0;
  v_topic uuid;
  v_parent uuid;
  v_id uuid;
  v_p jsonb;
  v_err text;
  v_seen text[] := '{}';
  v_q text;
begin
  perform public._faq_need_admin();
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'The rows are missing.'; end if;
  if jsonb_array_length(p_rows) > 500 then raise exception 'Send at most 500 rows at a time.'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    v_i := v_i + 1;
    v_err := null; v_topic := null; v_id := null;
    begin
      if btrim(coalesce(r->>'id', '')) <> '' then
        if (r->>'id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then v_err := 'The ID is not a valid ID. Leave it empty for a new FAQ.';
        elsif not exists (select 1 from public.faq_items where id = (r->>'id')::uuid) then v_err := 'No FAQ has this ID. Leave it empty for a new FAQ.';
        else v_id := (r->>'id')::uuid; end if;
      end if;
      if v_err is null and btrim(coalesce(r->>'topic', '')) <> '' then
        select t.id into v_parent from public.faq_topics t where t.parent_id is null and lower(t.name) = lower(btrim(r->>'topic'));
        if v_parent is null then v_err := 'The topic "' || btrim(r->>'topic') || '" does not exist. Create it in the Topics tab first.';
        elsif btrim(coalesce(r->>'subtopic', '')) <> '' then
          select t.id into v_topic from public.faq_topics t where t.parent_id = v_parent and lower(t.name) = lower(btrim(r->>'subtopic'));
          if v_topic is null then v_err := 'The sub-topic "' || btrim(r->>'subtopic') || '" does not exist under "' || btrim(r->>'topic') || '". Create it first.'; end if;
        else v_topic := v_parent; end if;
      end if;
      if v_err is null then
        v_p := jsonb_build_object(
          'topic_id', v_topic, 'question', btrim(coalesce(r->>'question', '')), 'answer', coalesce(r->>'answer', ''), 'question_fil', coalesce(r->>'question_fil', ''), 'answer_fil', coalesce(r->>'answer_fil', ''),
          'question_ceb', coalesce(r->>'question_ceb', ''), 'answer_ceb', coalesce(r->>'answer_ceb', ''),
          'keywords', to_jsonb(array(select btrim(k) from unnest(string_to_array(replace(coalesce(r->>'keywords', ''), E'\n', ','), ',')) k where btrim(k) <> '')),
          'status', case when btrim(coalesce(r->>'status', '')) = '' then 'draft' else lower(btrim(r->>'status')) end,
          'action_page', lower(btrim(coalesce(r->>'action_page', ''))), 'action_label', coalesce(r->>'action_label', ''), 'link_url', coalesce(r->>'link_url', ''), 'link_label', coalesce(r->>'link_label', ''));
        v_err := public._faq_validate(v_p);
        v_q := lower(btrim(v_p->>'question'));
        if v_err is null and v_id is null then
          if exists (select 1 from public.faq_items i where lower(btrim(i.question)) = v_q) then v_err := 'This question already exists. Put its ID in the first column to change it, or change the question.';
          elsif v_q = any(v_seen) then v_err := 'This question is twice in the file.'; end if;
        end if;
        if v_err is null and not p_dry_run then
          perform public._faq_write(v_id, v_p, 'import', true);
          v_saved := v_saved + 1;
        end if;
        if v_err is null then v_seen := v_seen || v_q; end if;
      end if;
    exception when others then
      v_err := 'Could not be saved: ' || sqlerrm;
    end;
    v_out := v_out || jsonb_build_object('i', v_i, 'ok', v_err is null, 'error', v_err, 'action', case when v_id is null then 'create' else 'update' end);
  end loop;
  if not p_dry_run and v_saved > 0 then perform public._faq_log('import', '', v_saved || ' FAQ(s) imported from a file'); end if;
  return jsonb_build_object('rows', v_out, 'saved', v_saved);
end;
$$;
revoke all on function public.faq_admin_import(jsonb, boolean) from public, anon;
grant execute on function public.faq_admin_import(jsonb, boolean) to authenticated;

create or replace function public.faq_admin_export(p_filter jsonb, p_limit integer, p_offset integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_topic uuid := nullif(p_filter->>'topic_id', '')::uuid;
  v_status text := coalesce(p_filter->>'status', '');
  v_total bigint;
begin
  perform public._faq_need_admin();
  select count(*) into v_total from public.faq_items i
   where (v_topic is null or i.topic_id = v_topic or i.topic_id in (select c.id from public.faq_topics c where c.parent_id = v_topic)) and (v_status = '' or i.status = v_status);
  return jsonb_build_object('total', v_total, 'rows', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', i.id, 'topic', coalesce(p.name, t.name, ''), 'subtopic', case when p.id is null then '' else coalesce(t.name, '') end,
      'question', i.question, 'answer', i.answer, 'question_fil', i.question_fil, 'answer_fil', i.answer_fil, 'question_ceb', i.question_ceb, 'answer_ceb', i.answer_ceb,
      'keywords', array_to_string(i.keywords, ', '), 'status', i.status, 'action_page', i.action_page, 'action_label', i.action_label, 'link_url', i.link_url, 'link_label', i.link_label,
      'last_reviewed', i.last_reviewed_at) order by i.created_at, i.id)
    from (select x.* from public.faq_items x
           where (v_topic is null or x.topic_id = v_topic or x.topic_id in (select c.id from public.faq_topics c where c.parent_id = v_topic)) and (v_status = '' or x.status = v_status)
           order by x.created_at, x.id limit greatest(1, least(coalesce(p_limit, 500), 1000)) offset greatest(0, coalesce(p_offset, 0))) i
    left join public.faq_topics t on t.id = i.topic_id left join public.faq_topics p on p.id = t.parent_id
  ), '[]'::jsonb));
end;
$$;
revoke all on function public.faq_admin_export(jsonb, integer, integer) from public, anon;
grant execute on function public.faq_admin_export(jsonb, integer, integer) to authenticated;

-- ── 11. Settings, word lists, activity ──────────────────────
create or replace function public.faq_admin_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare s public.faq_settings;
begin
  perform public._faq_need_admin();
  select * into s from public.faq_settings;
  return to_jsonb(s) - 'id' || jsonb_build_object('updated_by', public._faq_name(s.updated_by));
end;
$$;
revoke all on function public.faq_admin_settings() from public, anon;
grant execute on function public.faq_admin_settings() to authenticated;

create or replace function public.faq_admin_save_settings(p jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_days integer[];
  v_open text := coalesce(p->>'open_time', '08:00');
  v_close text := coalesce(p->>'close_time', '17:00');
  v_hol jsonb := coalesce(p->'holidays', '[]'::jsonb);
  h jsonb;
begin
  perform public._faq_need_admin();
  select coalesce(array_agg(distinct d::integer order by d::integer), '{}') into v_days from jsonb_array_elements_text(coalesce(p->'office_days', '[]'::jsonb)) d;
  if exists (select 1 from unnest(v_days) d where d not between 1 and 7) then raise exception 'The office days must be between Monday and Sunday.'; end if;
  if v_open !~ '^[0-2][0-9]:[0-5][0-9]$' or v_close !~ '^[0-2][0-9]:[0-5][0-9]$' or v_open::time >= v_close::time then raise exception 'The closing time must be later than the opening time (use HH:MM).'; end if;
  if jsonb_typeof(v_hol) <> 'array' then raise exception 'The holiday list is not valid.'; end if;
  for h in select * from jsonb_array_elements(v_hol) loop
    if coalesce(h->>'date', '') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Every holiday needs a date (YYYY-MM-DD).'; end if;
    perform (h->>'date')::date;
  end loop;
  update public.faq_settings set
    office_days = v_days, open_time = v_open, close_time = v_close,
    holidays = (select coalesce(jsonb_agg(jsonb_build_object('date', x->>'date', 'label', left(coalesce(x->>'label', ''), 80)) order by x->>'date'), '[]'::jsonb) from jsonb_array_elements(v_hol) x),
    reply_time_text = left(btrim(coalesce(p->>'reply_time_text', reply_time_text)), 120),
    reopen_days = coalesce((p->>'reopen_days')::integer, reopen_days), retention_months = coalesce((p->>'retention_months')::integer, retention_months),
    review_months = coalesce((p->>'review_months')::integer, review_months), per_minute = coalesce((p->>'per_minute')::integer, per_minute), per_day = coalesce((p->>'per_day')::integer, per_day),
    min_score = coalesce((p->>'min_score')::numeric, min_score),
    greeting = coalesce(p->>'greeting', greeting), urgent_message = coalesce(p->>'urgent_message', urgent_message), privacy_notice = coalesce(p->>'privacy_notice', privacy_notice),
    updated_at = now(), updated_by = auth.uid();
  perform public._faq_log('settings', '', 'Settings changed');
exception when check_violation then
  raise exception 'One of the numbers or texts is outside its allowed range. Check the settings and try again.';
end;
$$;
revoke all on function public.faq_admin_save_settings(jsonb) from public, anon;
grant execute on function public.faq_admin_save_settings(jsonb) to authenticated;

create or replace function public.faq_admin_words()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public._faq_need_admin();
  return jsonb_build_object(
    'stopwords', coalesce((select jsonb_agg(w.word order by w.word) from public.faq_stopwords w), '[]'::jsonb),
    'urgent', coalesce((select jsonb_agg(jsonb_build_object('phrase', t.phrase, 'language', t.language) order by t.language, t.phrase) from public.faq_trigger_words t where t.kind = 'urgent'), '[]'::jsonb),
    'staff', coalesce((select jsonb_agg(jsonb_build_object('phrase', t.phrase, 'language', t.language) order by t.language, t.phrase) from public.faq_trigger_words t where t.kind = 'staff_phrase'), '[]'::jsonb));
end;
$$;
revoke all on function public.faq_admin_words() from public, anon;
grant execute on function public.faq_admin_words() to authenticated;

-- Replaces the three lists with exactly what is sent (small lists; one step, so a half-saved list cannot happen).
create or replace function public.faq_admin_save_words(p jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._faq_need_admin();
  if jsonb_typeof(p->'stopwords') <> 'array' or jsonb_typeof(p->'urgent') <> 'array' or jsonb_typeof(p->'staff') <> 'array' then raise exception 'The lists are missing.'; end if;
  if jsonb_array_length(p->'urgent') = 0 then raise exception 'The urgent words list cannot be empty: it is the safety net for messages about self-harm and abuse.'; end if;
  delete from public.faq_stopwords;
  insert into public.faq_stopwords (word) select distinct lower(btrim(x)) from jsonb_array_elements_text(p->'stopwords') x where btrim(x) <> '';
  delete from public.faq_trigger_words;
  insert into public.faq_trigger_words (kind, phrase, language)
    select 'urgent', btrim(x->>'phrase'), coalesce(nullif(x->>'language', ''), 'any') from jsonb_array_elements(p->'urgent') x where btrim(coalesce(x->>'phrase', '')) <> ''
    on conflict do nothing;
  insert into public.faq_trigger_words (kind, phrase, language)
    select 'staff_phrase', btrim(x->>'phrase'), coalesce(nullif(x->>'language', ''), 'any') from jsonb_array_elements(p->'staff') x where btrim(coalesce(x->>'phrase', '')) <> ''
    on conflict do nothing;
  perform public._faq_log('words', '', 'Ignored words, urgent words or "talk to staff" phrases changed');
exception when check_violation then
  raise exception 'A word or phrase is too long, or the language is not one of the choices.';
end;
$$;
revoke all on function public.faq_admin_save_words(jsonb) from public, anon;
grant execute on function public.faq_admin_save_words(jsonb) to authenticated;

create or replace function public.faq_admin_activity(p_limit integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public._faq_need_admin();
  return coalesce((
    select jsonb_agg(x order by (x->>'at') desc) from (
      select jsonb_build_object('at', l.at, 'by', public._faq_name(l.by_id), 'what', l.kind, 'target', l.target, 'summary', l.summary) as x from public.faq_change_log l order by l.at desc limit greatest(1, least(coalesce(p_limit, 50), 200))
    ) q), '[]'::jsonb);
end;
$$;
revoke all on function public.faq_admin_activity(integer) from public, anon;
grant execute on function public.faq_admin_activity(integer) to authenticated;

notify pgrst, 'reload schema';
commit;
