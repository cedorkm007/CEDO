-- ─────────────────────────────────────────────────────────────
-- bridging_phase2_setup.sql
-- KAGAY-ANON BRIDGING APPLICATION, PHASE 2: the administrator side.
-- RUN THIS IN THE BRIDGING SUPABASE PROJECT ONLY, after bridging_phase1_setup.sql. Safe to run twice. Undo: undo_bridging_phase2_setup.sql
--
--   * Administrators (CEDO staff confirmed by the server function "bridging-admin"), and a log of what they do.
--   * People and their requests, teacher approval, schools, privacy settings, announcements.
--   * Question bank with versions (editing never changes earlier answers), bulk upload, quest sets and tests with open and close dates.
--   * A place for question pictures.
-- Every administrator function checks the administrator's sign-in. Students and teachers cannot read the question bank at all.
-- ─────────────────────────────────────────────────────────────

begin;

do $$ begin
  if to_regclass('public.scholars') is not null or to_regclass('public.school_accounts') is not null then
    raise exception 'STOPPED, nothing changed: this is your MAIN CEDO database. Run this file in the Bridging project.';
  end if;
  if to_regclass('public.bridging_profiles') is null then raise exception 'STOPPED, nothing changed: run bridging_phase1_setup.sql first.'; end if;
end $$;

-- ═══ 1. Administrators and the log ═══════════════════════════
create table if not exists public.bridging_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  staff_id uuid not null unique,                     -- the staff account on the main CEDO website
  username text not null,
  display_name text not null,
  verified_until timestamptz not null,               -- after this the person signs in again (and the tag is checked again)
  last_sign_in timestamptz not null default now()
);

create table if not exists public.bridging_audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  admin_name text not null,
  action text not null,
  target text not null default '',
  details jsonb not null default '{}'::jsonb
);

alter table public.bridging_profiles add column if not exists must_change_password boolean not null default false;

create or replace function public.bridging_is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.bridging_admins a where a.user_id = auth.uid() and a.verified_until > now());
$$;

create or replace function public._bridging_require_admin()
returns public.bridging_admins language plpgsql stable security definer set search_path = public as $$
declare v public.bridging_admins%rowtype;
begin
  select * into v from public.bridging_admins a where a.user_id = auth.uid() and a.verified_until > now();
  if not found then raise exception 'Your administrator sign-in has expired. Please sign in again.'; end if;
  return v;
end; $$;

create or replace function public._bridging_log(p_action text, p_target text default '', p_details jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.bridging_audit_log (admin_name, action, target, details)
  values (coalesce((select a.display_name from public.bridging_admins a where a.user_id = auth.uid()), 'System'), p_action, coalesce(p_target, ''), coalesce(p_details, '{}'::jsonb));
$$;

-- Called only by the server function, after it has checked the staff account and its bridging_admin tag on the main website.
create or replace function public.bridging_admin_session_open(p_user uuid, p_staff uuid, p_username text, p_name text)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.bridging_admins (user_id, staff_id, username, display_name, verified_until, last_sign_in)
  values (p_user, p_staff, p_username, p_name, now() + interval '8 hours', now())
  on conflict (staff_id) do update set user_id = excluded.user_id, username = excluded.username, display_name = excluded.display_name, verified_until = excluded.verified_until, last_sign_in = now();
  insert into public.bridging_audit_log (admin_name, action, target) values (p_name, 'signed in', p_username);
end; $$;

-- Also only for the server function: the sign-in account already made for a staff member, if any.
create or replace function public.bridging_admin_account(p_email text)
returns uuid language sql stable security definer set search_path = public as $$
  select u.id from auth.users u where lower(u.email) = lower(p_email) and u.email like 'staff-%@bridging.cedo.local';
$$;

create or replace function public.bridging_admin_me()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', a.display_name, 'username', a.username, 'until', a.verified_until)
  from public.bridging_admins a where a.user_id = auth.uid() and a.verified_until > now();
$$;

-- ═══ 2. Overview, people, requests ═══════════════════════════
create or replace function public.bridging_admin_overview()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._bridging_require_admin();
  return jsonb_build_object(
    'students', (select count(*) from public.bridging_profiles where role = 'student' and status = 'active'),
    'teachers', (select count(*) from public.bridging_profiles where role = 'teacher' and status = 'active'),
    'pendingTeachers', (select count(*) from public.bridging_profiles where role = 'teacher' and status = 'pending'),
    'requests', (select count(*) from public.bridging_requests where status = 'open'),
    'schools', (select count(*) from public.bridging_schools where is_active),
    'publishedQuestions', (select count(*) from public.bridging_questions where archived_at is null and status = 'published'),
    'draftQuestions', (select count(*) from public.bridging_questions where archived_at is null and status = 'draft'),
    'sets', (select count(*) from public.bridging_sets));
end; $$;

create or replace function public.bridging_admin_people(p_role text, p_search text default '', p_school uuid default null, p_level text default null,
  p_status text default null, p_teacher uuid default null, p_limit integer default 50, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_q text := lower(btrim(coalesce(p_search, ''))); v_total integer; v_rows jsonb;
begin
  perform public._bridging_require_admin();
  with picked as (
    select p.* from public.bridging_profiles p
    where p.role = p_role
      and (v_q = '' or lower(p.last_name || ', ' || p.first_name) like '%' || v_q || '%' or lower(p.first_name || ' ' || p.last_name) like '%' || v_q || '%' or lower(p.username) like '%' || v_q || '%')
      and (p_school is null or p.school_id = p_school)
      and (p_level is null or p.level = p_level or exists (select 1 from public.bridging_teacher_levels l where l.teacher_id = p.user_id and l.level = p_level))
      and (p_status is null or p.status = p_status)
      and (p_teacher is null or exists (select 1 from public.bridging_links k where k.student_id = p.user_id and k.teacher_id = p_teacher))
  ), page as (
    select * from picked order by lower(last_name), lower(first_name), user_id
    offset greatest(coalesce(p_offset, 0), 0) limit least(greatest(coalesce(p_limit, 50), 1), 1000)
  )
  select (select count(*) from picked),
    (select coalesce(jsonb_agg(jsonb_build_object(
      'userId', x.user_id, 'username', x.username, 'lastName', x.last_name, 'firstName', x.first_name, 'middleName', x.middle_name,
      'school', coalesce((select s.name from public.bridging_schools s where s.id = x.school_id), x.requested_school_name),
      'schoolListed', x.school_id is not null, 'level', x.level, 'status', x.status, 'createdAt', x.created_at,
      'contactEmail', x.contact_email, 'employeeId', x.employee_id, 'workEmail', x.work_email,
      'levels', (select coalesce(jsonb_agg(l.level order by l.level), '[]'::jsonb) from public.bridging_teacher_levels l where l.teacher_id = x.user_id),
      'subjects', (select coalesce(jsonb_agg(s.name order by s.sort_order), '[]'::jsonb) from public.bridging_teacher_subjects t join public.bridging_subjects s on s.key = t.subject_key where t.teacher_id = x.user_id),
      'teacher', (select coalesce(k.teacher_name, (select t.last_name || ', ' || t.first_name from public.bridging_profiles t where t.user_id = k.teacher_id)) from public.bridging_links k where k.student_id = x.user_id),
      'under18', (select c.under_18 from public.bridging_consents c where c.user_id = x.user_id order by c.notice_version desc limit 1)
    ) order by lower(x.last_name), lower(x.first_name), x.user_id), '[]'::jsonb) from page x)
  into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end; $$;

create or replace function public._bridging_person_label(p_user uuid)
returns text language sql stable security definer set search_path = public as $$
  select p.role || ' ' || p.username from public.bridging_profiles p where p.user_id = p_user;
$$;

create or replace function public.bridging_admin_decide_teacher(p_user uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._bridging_require_admin();
  update public.bridging_profiles set status = case when p_approve then 'active' else 'declined' end, updated_at = now()
    where user_id = p_user and role = 'teacher' and status in ('pending', 'declined');
  if not found then raise exception 'That teacher is not waiting for approval.'; end if;
  perform public._bridging_log(case when p_approve then 'approved teacher' else 'declined teacher' end, public._bridging_person_label(p_user));
end; $$;

create or replace function public.bridging_admin_set_active(p_user uuid, p_active boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._bridging_require_admin();
  update public.bridging_profiles set status = case when p_active then 'active' else 'deactivated' end, updated_at = now()
    where user_id = p_user and status = case when p_active then 'deactivated' else 'active' end;
  if not found then raise exception 'That account cannot be changed that way. Refresh the list.'; end if;
  perform public._bridging_log(case when p_active then 'reactivated account' else 'deactivated account' end, public._bridging_person_label(p_user));
end; $$;

create or replace function public.bridging_admin_requests()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._bridging_require_admin();
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'kind', r.kind, 'details', r.details, 'createdAt', r.created_at, 'userId', p.user_id, 'username', p.username,
      'name', p.last_name || ', ' || p.first_name, 'role', p.role, 'level', p.level,
      'school', coalesce((select s.name from public.bridging_schools s where s.id = p.school_id), p.requested_school_name)
    ) order by r.created_at), '[]'::jsonb)
    from public.bridging_requests r join public.bridging_profiles p on p.user_id = r.user_id where r.status = 'open');
end; $$;

-- Closes a request. approve = true applies it ('school_not_listed' and 'school_change' need the school). Deleting an account and resetting a password
-- are done by the server function "bridging-admin-actions", which closes the request itself.
create or replace function public.bridging_admin_handle_request(p_request uuid, p_approve boolean, p_school uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare r public.bridging_requests%rowtype; v public.bridging_profiles%rowtype; v_school uuid;
begin
  perform public._bridging_require_admin();
  select * into r from public.bridging_requests where id = p_request and status = 'open' for update;
  if not found then raise exception 'That request is no longer open.'; end if;
  select * into v from public.bridging_profiles where user_id = r.user_id;
  if p_approve then
    if r.kind not in ('school_not_listed', 'school_change') then raise exception 'Use the button for this kind of request.'; end if;
    v_school := coalesce(p_school, nullif(r.details ->> 'schoolId', '')::uuid);
    if v_school is null or not exists (select 1 from public.bridging_schools s where s.id = v_school and s.is_active) then raise exception 'Choose the school from the list first (add it under Schools if needed).'; end if;
    if v.role = 'student' and not public._bridging_level_fits(v.level, v_school) then raise exception 'That school does not offer this student''s level. Check the school''s levels under Schools.'; end if;
    update public.bridging_profiles set school_id = v_school, requested_school_name = null, updated_at = now() where user_id = r.user_id;
    -- a teacher from another school no longer applies
    delete from public.bridging_links k using public.bridging_profiles t where k.student_id = r.user_id and t.user_id = k.teacher_id and t.school_id is distinct from v_school;
  end if;
  update public.bridging_requests set status = case when p_approve then 'done' else 'cancelled' end, handled_at = now() where id = p_request;
  perform public._bridging_log(case when p_approve then 'approved request' else 'declined request' end, public._bridging_person_label(r.user_id), jsonb_build_object('kind', r.kind));
end; $$;

-- Used by the server function with the administrator's own sign-in, so the log shows who did it.
create or replace function public.bridging_admin_after_reset(p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._bridging_require_admin();
  update public.bridging_profiles set must_change_password = true, updated_at = now() where user_id = p_user;
  if not found then raise exception 'That account was not found.'; end if;
  update public.bridging_requests set status = 'done', handled_at = now() where user_id = p_user and kind = 'password_reset' and status = 'open';
  perform public._bridging_log('reset password', public._bridging_person_label(p_user));
end; $$;

-- Logged before the account is deleted: afterwards only the role, school and level remain in the log, no name.
create or replace function public.bridging_admin_before_delete(p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v public.bridging_profiles%rowtype;
begin
  perform public._bridging_require_admin();
  select * into v from public.bridging_profiles where user_id = p_user;
  if not found then raise exception 'That account was not found.'; end if;
  perform public._bridging_log('deleted account', v.role, jsonb_build_object('school', coalesce((select s.name from public.bridging_schools s where s.id = v.school_id), ''), 'level', v.level,
    'requested by them', case when exists (select 1 from public.bridging_requests r where r.user_id = p_user and r.kind = 'delete_account' and r.status = 'open') then 'yes' else 'no' end));
end; $$;

create or replace function public.bridging_password_changed()
returns void language sql security definer set search_path = public as $$
  update public.bridging_profiles set must_change_password = false, updated_at = now() where user_id = auth.uid();
$$;

-- bridging_me now also says whether a temporary password must be changed
create or replace function public.bridging_me()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v public.bridging_profiles%rowtype;
begin
  select * into v from public.bridging_profiles p where p.user_id = auth.uid();
  if not found then return null; end if;
  return jsonb_build_object(
    'role', v.role, 'status', v.status, 'username', v.username,
    'lastName', v.last_name, 'firstName', v.first_name, 'middleName', v.middle_name,
    'schoolId', v.school_id, 'schoolName', coalesce((select s.name from public.bridging_schools s where s.id = v.school_id), v.requested_school_name),
    'schoolListed', v.school_id is not null, 'level', v.level, 'contactEmail', v.contact_email,
    'levels', (select coalesce(jsonb_agg(l.level order by l.level), '[]'::jsonb) from public.bridging_teacher_levels l where l.teacher_id = v.user_id),
    'subjects', (select coalesce(jsonb_agg(s.subject_key order by s.subject_key), '[]'::jsonb) from public.bridging_teacher_subjects s where s.teacher_id = v.user_id),
    'teacher', (select jsonb_build_object('id', k.teacher_id, 'status', k.status,
                  'name', coalesce(k.teacher_name, (select t.last_name || ', ' || t.first_name from public.bridging_profiles t where t.user_id = k.teacher_id)))
                from public.bridging_links k where k.student_id = v.user_id),
    'openRequests', (select coalesce(jsonb_agg(r.kind), '[]'::jsonb) from public.bridging_requests r where r.user_id = v.user_id and r.status = 'open'),
    'needsConsent', not exists (select 1 from public.bridging_consents c where c.user_id = v.user_id and c.notice_version = public._bridging_latest_notice()),
    'mustChangePassword', v.must_change_password);
end; $$;

-- ═══ 3. Schools, privacy, announcements ══════════════════════
create or replace function public.bridging_admin_schools()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._bridging_require_admin();
  return (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'jhs', s.offers_jhs, 'shs', s.offers_shs, 'college', s.offers_college, 'als', s.offers_als, 'active', s.is_active,
      'people', (select count(*) from public.bridging_profiles p where p.school_id = s.id)) order by lower(s.name)), '[]'::jsonb) from public.bridging_schools s);
end; $$;

create or replace function public.bridging_admin_save_school(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid; v_name text := public._bridging_text(p ->> 'name', 'school name', 160);
  v_jhs boolean := coalesce((p ->> 'jhs')::boolean, false); v_shs boolean := coalesce((p ->> 'shs')::boolean, false);
  v_college boolean := coalesce((p ->> 'college')::boolean, false); v_als boolean := coalesce((p ->> 'als')::boolean, false);
begin
  perform public._bridging_require_admin();
  if not (v_jhs or v_shs or v_college or v_als) then raise exception 'Tick at least one level the school offers.'; end if;
  if exists (select 1 from public.bridging_schools s where lower(btrim(s.name)) = lower(v_name) and s.id is distinct from v_id) then raise exception 'A school with that name is already in the list.'; end if;
  if v_id is null then
    insert into public.bridging_schools (name, offers_jhs, offers_shs, offers_college, offers_als) values (v_name, v_jhs, v_shs, v_college, v_als) returning id into v_id;
    perform public._bridging_log('added school', v_name);
  else
    update public.bridging_schools set name = v_name, offers_jhs = v_jhs, offers_shs = v_shs, offers_college = v_college, offers_als = v_als,
      is_active = coalesce((p ->> 'active')::boolean, is_active) where id = v_id;
    if not found then raise exception 'That school was not found.'; end if;
    perform public._bridging_log('changed school', v_name);
  end if;
  return v_id;
end; $$;

create or replace function public.bridging_admin_privacy()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._bridging_require_admin();
  return jsonb_build_object(
    'settings', (select jsonb_build_object('dpoName', dpo_name, 'dpoEmail', dpo_email, 'retention', retention_text, 'under18Mode', under18_mode) from public.bridging_settings),
    'notice', (select jsonb_build_object('version', n.version, 'en', n.body_en, 'ceb', n.body_ceb, 'publishedAt', n.published_at) from public.bridging_notices n order by n.version desc limit 1));
end; $$;

create or replace function public.bridging_admin_save_settings(p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_email text := btrim(coalesce(p ->> 'dpoEmail', '')); v_mode text := coalesce(p ->> 'under18Mode', 'guardian');
begin
  perform public._bridging_require_admin();
  if v_email <> '' and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That email address does not look right.'; end if;
  if v_mode not in ('guardian', 'notice') then raise exception 'Choose what happens for students under 18.'; end if;
  update public.bridging_settings set dpo_name = left(btrim(coalesce(p ->> 'dpoName', '')), 120), dpo_email = v_email,
    retention_text = left(btrim(coalesce(p ->> 'retention', '')), 500), under18_mode = v_mode where id;
  perform public._bridging_log('changed privacy settings');
end; $$;

create or replace function public.bridging_admin_publish_notice(p_en text, p_ceb text)
returns integer language plpgsql security definer set search_path = public as $$
declare v_version integer;
begin
  perform public._bridging_require_admin();
  if length(btrim(coalesce(p_en, ''))) < 50 or length(btrim(coalesce(p_ceb, ''))) < 50 then raise exception 'Write the whole notice in both languages.'; end if;
  select coalesce(max(version), 0) + 1 into v_version from public.bridging_notices;
  insert into public.bridging_notices (version, body_en, body_ceb) values (v_version, btrim(p_en), btrim(p_ceb));
  perform public._bridging_log('published privacy notice', 'version ' || v_version);
  return v_version;
end; $$;

create table if not exists public.bridging_announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 160),
  body text not null default '',
  urgent boolean not null default false,
  audience text not null check (audience in ('everyone', 'school', 'level', 'teachers')),
  school_id uuid references public.bridging_schools(id),
  level text,
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  archived_at timestamptz
);

create or replace function public.bridging_admin_announcements()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._bridging_require_admin();
  return (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body, 'urgent', a.urgent, 'audience', a.audience,
      'schoolId', a.school_id, 'school', (select s.name from public.bridging_schools s where s.id = a.school_id), 'level', a.level, 'by', a.created_by_name,
      'createdAt', a.created_at, 'archived', a.archived_at is not null) order by a.archived_at is not null, a.created_at desc), '[]'::jsonb) from public.bridging_announcements a);
end; $$;

create or replace function public.bridging_admin_post_announcement(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_admin public.bridging_admins%rowtype := public._bridging_require_admin(); v_id uuid; v_title text := public._bridging_text(p ->> 'title', 'title', 160);
  v_audience text := coalesce(p ->> 'audience', 'everyone'); v_school uuid := nullif(p ->> 'schoolId', '')::uuid; v_level text := nullif(p ->> 'level', '');
begin
  if v_audience not in ('everyone', 'school', 'level', 'teachers') then raise exception 'Choose who the announcement is for.'; end if;
  if v_audience = 'school' and v_school is null then raise exception 'Choose the school.'; end if;
  if v_audience = 'level' and v_level is null then raise exception 'Choose the level.'; end if;
  insert into public.bridging_announcements (title, body, urgent, audience, school_id, level, created_by_name)
  values (v_title, left(btrim(coalesce(p ->> 'body', '')), 4000), coalesce((p ->> 'urgent')::boolean, false), v_audience,
          case when v_audience = 'school' then v_school end, case when v_audience = 'level' then v_level end, v_admin.display_name)
  returning id into v_id;
  perform public._bridging_log('posted announcement', v_title);
  return v_id;
end; $$;

create or replace function public.bridging_admin_archive_announcement(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_title text;
begin
  perform public._bridging_require_admin();
  update public.bridging_announcements set archived_at = now() where id = p_id and archived_at is null returning title into v_title;
  if v_title is null then raise exception 'That announcement is already removed.'; end if;
  perform public._bridging_log('removed announcement', v_title);
end; $$;

-- what the signed-in student or teacher sees
create or replace function public.bridging_my_announcements()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body, 'urgent', a.urgent, 'createdAt', a.created_at) order by a.urgent desc, a.created_at desc), '[]'::jsonb)
  from public.bridging_profiles p join public.bridging_announcements a on a.archived_at is null and (
    a.audience = 'everyone'
    or (a.audience = 'school' and a.school_id = p.school_id)
    or (a.audience = 'level' and (a.level = p.level or exists (select 1 from public.bridging_teacher_levels l where l.teacher_id = p.user_id and l.level = a.level)))
    or (a.audience = 'teachers' and p.role = 'teacher' and p.status = 'active'))
  where p.user_id = auth.uid() and p.status <> 'deactivated';
$$;

-- ═══ 4. Question bank ════════════════════════════════════════
create table if not exists public.bridging_topics (
  id uuid primary key default gen_random_uuid(),
  subject_key text not null references public.bridging_subjects(key),
  level text not null,
  name text not null
);
create unique index if not exists bridging_topics_name on public.bridging_topics (subject_key, level, lower(btrim(name)));

create table if not exists public.bridging_questions (
  id uuid primary key default gen_random_uuid(),
  subject_key text not null references public.bridging_subjects(key),
  level text not null,
  topic_id uuid references public.bridging_topics(id),
  tier text not null check (tier in ('easy', 'intermediate', 'difficult')),
  status text not null default 'draft' check (status in ('draft', 'published')),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,                             -- "deleted": kept so earlier answers stay readable
  seq bigint generated always as identity              -- keeps the order of an uploaded file
);
create index if not exists bridging_questions_find on public.bridging_questions (subject_key, level, tier, status) where archived_at is null;

-- Every wording a question has had. Answers (Phase 3) point at one of these, so an edit never changes what a student already answered.
create table if not exists public.bridging_question_versions (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.bridging_questions(id) on delete cascade,
  version integer not null,
  body text not null,
  image_path text,
  choices jsonb not null,                              -- [{"key": "A", "text": "..."}, ...]
  correct text not null,
  explanation text not null default '',
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  unique (question_id, version)
);

create table if not exists public.bridging_sets (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('quest', 'test')),
  subject_key text references public.bridging_subjects(key),        -- quests
  level text not null,
  tier text check (tier in ('easy', 'intermediate', 'difficult')),  -- quests
  set_label text,                                                    -- quests: "Day 1" ...
  test_type text check (test_type in ('weekly_pre', 'weekly_post', 'monthly_pre', 'monthly_post')),
  title text not null default '',
  opens_at timestamptz,
  closes_at timestamptz,
  status text not null default 'draft' check (status in ('draft', 'published')),
  created_at timestamptz not null default now(),
  check (kind <> 'quest' or (subject_key is not null and tier is not null and set_label is not null)),
  check (kind <> 'test' or test_type is not null),
  check (closes_at is null or opens_at is null or closes_at > opens_at)
);
create unique index if not exists bridging_sets_quest on public.bridging_sets (subject_key, level, lower(btrim(set_label)), tier) where kind = 'quest';

create table if not exists public.bridging_set_items (
  set_id uuid not null references public.bridging_sets(id) on delete cascade,
  question_id uuid not null references public.bridging_questions(id) on delete cascade,
  position integer not null,
  primary key (set_id, question_id)
);

create or replace function public._bridging_level_ok(p_level text)
returns boolean language sql immutable as $$
  select coalesce(p_level in ('g7', 'g8', 'g9', 'g10', 'g11', 'g12', 'c1', 'c2', 'c3', 'c4', 'c5', 'als_jhs', 'als_shs'), false);
$$;

create or replace function public._bridging_topic(p_subject text, p_level text, p_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
begin
  if v_name = '' then return null; end if;
  if char_length(v_name) > 120 then raise exception 'The topic name is too long.'; end if;
  select t.id into v_id from public.bridging_topics t where t.subject_key = p_subject and t.level = p_level and lower(btrim(t.name)) = lower(v_name);
  if v_id is null then insert into public.bridging_topics (subject_key, level, name) values (p_subject, p_level, v_name) returning id into v_id; end if;
  return v_id;
end; $$;

-- Checks one question; returns the first problem, or null.
create or replace function public._bridging_question_problem(p jsonb)
returns text language plpgsql stable security definer set search_path = public as $$
declare v_choices jsonb := coalesce(p -> 'choices', '[]'::jsonb); v_n integer; v_blank integer; v_distinct integer;
begin
  if not exists (select 1 from public.bridging_subjects s where s.key = p ->> 'subject') then return 'Choose the subject.'; end if;
  if not public._bridging_level_ok(p ->> 'level') then return 'Choose the grade or year level.'; end if;
  if coalesce(p ->> 'tier', '') not in ('easy', 'intermediate', 'difficult') then return 'Choose Easy, Intermediate or Difficult.'; end if;
  if btrim(coalesce(p ->> 'body', '')) = '' then return 'Write the question.'; end if;
  if char_length(p ->> 'body') > 4000 or char_length(coalesce(p ->> 'explanation', '')) > 4000 then return 'The question or explanation is too long.'; end if;
  if jsonb_typeof(v_choices) <> 'array' then return 'Give 2 to 6 choices.'; end if;
  select count(*), count(*) filter (where btrim(coalesce(c ->> 'text', '')) = ''), count(distinct lower(btrim(c ->> 'text'))) into v_n, v_blank, v_distinct from jsonb_array_elements(v_choices) c;
  if v_n < 2 or v_n > 6 then return 'Give 2 to 6 choices.'; end if;
  if v_blank > 0 then return 'A choice is empty.'; end if;
  if v_distinct < v_n or (select count(distinct c ->> 'key') from jsonb_array_elements(v_choices) c) < v_n then return 'Two choices are the same.'; end if;
  if not exists (select 1 from jsonb_array_elements(v_choices) c where c ->> 'key' = p ->> 'correct') then return 'Mark which choice is correct.'; end if;
  if btrim(coalesce(p ->> 'explanation', '')) = '' then return 'Write the explanation.'; end if;
  return null;
end; $$;

create or replace function public._bridging_store_question(p jsonb, p_id uuid, p_by text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := p_id; q public.bridging_questions%rowtype; v public.bridging_question_versions%rowtype;
  v_topic uuid := public._bridging_topic(p ->> 'subject', p ->> 'level', p ->> 'topic');
  v_choices jsonb; v_body text := btrim(p ->> 'body'); v_expl text := btrim(coalesce(p ->> 'explanation', '')); v_image text := nullif(p ->> 'imagePath', '');
begin
  select jsonb_agg(jsonb_build_object('key', c.value ->> 'key', 'text', btrim(c.value ->> 'text')) order by c.ordinality) into v_choices from jsonb_array_elements(p -> 'choices') with ordinality c;
  if v_id is null then
    insert into public.bridging_questions (subject_key, level, topic_id, tier) values (p ->> 'subject', p ->> 'level', v_topic, p ->> 'tier') returning id into v_id;
    insert into public.bridging_question_versions (question_id, version, body, image_path, choices, correct, explanation, created_by_name)
    values (v_id, 1, v_body, v_image, v_choices, p ->> 'correct', v_expl, p_by);
  else
    select * into q from public.bridging_questions where id = v_id and archived_at is null for update;
    if not found then raise exception 'That question was not found.'; end if;
    select * into v from public.bridging_question_versions where question_id = v_id and version = q.version;
    -- a new version only when what the student sees or how it is marked changed
    if (v.body, coalesce(v.image_path, ''), v.choices, v.correct, v.explanation) is distinct from (v_body, coalesce(v_image, ''), v_choices, p ->> 'correct', v_expl) then
      insert into public.bridging_question_versions (question_id, version, body, image_path, choices, correct, explanation, created_by_name)
      values (v_id, q.version + 1, v_body, v_image, v_choices, p ->> 'correct', v_expl, p_by);
      q.version := q.version + 1;
    end if;
    update public.bridging_questions set subject_key = p ->> 'subject', level = p ->> 'level', topic_id = v_topic, tier = p ->> 'tier', version = q.version, updated_at = now() where id = v_id;
    -- a quest set keeps only questions of its own subject, level and tier
    delete from public.bridging_set_items i using public.bridging_sets s where i.question_id = v_id and s.id = i.set_id
      and (s.level <> p ->> 'level' or (s.kind = 'quest' and (s.subject_key <> p ->> 'subject' or s.tier <> p ->> 'tier')));
  end if;
  return v_id;
end; $$;

create or replace function public.bridging_admin_save_question(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_admin public.bridging_admins%rowtype := public._bridging_require_admin(); v_problem text; v_id uuid := nullif(p ->> 'id', '')::uuid; v_out uuid;
begin
  v_problem := public._bridging_question_problem(p);
  if v_problem is not null then raise exception '%', v_problem; end if;
  v_out := public._bridging_store_question(p, v_id, v_admin.display_name);
  perform public._bridging_log(case when v_id is null then 'added question' else 'edited question' end, left(btrim(p ->> 'body'), 80));
  return v_out;
end; $$;

create or replace function public.bridging_admin_questions(p_filter jsonb default '{}'::jsonb, p_limit integer default 50, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_total integer; v_rows jsonb; v_search text := lower(btrim(coalesce(p_filter ->> 'search', '')));
begin
  perform public._bridging_require_admin();
  with picked as (
    select q.*, v.body, v.image_path, v.choices, v.correct, v.explanation
    from public.bridging_questions q join public.bridging_question_versions v on v.question_id = q.id and v.version = q.version
    where q.archived_at is null
      and (nullif(p_filter ->> 'subject', '') is null or q.subject_key = p_filter ->> 'subject')
      and (nullif(p_filter ->> 'level', '') is null or q.level = p_filter ->> 'level')
      and (nullif(p_filter ->> 'tier', '') is null or q.tier = p_filter ->> 'tier')
      and (nullif(p_filter ->> 'status', '') is null or q.status = p_filter ->> 'status')
      and (nullif(p_filter ->> 'topic', '') is null or q.topic_id = (p_filter ->> 'topic')::uuid)
      and (v_search = '' or lower(v.body) like '%' || v_search || '%')
  ), page as (select * from picked order by created_at desc, seq offset greatest(p_offset, 0) limit least(greatest(p_limit, 1), 500))
  select (select count(*) from picked),
    (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'subject', x.subject_key, 'level', x.level, 'tier', x.tier, 'status', x.status, 'version', x.version,
      'topic', (select t.name from public.bridging_topics t where t.id = x.topic_id), 'body', x.body, 'imagePath', x.image_path, 'choices', x.choices,
      'correct', x.correct, 'explanation', x.explanation,
      'sets', (select count(*) from public.bridging_set_items i where i.question_id = x.id)) order by x.created_at desc, x.seq), '[]'::jsonb) from page x)
  into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows,
    'topics', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'subject', t.subject_key, 'level', t.level, 'name', t.name) order by lower(t.name)), '[]'::jsonb) from public.bridging_topics t));
end; $$;

create or replace function public.bridging_admin_question_status(p_ids uuid[], p_status text)
returns integer language plpgsql security definer set search_path = public as $$
declare v_count integer;
begin
  perform public._bridging_require_admin();
  if p_status not in ('draft', 'published') then raise exception 'Choose Draft or Published.'; end if;
  update public.bridging_questions set status = p_status, updated_at = now() where id = any (p_ids) and archived_at is null and status <> p_status;
  get diagnostics v_count = row_count;
  perform public._bridging_log(case p_status when 'published' then 'published questions' else 'unpublished questions' end, v_count || ' question(s)');
  return v_count;
end; $$;

create or replace function public.bridging_admin_delete_question(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_body text;
begin
  perform public._bridging_require_admin();
  update public.bridging_questions set archived_at = now(), status = 'draft' where id = p_id and archived_at is null;
  if not found then raise exception 'That question was already deleted.'; end if;
  delete from public.bridging_set_items where question_id = p_id;
  select left(v.body, 80) into v_body from public.bridging_question_versions v join public.bridging_questions q on q.id = v.question_id and q.version = v.version where q.id = p_id;
  perform public._bridging_log('deleted question', v_body);
end; $$;

-- Bulk upload. Every row: subject, level, topic, set, date, tier, body, choices, correct, explanation (the website turns the file into these).
-- A quest date ("2027-01-05") dates the row's quest set; without a Set / Day name the date is the name.
-- With p_dry_run = true nothing is saved. Saving stores all the ready rows together, or none of them.
create or replace function public.bridging_admin_import(p_rows jsonb, p_dry_run boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_admin public.bridging_admins%rowtype := public._bridging_require_admin();
  e record; v_out jsonb := '[]'::jsonb; v_problem text; v_key text; v_seen text[] := '{}'; v_saved integer := 0; v_id uuid; v_set uuid; v_label text; v_item jsonb;
  v_day text; v_date date; v_set_key text; v_set_date date; v_days jsonb := '{}'::jsonb; v_today date := (now() at time zone 'Asia/Manila')::date;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'The rows must be a list.'; end if;
  if jsonb_array_length(p_rows) > 2000 then raise exception 'At most 2,000 questions can be uploaded at a time. Please split the file.'; end if;
  for e in select x.elem, x.n from jsonb_array_elements(p_rows) with ordinality as x(elem, n) order by x.n loop
    v_item := e.elem;
    v_problem := public._bridging_question_problem(v_item);
    if v_problem is null and char_length(btrim(coalesce(v_item ->> 'topic', ''))) > 120 then v_problem := 'The topic name is too long.'; end if;
    if v_problem is null and char_length(btrim(coalesce(v_item ->> 'set', ''))) > 60 then v_problem := 'The set / day name is too long.'; end if;
    -- the quest date, and the quest set it belongs to
    v_day := btrim(coalesce(v_item ->> 'date', '')); v_date := null; v_set_key := null;
    v_label := coalesce(nullif(btrim(coalesce(v_item ->> 'set', '')), ''), nullif(v_day, ''));
    if v_problem is null and v_day <> '' then
      begin
        if v_day ~ '^\d{4}-\d{2}-\d{2}$' then v_date := v_day::date; end if;
      exception when others then v_date := null;
      end;
      if v_date is null then v_problem := 'Write the quest date like 2027-01-05.';
      elsif v_date < v_today then v_problem := 'That quest date has already passed.';
      else
        v_set_key := concat_ws('|', v_item ->> 'subject', v_item ->> 'level', v_item ->> 'tier', lower(v_label));
        select (s.opens_at at time zone 'Asia/Manila')::date into v_set_date from public.bridging_sets s
          where s.kind = 'quest' and s.subject_key = v_item ->> 'subject' and s.level = v_item ->> 'level' and s.tier = v_item ->> 'tier' and lower(btrim(s.set_label)) = lower(v_label);
        if v_set_date is not null and v_set_date <> v_date then v_problem := 'That quest set already has another date (' || to_char(v_set_date, 'Mon FMDD, YYYY') || '). Use another Set / Day name.';
        elsif v_days ? v_set_key and v_days ->> v_set_key <> v_day then v_problem := 'Rows of the same quest set have different dates.';
        end if;
      end if;
    end if;
    if v_problem is null then
      v_key := (v_item ->> 'subject') || '|' || (v_item ->> 'level') || '|' || lower(btrim(v_item ->> 'body'));
      if v_key = any (v_seen) then v_problem := 'The same question appears earlier in this file.';
      elsif exists (select 1 from public.bridging_questions q join public.bridging_question_versions v on v.question_id = q.id and v.version = q.version
                    where q.archived_at is null and q.subject_key = v_item ->> 'subject' and q.level = v_item ->> 'level' and lower(btrim(v.body)) = lower(btrim(v_item ->> 'body'))) then
        v_problem := 'This question is already in the question bank.';
      end if;
    end if;
    if v_problem is null then
      v_seen := v_seen || v_key;
      if v_set_key is not null then v_days := v_days || jsonb_build_object(v_set_key, v_day); end if;
    end if;
    if v_problem is null and not coalesce(p_dry_run, true) then
      v_id := public._bridging_store_question(v_item, null, v_admin.display_name);
      v_saved := v_saved + 1;
      if v_label is not null then
        select s.id into v_set from public.bridging_sets s where s.kind = 'quest' and s.subject_key = v_item ->> 'subject' and s.level = v_item ->> 'level' and s.tier = v_item ->> 'tier' and lower(btrim(s.set_label)) = lower(v_label);
        if v_set is null then
          insert into public.bridging_sets (kind, subject_key, level, tier, set_label) values ('quest', v_item ->> 'subject', v_item ->> 'level', v_item ->> 'tier', v_label) returning id into v_set;
        end if;
        if v_date is not null then
          update public.bridging_sets set opens_at = v_date::timestamp at time zone 'Asia/Manila', closes_at = (v_date + 1)::timestamp at time zone 'Asia/Manila'
            where id = v_set and opens_at is null;
        end if;
        insert into public.bridging_set_items (set_id, question_id, position) values (v_set, v_id, coalesce((select max(position) from public.bridging_set_items where set_id = v_set), 0) + 1);
      end if;
    end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object('i', e.n, 'ok', v_problem is null, 'error', v_problem));
  end loop;
  if not coalesce(p_dry_run, true) then perform public._bridging_log('uploaded questions', v_saved || ' question(s)'); end if;
  return jsonb_build_object('rows', v_out, 'saved', v_saved);
end; $$;

-- ── Quest sets, tests and their schedules ──
-- A daily quest has one date: it opens when that day starts and closes when it ends (Philippine time). A test has its own opening and closing times.
create or replace function public.bridging_admin_sets(p_kind text default null, p_level text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._bridging_require_admin();
  return (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'kind', s.kind, 'subject', s.subject_key, 'level', s.level, 'tier', s.tier, 'setLabel', s.set_label, 'testType', s.test_type,
      'title', s.title, 'opensAt', s.opens_at, 'closesAt', s.closes_at, 'status', s.status,
      'date', case when s.kind = 'quest' then to_char(s.opens_at at time zone 'Asia/Manila', 'YYYY-MM-DD') end,
      'questionIds', (select coalesce(jsonb_agg(i.question_id order by i.position), '[]'::jsonb) from public.bridging_set_items i where i.set_id = s.id),
      'drafts', (select count(*) from public.bridging_set_items i join public.bridging_questions q on q.id = i.question_id where i.set_id = s.id and q.status <> 'published')
    ) order by s.kind, s.opens_at desc nulls first, s.level, s.subject_key, s.set_label, s.test_type, array_position(array['easy', 'intermediate', 'difficult'], s.tier)), '[]'::jsonb)
    from public.bridging_sets s where (p_kind is null or s.kind = p_kind) and (p_level is null or s.level = p_level));
end; $$;

create or replace function public.bridging_admin_save_set(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid; v_kind text := p ->> 'kind'; v_level text := p ->> 'level'; v_status text := coalesce(p ->> 'status', 'draft');
  v_subject text := case when p ->> 'kind' = 'quest' then p ->> 'subject' end; v_tier text := case when p ->> 'kind' = 'quest' then p ->> 'tier' end;
  v_label text := case when p ->> 'kind' = 'quest' then nullif(btrim(coalesce(p ->> 'setLabel', '')), '') end;
  v_type text := case when p ->> 'kind' = 'test' then p ->> 'testType' end;
  v_opens timestamptz := nullif(p ->> 'opensAt', '')::timestamptz; v_closes timestamptz := nullif(p ->> 'closesAt', '')::timestamptz;
  v_date date := case when p ->> 'kind' = 'quest' then nullif(p ->> 'date', '')::date end;
  v_ids uuid[]; v_bad integer;
begin
  perform public._bridging_require_admin();
  if v_kind = 'quest' then
    v_opens := v_date::timestamp at time zone 'Asia/Manila';
    v_closes := (v_date + 1)::timestamp at time zone 'Asia/Manila';
  end if;
  if v_kind not in ('quest', 'test') or v_kind is null then raise exception 'Choose quest or test.'; end if;
  if not public._bridging_level_ok(v_level) then raise exception 'Choose the grade or year level.'; end if;
  if v_kind = 'quest' and (v_subject is null or v_tier is null or v_label is null) then raise exception 'A quest needs a subject, a day or set name and a tier.'; end if;
  if v_kind = 'test' and v_type is null then raise exception 'Choose the kind of test.'; end if;
  if v_opens is not null and v_closes is not null and v_closes <= v_opens then raise exception 'It must close after it opens.'; end if;
  if v_status not in ('draft', 'published') then raise exception 'Choose Draft or Published.'; end if;
  select coalesce(array_agg(x::uuid order by n), '{}') into v_ids from jsonb_array_elements_text(coalesce(p -> 'questionIds', '[]'::jsonb)) with ordinality t(x, n);
  select count(*) into v_bad from unnest(v_ids) i where not exists (select 1 from public.bridging_questions q where q.id = i and q.archived_at is null and q.level = v_level
    and (v_kind = 'test' or (q.subject_key = v_subject and q.tier = v_tier)));
  if v_bad > 0 then raise exception 'Some chosen questions are not of this subject, level or tier.'; end if;
  if v_status = 'published' then
    if v_kind = 'quest' and v_date is null then raise exception 'Choose the date of this quest.'; end if;
    if v_kind = 'test' and v_closes is null then raise exception 'Give the test a closing time: students see the answers after it closes.'; end if;
    if cardinality(v_ids) = 0 then raise exception 'Add questions before publishing.'; end if;
    if exists (select 1 from public.bridging_questions q where q.id = any (v_ids) and q.status <> 'published') then raise exception 'Publish all its questions first.'; end if;
  end if;
  if v_kind = 'quest' and exists (select 1 from public.bridging_sets s where s.kind = 'quest' and s.subject_key = v_subject and s.level = v_level and s.tier = v_tier and lower(btrim(s.set_label)) = lower(v_label) and s.id is distinct from v_id) then
    raise exception 'That quest (subject, level, day and tier) already exists.';
  end if;
  if v_id is null then
    insert into public.bridging_sets (kind, subject_key, level, tier, set_label, test_type, title, opens_at, closes_at, status)
    values (v_kind, v_subject, v_level, v_tier, v_label, v_type, left(btrim(coalesce(p ->> 'title', '')), 160), v_opens, v_closes, v_status) returning id into v_id;
  else
    update public.bridging_sets set kind = v_kind, subject_key = v_subject, level = v_level, tier = v_tier, set_label = v_label, test_type = v_type,
      title = left(btrim(coalesce(p ->> 'title', '')), 160), opens_at = v_opens, closes_at = v_closes, status = v_status where id = v_id;
    if not found then raise exception 'That set was not found.'; end if;
  end if;
  delete from public.bridging_set_items where set_id = v_id;
  insert into public.bridging_set_items (set_id, question_id, position) select v_id, x, n from unnest(v_ids) with ordinality t(x, n) on conflict do nothing;
  perform public._bridging_log('saved ' || v_kind, coalesce(v_label, v_type) || ' ' || v_level, jsonb_build_object('status', v_status, 'questions', cardinality(v_ids)));
  return v_id;
end; $$;

-- Publishes several sets at once, with the draft questions in them. A set that cannot be published is left as it is and listed with the reason.
create or replace function public.bridging_admin_publish_sets(p_ids uuid[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.bridging_sets%rowtype; v_reason text; v_sets integer := 0; v_questions integer := 0; v_n integer; v_skipped jsonb := '[]'::jsonb;
begin
  perform public._bridging_require_admin();
  if coalesce(cardinality(p_ids), 0) = 0 then raise exception 'Tick at least one set.'; end if;
  if cardinality(p_ids) > 500 then raise exception 'Publish at most 500 sets at a time.'; end if;
  for s in select * from public.bridging_sets x where x.id = any (p_ids) order by x.opens_at, x.level loop
    v_reason := case
      when s.kind = 'quest' and s.opens_at is null then 'It has no date yet.'
      when s.kind = 'test' and s.closes_at is null then 'It has no closing time yet.'
      when s.closes_at is not null and s.closes_at <= now() then case when s.kind = 'quest' then 'Its date has passed.' else 'Its closing time has passed.' end
      when not exists (select 1 from public.bridging_set_items i where i.set_id = s.id) then 'It has no questions.'
    end;
    if v_reason is not null then
      v_skipped := v_skipped || jsonb_build_array(jsonb_build_object('id', s.id, 'reason', v_reason));
      continue;
    end if;
    update public.bridging_questions q set status = 'published', updated_at = now()
      from public.bridging_set_items i where i.set_id = s.id and q.id = i.question_id and q.status <> 'published' and q.archived_at is null;
    get diagnostics v_n = row_count;
    v_questions := v_questions + v_n;
    update public.bridging_sets set status = 'published' where id = s.id and status <> 'published';
    get diagnostics v_n = row_count;
    v_sets := v_sets + v_n;
  end loop;
  perform public._bridging_log('published several sets', v_sets || ' set(s), ' || v_questions || ' question(s)', jsonb_build_object('left out', jsonb_array_length(v_skipped)));
  return jsonb_build_object('sets', v_sets, 'questions', v_questions, 'skipped', v_skipped);
end; $$;

create or replace function public.bridging_admin_delete_set(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_label text;
begin
  perform public._bridging_require_admin();
  delete from public.bridging_sets where id = p_id and status = 'draft' returning coalesce(set_label, nullif(title, ''), test_type) || ' ' || level into v_label;
  if v_label is null then raise exception 'Only a draft can be deleted. Change it to Draft first.'; end if;
  perform public._bridging_log('deleted set', v_label);
end; $$;

create or replace function public.bridging_admin_log(p_limit integer default 100, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._bridging_require_admin();
  return jsonb_build_object('total', (select count(*) from public.bridging_audit_log),
    'rows', (select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc), '[]'::jsonb) from (select * from public.bridging_audit_log order by id desc offset greatest(p_offset, 0) limit least(greatest(p_limit, 1), 500)) x));
end; $$;

-- ═══ 5. Access ═══════════════════════════════════════════════
alter table public.bridging_admins enable row level security;
alter table public.bridging_audit_log enable row level security;
alter table public.bridging_announcements enable row level security;
alter table public.bridging_topics enable row level security;
alter table public.bridging_questions enable row level security;
alter table public.bridging_question_versions enable row level security;
alter table public.bridging_sets enable row level security;
alter table public.bridging_set_items enable row level security;
-- the server function checks that an account is a student or teacher before resetting or deleting it
grant select on table public.bridging_profiles to service_role;
-- no table below is readable or writable directly: everything goes through the functions, which check who is asking
revoke all on table public.bridging_admins, public.bridging_audit_log, public.bridging_announcements, public.bridging_topics, public.bridging_questions,
  public.bridging_question_versions, public.bridging_sets, public.bridging_set_items from public, anon, authenticated;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and (p.proname like 'bridging\_admin%' or p.proname in ('_bridging_require_admin', '_bridging_log', '_bridging_person_label', '_bridging_level_ok', '_bridging_topic',
      '_bridging_question_problem', '_bridging_store_question', 'bridging_is_admin', 'bridging_password_changed', 'bridging_my_announcements', 'bridging_me'))
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('bridging_admin_session_open', 'bridging_admin_account') then execute format('grant execute on function %s to service_role', f.sig);
    elsif f.proname not like '\_%' then execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;

-- ═══ 6. Question pictures ════════════════════════════════════
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bridging-question-images', 'bridging-question-images', true, 1048576, array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do update set file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "bridging admins add question pictures" on storage.objects;
create policy "bridging admins add question pictures" on storage.objects for insert to authenticated with check (bucket_id = 'bridging-question-images' and public.bridging_is_admin());
drop policy if exists "bridging admins replace question pictures" on storage.objects;
create policy "bridging admins replace question pictures" on storage.objects for update to authenticated using (bucket_id = 'bridging-question-images' and public.bridging_is_admin());

notify pgrst, 'reload schema';
commit;
