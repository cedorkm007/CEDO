-- ─────────────────────────────────────────────────────────────
-- supabase_migration_helpdesk_group_chats.sql
-- Scholar Helpdesk: staff can START a chat with scholars, one scholar at a time ("individual") or a whole group chosen with the same filters
-- as Scholar Management Tools > Scholars Information ("group").
--
-- WHAT THIS DOES
--   * "Group": Helpdesk staff choose scholars with the Scholars Information filters, see how many scholars match, confirm, and write the first message.
--     Everyone in the group sees every message and every reply, like a group chat: ONE thread for all. Scholars see each other by first name and
--     the first letter of the surname only ("Ana C."), never an ID number or any other detail. Staff see who is in the group.
--   * "Individual": a private thread between Helpdesk staff and ONE scholar, started by staff. The scholar can reply.
--   * Staff can write, hide a message, remove a scholar from a group, and close or re-open a thread. A scholar can leave a group.
--   * Safeguards: only staff with the Scholar Helpdesk tag; at most 500 scholars in a group; at most 3 new groups and 30 new individual chats per staff member
--     per day (Philippine date); the count is shown and must be confirmed before sending. Who started a group, with which filters, and who is in it is kept in
--     the tables (never deleted by this file). A scholar who is "Removed" is never added.
--   * Scholars get a bell notice (and phone push, if switched on) when a thread is started with them and when staff write in it.
--   * Closed threads are erased (messages and members) after the number of months in the FAQ Manager's Settings (chat retention), by a daily job when pg_cron is on.
--   * The scholars' FAQ chat, the Helpdesk queue and the reports are NOT changed: these threads are separate from them.
--   * Existing data is not deleted or changed. New: 3 tables and the functions below.
--
-- NEEDS (run first, in this order): supabase_migration_faq_manager.sql, supabase_migration_chat_panel.sql, supabase_migration_helpdesk.sql
-- Safe to run twice. To go back: undo_helpdesk_group_chats.sql (run it BEFORE undoing the Helpdesk or chat files; THAT ERASES every group/individual thread started by staff, with its messages and members).
-- ─────────────────────────────────────────────────────────────
begin;

do $$
begin
  if to_regclass('public.helpdesk_conversations') is null or to_regprocedure('public._hd_need_full()') is null or to_regprocedure('public._chat_scholar()') is null then
    raise exception 'STOPPED: run supabase_migration_faq_manager.sql, supabase_migration_chat_panel.sql and supabase_migration_helpdesk.sql first. Nothing was changed.';
  end if;
  if to_regclass('public.scholars') is null or to_regclass('public.scholar_notifications') is null or to_regclass('public.notifications') is null then
    raise exception 'STOPPED: a table this file needs (scholars, scholar_notifications or notifications) was not found. Nothing was changed. Please tell the developer.';
  end if;
end $$;

-- ── 1. Tables (reachable only through the functions below) ──
create table if not exists public.helpdesk_groups (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('group', 'individual')),
  title       text not null default '' check (char_length(title) <= 120),
  created_by  uuid not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  filter      jsonb not null default '{}'::jsonb,                 -- the filters used to pick the scholars (a record of how the group was chosen)
  filter_text text not null default '' check (char_length(filter_text) <= 600),
  state       text not null default 'open' check (state in ('open', 'closed')),
  closed_at   timestamptz,
  closed_by   uuid
);
create index if not exists helpdesk_groups_updated_idx on public.helpdesk_groups (updated_at desc);
create index if not exists helpdesk_groups_creator_idx on public.helpdesk_groups (created_by, created_at);

create table if not exists public.helpdesk_group_members (
  group_id          uuid not null references public.helpdesk_groups(id) on delete cascade,
  scholar_id_number text not null,
  joined_at         timestamptz not null default now(),
  left_at           timestamptz,
  removed_by        uuid,                                         -- set when staff removed the scholar (null when the scholar left)
  last_read_seq     bigint not null default 0,
  primary key (group_id, scholar_id_number)
);
create index if not exists helpdesk_group_members_scholar_idx on public.helpdesk_group_members (scholar_id_number) where left_at is null;

create table if not exists public.helpdesk_group_messages (
  id                uuid primary key default gen_random_uuid(),
  group_id          uuid not null references public.helpdesk_groups(id) on delete cascade,
  seq               bigint generated always as identity,
  sender            text not null check (sender in ('staff', 'scholar', 'system')),
  scholar_id_number text,
  staff_id          uuid,
  body              text not null default '' check (char_length(body) <= 2000),
  created_at        timestamptz not null default now(),
  hidden_at         timestamptz,
  hidden_by         uuid
);
create index if not exists helpdesk_group_messages_group_idx on public.helpdesk_group_messages (group_id, seq);

alter table public.helpdesk_groups enable row level security;
alter table public.helpdesk_group_members enable row level security;
alter table public.helpdesk_group_messages enable row level security;
revoke all on public.helpdesk_groups, public.helpdesk_group_members, public.helpdesk_group_messages from public, anon, authenticated;

-- ── 2. Helpers (not callable from the website) ──
-- "Ana C.": what other scholars see of a scholar.
create or replace function public._hdg_short(p_first text, p_last text)
returns text language sql immutable set search_path = public as $$
  select btrim(coalesce(p_first, '')) || case when btrim(coalesce(p_last, '')) <> '' then ' ' || upper(left(btrim(p_last), 1)) || '.' else '' end;
$$;
revoke all on function public._hdg_short(text, text) from public, anon, authenticated;

-- A search word made safe for ILIKE (% and _ are only text). p_strip = true: , . ( ) become spaces, the way the Scholars Information screen treats the name, father and mother search.
create or replace function public._hdg_like(p text, p_strip boolean default false)
returns text language sql immutable set search_path = public as $$
  select '%' || replace(replace(replace(case when p_strip then translate(btrim(coalesce(p, '')), ',.()', '    ') else btrim(coalesce(p, '')) end, '\', '\\'), '%', '\%'), '_', '\_') || '%';
$$;
revoke all on function public._hdg_like(text, boolean) from public, anon, authenticated;

-- The scholars that match the filters of Scholar Management Tools > Scholars Information (all filters together, the same meaning).
-- A "Removed" scholar is never included. Filter keys: name, barangay, course, school, yearLevel, status, fatherName, motherName, contactEmail, ageMin, ageMax, emptyFields.
create or replace function public._hdg_scholars(p jsonb)
returns table (scholar_id_number text, first_name text, last_name text)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'Asia/Manila')::date;
  v_name text := nullif(btrim(coalesce(p->>'name', '')), '');
  v_barangay text := nullif(btrim(coalesce(p->>'barangay', '')), '');
  v_course text := nullif(btrim(coalesce(p->>'course', '')), '');
  v_school text := nullif(btrim(coalesce(p->>'school', '')), '');
  v_year text := nullif(btrim(coalesce(p->>'yearLevel', '')), '');
  v_status text := nullif(btrim(coalesce(p->>'status', '')), '');
  v_father text := nullif(btrim(coalesce(p->>'fatherName', '')), '');
  v_mother text := nullif(btrim(coalesce(p->>'motherName', '')), '');
  v_email text := nullif(btrim(coalesce(p->>'contactEmail', '')), '');
  v_age_min integer := case when (p->>'ageMin') ~ '^\d{1,3}$' then (p->>'ageMin')::integer end;
  v_age_max integer := case when (p->>'ageMax') ~ '^\d{1,3}$' then (p->>'ageMax')::integer end;
  v_empty text[] := case when jsonb_typeof(p->'emptyFields') = 'array' then array(select jsonb_array_elements_text(p->'emptyFields')) else null end;
begin
  return query
  select s.scholar_id_number, s.first_name, s.last_name
  from public.scholars s
  where s.status <> 'Removed'
    and (v_status is null or s.status = v_status)
    and (v_name is null or s.first_name ilike public._hdg_like(v_name, true) or s.last_name ilike public._hdg_like(v_name, true) or coalesce(s.middle_name, '') ilike public._hdg_like(v_name, true))
    and (v_barangay is null or s.barangay = v_barangay)
    and (v_course is null or coalesce(s.course, '') ilike public._hdg_like(v_course))
    and (v_school is null or coalesce(s.school, '') ilike public._hdg_like(v_school))
    and (v_year is null or s.year_level = v_year)
    and (v_father is null or coalesce(s.father_first_name, '') ilike public._hdg_like(v_father, true) or coalesce(s.father_middle_initial, '') ilike public._hdg_like(v_father, true) or coalesce(s.father_last_name, '') ilike public._hdg_like(v_father, true))
    and (v_mother is null or coalesce(s.mother_first_name, '') ilike public._hdg_like(v_mother, true) or coalesce(s.mother_middle_initial, '') ilike public._hdg_like(v_mother, true) or coalesce(s.mother_last_name, '') ilike public._hdg_like(v_mother, true))
    and (v_email is null or coalesce(s.contact_email, '') ilike public._hdg_like(v_email))
    and (v_age_min is null or s.birthday <= (v_today - make_interval(years => v_age_min))::date)
    and (v_age_max is null or s.birthday > (v_today - make_interval(years => v_age_max + 1))::date)
    and (v_empty is null or cardinality(v_empty) = 0 or exists (
          select 1 from unnest(v_empty) k where case k
            when 'yearLevel' then coalesce(s.year_level, '') = ''
            when 'school' then coalesce(s.school, '') = ''
            when 'barangay' then coalesce(s.barangay, '') = ''
            when 'course' then coalesce(s.course, '') = ''
            when 'civilStatus' then coalesce(s.civil_status, '') = ''
            when 'contactNo' then coalesce(s.contact_no, '') = ''
            else false end))
  order by s.last_name, s.first_name, s.scholar_id_number;
end;
$$;
revoke all on function public._hdg_scholars(jsonb) from public, anon, authenticated;

-- Adds a message to a thread.
create or replace function public._hdg_add(p_group uuid, p_sender text, p_scholar text, p_staff uuid, p_body text)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_seq bigint;
begin
  insert into public.helpdesk_group_messages (group_id, sender, scholar_id_number, staff_id, body)
  values (p_group, p_sender, p_scholar, p_staff, left(coalesce(p_body, ''), 2000)) returning seq into v_seq;
  update public.helpdesk_groups set updated_at = now() where id = p_group;
  return v_seq;
end;
$$;
revoke all on function public._hdg_add(uuid, text, text, uuid, text) from public, anon, authenticated;

-- A bell notice for a scholar (one unread at a time within 10 minutes, so a busy thread does not fill the bell).
create or replace function public._hdg_notify(p_scholar text, p_body text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.scholar_notifications n where n.scholar_id_number = p_scholar and n.kind = 'helpdesk' and n.read_at is null and n.created_at > now() - interval '10 minutes') then return; end if;
  insert into public.scholar_notifications (scholar_id_number, kind, title, body) values (p_scholar, 'helpdesk', 'CEDO Helpdesk', p_body);
end;
$$;
revoke all on function public._hdg_notify(text, text) from public, anon, authenticated;

-- Tells every scholar who is in the thread (except one person, if given).
create or replace function public._hdg_notify_members(p_group uuid, p_except text, p_body text)
returns void language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select m.scholar_id_number from public.helpdesk_group_members m where m.group_id = p_group and m.left_at is null and m.scholar_id_number is distinct from p_except loop
    perform public._hdg_notify(r.scholar_id_number, p_body);
  end loop;
end;
$$;
revoke all on function public._hdg_notify_members(uuid, text, text) from public, anon, authenticated;

-- A staff member's own notice when a scholar writes in the thread they started (one unread per thread at a time).
create or replace function public._hdg_notify_starter(p_group uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_by uuid;
begin
  select g.created_by into v_by from public.helpdesk_groups g where g.id = p_group;
  if v_by is null or not exists (select 1 from public.users u where u.id = v_by) then return; end if;
  if exists (select 1 from public.notifications n where n.type = 'helpdesk' and n.user_id = v_by and n.reference_id = p_group::text and n.read = false) then return; end if;
  insert into public.notifications (id, type, user_id, user_name, title, message, "timestamp", read, reference_id)
  values (gen_random_uuid(), 'helpdesk', v_by, '', 'Scholars replied', 'A scholar wrote in a chat you started. Open the Scholar Helpdesk, Staff chats.', now(), false, p_group::text);
end;
$$;
revoke all on function public._hdg_notify_starter(uuid) from public, anon, authenticated;

-- ── 3. Staff: start chats ──
-- Who and how many match the filters (nothing is created). At most 5 sample names, first name and the first letter of the surname.
create or replace function public.hd_group_preview(p_filter jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_n integer; v_sample jsonb;
begin
  perform public._hd_need_full();
  select count(*) into v_n from public._hdg_scholars(coalesce(p_filter, '{}'::jsonb));
  select coalesce(jsonb_agg(public._hdg_short(x.first_name, x.last_name)), '[]'::jsonb) into v_sample
  from (select * from public._hdg_scholars(coalesce(p_filter, '{}'::jsonb)) limit 5) x;
  return jsonb_build_object('count', v_n, 'sample', v_sample, 'max', 500,
    'groups_left_today', greatest(0, 3 - (select count(*) from public.helpdesk_groups g where g.created_by = auth.uid() and g.kind = 'group' and (g.created_at at time zone 'Asia/Manila')::date = (now() at time zone 'Asia/Manila')::date)));
end;
$$;
revoke all on function public.hd_group_preview(jsonb) from public, anon;
grant execute on function public.hd_group_preview(jsonb) to authenticated;

-- Finds a scholar to write to: by Scholar ID or name (at most 10).
create or replace function public.hd_scholar_find(p_q text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v text := btrim(coalesce(p_q, ''));
begin
  perform public._hd_need_full();
  if char_length(v) < 2 then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('scholar_id_number', x.scholar_id_number, 'name', btrim(x.first_name || ' ' || x.last_name), 'school', coalesce(x.school, ''), 'year_level', coalesce(x.year_level, ''), 'status', x.status))
    from (select s.* from public.scholars s
          where s.status <> 'Removed' and (s.scholar_id_number ilike public._hdg_like(v) or s.first_name ilike public._hdg_like(v) or s.last_name ilike public._hdg_like(v) or (s.first_name || ' ' || s.last_name) ilike public._hdg_like(v))
          order by s.last_name, s.first_name limit 10) x), '[]'::jsonb);
end;
$$;
revoke all on function public.hd_scholar_find(text) from public, anon;
grant execute on function public.hd_scholar_find(text) to authenticated;

-- Starts a GROUP chat: the scholars that match p_filter, one first message. Returns the new thread's id.
create or replace function public.hd_group_create(p_title text, p_filter jsonb, p_filter_text text, p_text text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := auth.uid();
  v_title text := btrim(coalesce(p_title, ''));
  v_text text := btrim(coalesce(p_text, ''));
  v_n integer;
  v_id uuid;
begin
  perform public._hd_need_full();
  if char_length(v_title) < 3 or char_length(v_title) > 120 then raise exception 'Give the group a name of 3 to 120 letters.'; end if;
  if v_text = '' then raise exception 'Write the first message.'; end if;
  if char_length(v_text) > 2000 then raise exception 'The message is too long (2000 letters at most).'; end if;
  if (select count(*) from public.helpdesk_groups g where g.created_by = v_me and g.kind = 'group' and (g.created_at at time zone 'Asia/Manila')::date = (now() at time zone 'Asia/Manila')::date) >= 3 then
    raise exception 'You have already started 3 group chats today. Try again tomorrow.';
  end if;
  select count(*) into v_n from public._hdg_scholars(coalesce(p_filter, '{}'::jsonb));
  if v_n = 0 then raise exception 'No scholar matches these filters.'; end if;
  if v_n > 500 then raise exception 'These filters match % scholars. A group can have 500 at most: narrow the filters.', v_n; end if;

  insert into public.helpdesk_groups (kind, title, created_by, filter, filter_text)
  values ('group', v_title, v_me, coalesce(p_filter, '{}'::jsonb), left(coalesce(p_filter_text, ''), 600)) returning id into v_id;
  insert into public.helpdesk_group_members (group_id, scholar_id_number)
  select v_id, x.scholar_id_number from public._hdg_scholars(coalesce(p_filter, '{}'::jsonb)) x;
  perform public._hdg_add(v_id, 'system', null, v_me, 'group_created');
  perform public._hdg_add(v_id, 'staff', null, v_me, v_text);
  perform public._hdg_notify_members(v_id, null, 'CEDO staff started a group chat with you. Open the portal and tap the chat button to read it.');
  return v_id;
end;
$$;
revoke all on function public.hd_group_create(text, jsonb, text, text) from public, anon;
grant execute on function public.hd_group_create(text, jsonb, text, text) to authenticated;

-- Starts (or continues) an INDIVIDUAL chat with one scholar. If an open one from staff already exists for that scholar, the message goes there.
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

-- ── 4. Staff: the list and one thread ──
create or replace function public.hd_groups(p_state text default 'open')
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._hd_need_full();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', g.id, 'kind', g.kind, 'state', g.state, 'created_at', g.created_at, 'updated_at', g.updated_at,
      'title', case when g.kind = 'individual' then coalesce((select btrim(s.first_name || ' ' || s.last_name) from public.helpdesk_group_members m join public.scholars s on s.scholar_id_number = m.scholar_id_number where m.group_id = g.id order by m.joined_at limit 1), 'Scholar') else g.title end,
      'created_by_name', public._hd_name(g.created_by),
      'members', (select count(*) from public.helpdesk_group_members m where m.group_id = g.id and m.left_at is null),
      'messages', (select count(*) from public.helpdesk_group_messages x where x.group_id = g.id and x.sender <> 'system'),
      'replies', (select count(*) from public.helpdesk_group_messages x where x.group_id = g.id and x.sender = 'scholar'),
      'last_sender', (select x.sender from public.helpdesk_group_messages x where x.group_id = g.id and x.sender <> 'system' order by x.seq desc limit 1),
      'last_body', coalesce((select left(x.body, 90) from public.helpdesk_group_messages x where x.group_id = g.id and x.sender <> 'system' and x.hidden_at is null order by x.seq desc limit 1), '')
    ) order by g.updated_at desc)
    from (select * from public.helpdesk_groups where p_state = 'all' or state = case when p_state = 'closed' then 'closed' else 'open' end order by updated_at desc limit 100) g
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.hd_groups(text) from public, anon;
grant execute on function public.hd_groups(text) to authenticated;

create or replace function public._hdg_staff_messages(p_group uuid, p_after bigint)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', x.id, 'seq', x.seq, 'sender', x.sender, 'created_at', x.created_at, 'body', x.body, 'hidden', x.hidden_at is not null,
    'name', case when x.sender = 'staff' then public._hd_name(x.staff_id)
                 when x.sender = 'scholar' then coalesce((select btrim(s.first_name || ' ' || s.last_name) from public.scholars s where s.scholar_id_number = x.scholar_id_number), 'Scholar') else '' end,
    'scholar_id_number', coalesce(x.scholar_id_number, '')) order by x.seq), '[]'::jsonb)
  from (select * from public.helpdesk_group_messages m where m.group_id = p_group and m.seq > coalesce(p_after, 0) order by m.seq desc limit 300) x;   -- the newest 300
$$;
revoke all on function public._hdg_staff_messages(uuid, bigint) from public, anon, authenticated;

create or replace function public.hd_group_open(p_group uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare g public.helpdesk_groups;
begin
  perform public._hd_need_full();
  select * into g from public.helpdesk_groups where id = p_group;
  if not found then raise exception 'That chat was not found.'; end if;
  return jsonb_build_object(
    'group', jsonb_build_object('id', g.id, 'kind', g.kind, 'state', g.state, 'title', g.title, 'created_at', g.created_at, 'created_by_name', public._hd_name(g.created_by), 'filter_text', g.filter_text),
    'members', coalesce((select jsonb_agg(jsonb_build_object('scholar_id_number', m.scholar_id_number, 'name', btrim(s.first_name || ' ' || s.last_name), 'active', m.left_at is null, 'removed_by_staff', m.removed_by is not null)
                                          order by s.last_name, s.first_name)
                         from public.helpdesk_group_members m join public.scholars s on s.scholar_id_number = m.scholar_id_number where m.group_id = g.id), '[]'::jsonb),
    'messages', public._hdg_staff_messages(g.id, 0));
end;
$$;
revoke all on function public.hd_group_open(uuid) from public, anon;
grant execute on function public.hd_group_open(uuid) to authenticated;

create or replace function public.hd_group_poll(p_group uuid, p_after bigint)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._hd_need_full();
  if not exists (select 1 from public.helpdesk_groups where id = p_group) then raise exception 'That chat was not found.'; end if;
  return jsonb_build_object('state', (select state from public.helpdesk_groups where id = p_group), 'messages', public._hdg_staff_messages(p_group, p_after));
end;
$$;
revoke all on function public.hd_group_poll(uuid, bigint) from public, anon;
grant execute on function public.hd_group_poll(uuid, bigint) to authenticated;

-- ── 5. Staff: write and moderate ──
create or replace function public.hd_group_say(p_group uuid, p_text text)
returns void language plpgsql security definer set search_path = public as $$
declare g public.helpdesk_groups; v_text text := btrim(coalesce(p_text, ''));
begin
  perform public._hd_need_full();
  select * into g from public.helpdesk_groups where id = p_group;
  if not found then raise exception 'That chat was not found.'; end if;
  if g.state = 'closed' then raise exception 'This chat is closed. Re-open it to write.'; end if;
  if v_text = '' then raise exception 'Write a message first.'; end if;
  if char_length(v_text) > 2000 then raise exception 'The message is too long (2000 letters at most).'; end if;
  perform public._hdg_add(p_group, 'staff', null, auth.uid(), v_text);
  perform public._hdg_notify_members(p_group, null, 'CEDO staff wrote in your chat. Open the portal and tap the chat button to read it.');
end;
$$;
revoke all on function public.hd_group_say(uuid, text) from public, anon;
grant execute on function public.hd_group_say(uuid, text) to authenticated;

-- Hides (or shows again) one message: scholars then see "removed by staff". Nothing is deleted.
create or replace function public.hd_group_hide(p_message uuid, p_hide boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._hd_need_full();
  update public.helpdesk_group_messages set hidden_at = case when p_hide then now() else null end, hidden_by = case when p_hide then auth.uid() else null end
   where id = p_message and sender <> 'system';
  if not found then raise exception 'That message was not found.'; end if;
end;
$$;
revoke all on function public.hd_group_hide(uuid, boolean) from public, anon;
grant execute on function public.hd_group_hide(uuid, boolean) to authenticated;

create or replace function public.hd_group_remove_member(p_group uuid, p_scholar text)
returns void language plpgsql security definer set search_path = public as $$
declare g public.helpdesk_groups; v_name text;
begin
  perform public._hd_need_full();
  select * into g from public.helpdesk_groups where id = p_group;
  if not found then raise exception 'That chat was not found.'; end if;
  if g.kind <> 'group' then raise exception 'Only a group has members to remove. Close an individual chat instead.'; end if;
  update public.helpdesk_group_members set left_at = now(), removed_by = auth.uid() where group_id = p_group and scholar_id_number = p_scholar and left_at is null;
  if not found then raise exception 'That scholar is not in the group.'; end if;
  select public._hdg_short(s.first_name, s.last_name) into v_name from public.scholars s where s.scholar_id_number = p_scholar;
  perform public._hdg_add(p_group, 'system', null, auth.uid(), 'removed:' || coalesce(v_name, ''));
end;
$$;
revoke all on function public.hd_group_remove_member(uuid, text) from public, anon;
grant execute on function public.hd_group_remove_member(uuid, text) to authenticated;

create or replace function public.hd_group_close(p_group uuid, p_closed boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._hd_need_full();
  update public.helpdesk_groups set state = case when p_closed then 'closed' else 'open' end, closed_at = case when p_closed then now() else null end, closed_by = case when p_closed then auth.uid() else null end, updated_at = now() where id = p_group;
  if not found then raise exception 'That chat was not found.'; end if;
  perform public._hdg_add(p_group, 'system', null, auth.uid(), case when p_closed then 'closed' else 'reopened' end);
end;
$$;
revoke all on function public.hd_group_close(uuid, boolean) from public, anon;
grant execute on function public.hd_group_close(uuid, boolean) to authenticated;

-- ── 6. The scholar's side ──
-- What a scholar sees of a message: staff by name, other scholars as "Ana C.", their own as "mine". A hidden message shows no words.
create or replace function public._hdg_scholar_messages(p_group uuid, p_me text, p_after bigint)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', x.id, 'seq', x.seq, 'sender', x.sender, 'created_at', x.created_at, 'hidden', x.hidden_at is not null,
    'body', case when x.hidden_at is not null then '' else x.body end,
    'mine', x.sender = 'scholar' and x.scholar_id_number = p_me,
    'name', case when x.sender = 'staff' then public._hd_name(x.staff_id)
                 when x.sender = 'scholar' then coalesce((select public._hdg_short(s.first_name, s.last_name) from public.scholars s where s.scholar_id_number = x.scholar_id_number), 'Scholar') else '' end) order by x.seq), '[]'::jsonb)
  from (select * from public.helpdesk_group_messages m where m.group_id = p_group and m.seq > coalesce(p_after, 0) order by m.seq limit 200) x;
$$;
revoke all on function public._hdg_scholar_messages(uuid, text, bigint) from public, anon, authenticated;

create or replace function public.chat_groups()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_me text := public._chat_scholar();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', g.id, 'kind', g.kind, 'state', g.state, 'updated_at', g.updated_at, 'title', g.title,
      'members', (select count(*) from public.helpdesk_group_members x where x.group_id = g.id and x.left_at is null),
      'unread', exists (select 1 from public.helpdesk_group_messages x where x.group_id = g.id and x.seq > m.last_read_seq and x.sender <> 'system' and x.hidden_at is null and not (x.sender = 'scholar' and x.scholar_id_number = v_me)),
      'preview', coalesce((select left(x.body, 80) from public.helpdesk_group_messages x where x.group_id = g.id and x.sender <> 'system' and x.hidden_at is null order by x.seq desc limit 1), '')
    ) order by g.updated_at desc)
    from public.helpdesk_group_members m join public.helpdesk_groups g on g.id = m.group_id
    where m.scholar_id_number = v_me and m.left_at is null
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.chat_groups() from public, anon;
grant execute on function public.chat_groups() to authenticated;

create or replace function public.chat_group_unread()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_me text := public._chat_scholar(); v_n integer; v_id uuid;
begin
  select count(*), (array_agg(g.id order by g.updated_at desc))[1] into v_n, v_id
  from public.helpdesk_group_members m join public.helpdesk_groups g on g.id = m.group_id
  where m.scholar_id_number = v_me and m.left_at is null
    and exists (select 1 from public.helpdesk_group_messages x where x.group_id = g.id and x.seq > m.last_read_seq and x.sender <> 'system' and x.hidden_at is null and not (x.sender = 'scholar' and x.scholar_id_number = v_me));
  return jsonb_build_object('count', coalesce(v_n, 0), 'group_id', v_id);
end;
$$;
revoke all on function public.chat_group_unread() from public, anon;
grant execute on function public.chat_group_unread() to authenticated;

-- Opens a thread (the scholar must be in it): the last 200 messages. Reading marks them as read.
create or replace function public.chat_group_open(p_group uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_me text := public._chat_scholar();
  g public.helpdesk_groups;
  v_msgs jsonb;
  v_max bigint;
begin
  if not exists (select 1 from public.helpdesk_group_members m where m.group_id = p_group and m.scholar_id_number = v_me and m.left_at is null) then raise exception 'That chat was not found.'; end if;
  select * into g from public.helpdesk_groups where id = p_group;
  v_msgs := public._hdg_scholar_messages(g.id, v_me, greatest(0, (select coalesce(max(seq), 0) from public.helpdesk_group_messages where group_id = g.id) - 200));
  select coalesce(max(seq), 0) into v_max from public.helpdesk_group_messages where group_id = g.id;
  update public.helpdesk_group_members set last_read_seq = v_max where group_id = g.id and scholar_id_number = v_me;
  return jsonb_build_object(
    'group', jsonb_build_object('id', g.id, 'kind', g.kind, 'state', g.state, 'title', g.title, 'members', (select count(*) from public.helpdesk_group_members x where x.group_id = g.id and x.left_at is null)),
    'messages', v_msgs);
end;
$$;
revoke all on function public.chat_group_open(uuid) from public, anon;
grant execute on function public.chat_group_open(uuid) to authenticated;

create or replace function public.chat_group_poll(p_group uuid, p_after bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_me text := public._chat_scholar(); v_msgs jsonb; v_max bigint;
begin
  if not exists (select 1 from public.helpdesk_group_members m where m.group_id = p_group and m.scholar_id_number = v_me and m.left_at is null) then raise exception 'That chat was not found.'; end if;
  v_msgs := public._hdg_scholar_messages(p_group, v_me, p_after);
  select coalesce(max(seq), 0) into v_max from public.helpdesk_group_messages where group_id = p_group;
  update public.helpdesk_group_members set last_read_seq = greatest(last_read_seq, v_max) where group_id = p_group and scholar_id_number = v_me;
  return jsonb_build_object('state', (select state from public.helpdesk_groups where id = p_group), 'messages', v_msgs,
    'members', (select count(*) from public.helpdesk_group_members x where x.group_id = p_group and x.left_at is null));
end;
$$;
revoke all on function public.chat_group_poll(uuid, bigint) from public, anon;
grant execute on function public.chat_group_poll(uuid, bigint) to authenticated;

create or replace function public.chat_group_send(p_group uuid, p_text text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_me text := public._chat_scholar(); g public.helpdesk_groups; v_text text := btrim(coalesce(p_text, '')); v_seq bigint;
begin
  if not exists (select 1 from public.helpdesk_group_members m where m.group_id = p_group and m.scholar_id_number = v_me and m.left_at is null) then raise exception 'That chat was not found.'; end if;
  select * into g from public.helpdesk_groups where id = p_group;
  if g.state = 'closed' then raise exception 'This chat is closed.'; end if;
  if v_text = '' then raise exception 'Write a message first.'; end if;
  if char_length(v_text) > 500 then raise exception 'The message is too long (500 letters at most).'; end if;
  if (select count(*) from public.helpdesk_group_messages x where x.group_id = p_group and x.scholar_id_number = v_me and x.created_at > now() - interval '1 minute') >= 10 then
    raise exception 'You are sending messages too fast. Please wait a moment.';
  end if;
  if (select count(*) from public.helpdesk_group_messages x where x.group_id = p_group and x.scholar_id_number = v_me and x.created_at > now() - interval '1 day') >= 200 then
    raise exception 'You have reached the limit of messages for today in this chat.';
  end if;
  v_seq := public._hdg_add(p_group, 'scholar', v_me, null, v_text);
  update public.helpdesk_group_members set last_read_seq = greatest(last_read_seq, v_seq) where group_id = p_group and scholar_id_number = v_me;
  perform public._hdg_notify_starter(p_group);
  return jsonb_build_object('messages', public._hdg_scholar_messages(p_group, v_me, v_seq - 1));
end;
$$;
revoke all on function public.chat_group_send(uuid, text) from public, anon;
grant execute on function public.chat_group_send(uuid, text) to authenticated;

create or replace function public.chat_group_leave(p_group uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_me text := public._chat_scholar(); v_name text;
begin
  update public.helpdesk_group_members set left_at = now() where group_id = p_group and scholar_id_number = v_me and left_at is null;
  if not found then raise exception 'That chat was not found.'; end if;
  select public._hdg_short(s.first_name, s.last_name) into v_name from public.scholars s where s.scholar_id_number = v_me;
  perform public._hdg_add(p_group, 'system', null, null, 'left:' || coalesce(v_name, ''));
end;
$$;
revoke all on function public.chat_group_leave(uuid) from public, anon;
grant execute on function public.chat_group_leave(uuid) to authenticated;

-- ── 7. Clean-up: closed threads are erased after the chat retention months of the FAQ Manager's Settings ──
create or replace function public.helpdesk_group_purge_old()
returns integer language plpgsql security definer set search_path = public as $$
declare v_months integer; v_n integer;
begin
  select retention_months into v_months from public.faq_settings limit 1;
  if v_months is null then return 0; end if;
  with gone as (delete from public.helpdesk_groups g where g.state = 'closed' and g.closed_at < now() - make_interval(months => v_months) returning 1)
  select count(*) into v_n from gone;
  return v_n;
end;
$$;
revoke all on function public.helpdesk_group_purge_old() from public, anon;
grant execute on function public.helpdesk_group_purge_old() to authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(j.jobid) from cron.job j where j.jobname = 'helpdesk-group-purge-old';
    perform cron.schedule('helpdesk-group-purge-old', '40 19 * * *', 'select public.helpdesk_group_purge_old()');      -- 03:40 in the Philippines
  end if;
end $$;

notify pgrst, 'reload schema';
commit;
