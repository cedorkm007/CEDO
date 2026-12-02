-- ─────────────────────────────────────────────────────────────
-- bridging_phase4_setup.sql
-- KAGAY-ANON BRIDGING APPLICATION, PHASE 4: the teacher side, and what teachers may see.
-- RUN THIS IN THE BRIDGING SUPABASE PROJECT ONLY, after the Phase 1, 2 and 3 files. Safe to run twice. Undo: undo_bridging_phase4_setup.sql
--
--   * An approved teacher confirms or declines the students who chose them, and sees only their own confirmed students.
--   * Eight switches an administrator turns on or off. ALL START OFF. What is off is not sent by the database at all.
--   * Averages for a school or the city are shown only when at least 5 students are behind the number.
-- ─────────────────────────────────────────────────────────────

begin;

do $$ begin
  if to_regclass('public.scholars') is not null or to_regclass('public.school_accounts') is not null then
    raise exception 'STOPPED, nothing changed: this is your MAIN CEDO database. Run this file in the Bridging project.';
  end if;
  if to_regclass('public.bridging_quiz_attempts') is null then raise exception 'STOPPED, nothing changed: run bridging_phase3_setup.sql first.'; end if;
end $$;

-- ── 1. The switches ──────────────────────────────────────────
create table if not exists public.bridging_teacher_view (
  key text primary key,
  enabled boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into public.bridging_teacher_view (key)
select unnest(array['quest_scores', 'test_scores', 'activity', 'time_spent', 'missed', 'ranking', 'compare', 'export'])
on conflict (key) do nothing;

create index if not exists bridging_quiz_attempts_recent on public.bridging_quiz_attempts (level, started_at) where kind = 'quest';

create or replace function public.bridging_admin_teacher_view()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._bridging_require_admin();
  return (select jsonb_object_agg(key, enabled) from public.bridging_teacher_view);
end; $$;

create or replace function public.bridging_admin_set_teacher_view(p_key text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._bridging_require_admin();
  update public.bridging_teacher_view set enabled = coalesce(p_enabled, false), updated_at = now() where key = p_key;
  if not found then raise exception 'That setting does not exist.'; end if;
  perform public._bridging_log('changed what teachers see', p_key || ': ' || case when p_enabled then 'on' else 'off' end);
end; $$;

-- ── 2. Helpers ───────────────────────────────────────────────
create or replace function public._bridging_shows(p_key text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select enabled from public.bridging_teacher_view where key = p_key), false);
$$;

create or replace function public._bridging_teacher()
returns public.bridging_profiles language plpgsql stable security definer set search_path = public as $$
declare v public.bridging_profiles%rowtype := public._bridging_me();
begin
  if v.role <> 'teacher' then raise exception 'This is for teachers.'; end if;
  if v.status <> 'active' then raise exception 'Your teacher account has not been approved.'; end if;
  return v;
end; $$;

-- a teacher's confirmed students
create or replace function public._bridging_class(p_teacher uuid)
returns setof public.bridging_profiles language sql stable security definer set search_path = public as $$
  select p.* from public.bridging_links k join public.bridging_profiles p on p.user_id = k.student_id
  where k.teacher_id = p_teacher and k.status = 'confirmed' and p.role = 'student' and p.status = 'active';
$$;

-- best score of each quest a student answered, as a fraction
create or replace function public._bridging_best_quests(p_students uuid[], p_since timestamptz default null)
returns table (student_id uuid, subject_key text, which uuid, best numeric) language sql stable security definer set search_path = public as $$
  select a.student_id, a.subject_key, coalesce(a.set_id, a.id), max(a.correct::numeric / greatest(a.total, 1))
  from public.bridging_quiz_attempts a
  where a.student_id = any (p_students) and a.kind = 'quest' and (p_since is null or a.started_at >= p_since)
    and exists (select 1 from public.bridging_quiz_items i where i.attempt_id = a.id and i.chosen is not null)
  group by a.student_id, a.subject_key, coalesce(a.set_id, a.id);
$$;

-- minutes spent answering: the time between answers, a pause counting for at most 5 minutes
create or replace function public._bridging_minutes(p_student uuid, p_since timestamptz)
returns integer language sql stable security definer set search_path = public as $$
  select coalesce(round(sum(extract(epoch from least(greatest(g.answered_at - g.before, interval '0'), interval '5 minutes'))) / 60), 0)::integer
  from (
    select i.answered_at, coalesce(lag(i.answered_at) over (partition by a.id order by i.answered_at), a.started_at) as before
    from public.bridging_quiz_attempts a join public.bridging_quiz_items i on i.attempt_id = a.id
    where a.student_id = p_student and i.answered_at is not null and a.started_at >= p_since
  ) g;
$$;

-- One student's line, with ONLY what is switched on.
create or replace function public._bridging_summary(p public.bridging_profiles)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb := jsonb_build_object('studentId', p.user_id, 'name', p.last_name || ', ' || p.first_name, 'level', p.level);
begin
  if public._bridging_shows('quest_scores') then
    v := v || (select jsonb_build_object('quests', jsonb_build_object('count', count(*), 'average', round(avg(b.best) * 100)::integer)) from public._bridging_best_quests(array[p.user_id]) b);
  end if;
  if public._bridging_shows('test_scores') then
    v := v || (select jsonb_build_object('tests', jsonb_build_object('count', count(*), 'average', round(avg(a.correct::numeric / greatest(a.total, 1)) * 100)::integer))
               from public.bridging_quiz_attempts a where a.student_id = p.user_id and a.kind = 'test' and a.finished_at is not null);
  end if;
  if public._bridging_shows('activity') then
    v := v || jsonb_build_object('activity', jsonb_build_object(
      'lastActive', (select max(i.answered_at) from public.bridging_quiz_attempts a join public.bridging_quiz_items i on i.attempt_id = a.id where a.student_id = p.user_id),
      'quests', (select count(distinct coalesce(a.set_id, a.id)) from public.bridging_quiz_attempts a where a.student_id = p.user_id and a.kind = 'quest' and a.finished_at is not null),
      'tests', (select count(*) from public.bridging_quiz_attempts a where a.student_id = p.user_id and a.kind = 'test' and a.finished_at is not null),
      'days', (select count(distinct (i.answered_at at time zone 'Asia/Manila')::date) from public.bridging_quiz_attempts a join public.bridging_quiz_items i on i.attempt_id = a.id
               where a.student_id = p.user_id and i.answered_at >= now() - interval '30 days')));
  end if;
  if public._bridging_shows('time_spent') then
    v := v || jsonb_build_object('minutes', public._bridging_minutes(p.user_id, now() - interval '30 days'));
  end if;
  return v;
end; $$;

create or replace function public._bridging_switches()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_object_agg(key, enabled) from public.bridging_teacher_view;
$$;

-- ── 3. What the teacher sees ─────────────────────────────────
create or replace function public.bridging_teacher_home()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me public.bridging_profiles%rowtype := public._bridging_teacher();
begin
  return jsonb_build_object(
    'switches', public._bridging_switches(),
    'requests', (select coalesce(jsonb_agg(jsonb_build_object('studentId', p.user_id, 'name', p.last_name || ', ' || p.first_name, 'level', p.level,
          'school', coalesce((select s.name from public.bridging_schools s where s.id = p.school_id), p.requested_school_name), 'since', k.updated_at) order by k.updated_at), '[]'::jsonb)
        from public.bridging_links k join public.bridging_profiles p on p.user_id = k.student_id
        where k.teacher_id = me.user_id and k.status = 'pending' and p.status = 'active'),
    'students', (select coalesce(jsonb_agg(public._bridging_summary(c) order by c.level, lower(c.last_name), lower(c.first_name)), '[]'::jsonb) from public._bridging_class(me.user_id) c));
end; $$;

create or replace function public.bridging_teacher_decide(p_student uuid, p_confirm boolean)
returns void language plpgsql security definer set search_path = public as $$
declare me public.bridging_profiles%rowtype := public._bridging_teacher();
begin
  update public.bridging_links set status = case when p_confirm then 'confirmed' else 'declined' end, updated_at = now()
    where student_id = p_student and teacher_id = me.user_id and status = 'pending';
  if not found then raise exception 'That request is no longer waiting.'; end if;
end; $$;

create or replace function public.bridging_teacher_remove(p_student uuid)
returns void language plpgsql security definer set search_path = public as $$
declare me public.bridging_profiles%rowtype := public._bridging_teacher();
begin
  update public.bridging_links set status = 'declined', updated_at = now() where student_id = p_student and teacher_id = me.user_id and status = 'confirmed';
  if not found then raise exception 'That student is not in your list.'; end if;
end; $$;

create or replace function public.bridging_teacher_student(p_student uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me public.bridging_profiles%rowtype := public._bridging_teacher(); p public.bridging_profiles%rowtype; v jsonb;
begin
  select * into p from public._bridging_class(me.user_id) c where c.user_id = p_student;
  if not found then raise exception 'That student is not in your list.'; end if;
  v := jsonb_build_object('switches', public._bridging_switches(), 'summary', public._bridging_summary(p));
  if public._bridging_shows('quest_scores') then
    v := v || jsonb_build_object('questList', (select coalesce(jsonb_agg(to_jsonb(x) order by x.date desc, x.subject, array_position(array['easy', 'intermediate', 'difficult'], x.tier)), '[]'::jsonb) from (
        select to_char(max(a.quest_date), 'YYYY-MM-DD') as date, max(a.subject_key) as subject, max(a.tier) as tier, count(*) as tries,
          (array_agg(a.correct order by a.correct::numeric / greatest(a.total, 1) desc))[1] as correct,
          (array_agg(a.total order by a.correct::numeric / greatest(a.total, 1) desc))[1] as total
        from public.bridging_quiz_attempts a where a.student_id = p.user_id and a.kind = 'quest'
          and exists (select 1 from public.bridging_quiz_items i where i.attempt_id = a.id and i.chosen is not null)
        group by coalesce(a.set_id, a.id) order by max(a.quest_date) desc limit 60) x));
  end if;
  if public._bridging_shows('test_scores') then
    v := v || jsonb_build_object('testList', (select coalesce(jsonb_agg(jsonb_build_object('title', a.title, 'testType', a.test_type, 'correct', a.correct, 'total', a.total, 'at', a.finished_at) order by a.finished_at desc), '[]'::jsonb)
        from public.bridging_quiz_attempts a where a.student_id = p.user_id and a.kind = 'test' and a.finished_at is not null));
  end if;
  return v;
end; $$;

-- The class as a whole: most-missed questions, ranking, and comparison. Each part only when switched on.
create or replace function public.bridging_teacher_class()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  me public.bridging_profiles%rowtype := public._bridging_teacher();
  v jsonb := jsonb_build_object('switches', public._bridging_switches());
  v_class uuid[]; v_levels text[]; v_since timestamptz := now() - interval '30 days';
begin
  select coalesce(array_agg(c.user_id), '{}'), coalesce(array_agg(distinct c.level), '{}') into v_class, v_levels from public._bridging_class(me.user_id) c;

  -- only from quests and tests that are over, so the correct answer can no longer be passed on; a student's first answer to a question counts
  if public._bridging_shows('missed') then
    v := v || jsonb_build_object('missed', (select coalesce(jsonb_agg(to_jsonb(m) order by m.wrong desc, m.answered, m.question), '[]'::jsonb) from (
        select max(q.subject_key) as subject, (array_agg(ver.body order by ver.version desc))[1] as question,
          (array_agg((select c ->> 'text' from jsonb_array_elements(ver.choices) c where c ->> 'key' = ver.correct) order by ver.version desc))[1] as answer,
          count(*) as answered, count(*) filter (where not f.right) as wrong
        from (
          select distinct on (a.student_id, i.question_id) a.student_id, i.question_id, i.version_id, (i.chosen = x.correct) as right
          from public.bridging_quiz_attempts a
          join public.bridging_quiz_items i on i.attempt_id = a.id and i.chosen is not null
          join public.bridging_question_versions x on x.id = i.version_id
          join public.bridging_sets s on s.id = a.set_id and s.closes_at <= now()
          where a.student_id = any (v_class) and a.started_at >= now() - interval '90 days'
          order by a.student_id, i.question_id, i.answered_at
        ) f
        join public.bridging_questions q on q.id = f.question_id
        join public.bridging_question_versions ver on ver.id = f.version_id
        group by f.question_id having count(*) filter (where not f.right) > 0
        order by wrong desc, answered limit 10) m));
  end if;

  if public._bridging_shows('ranking') then
    v := v || jsonb_build_object('ranking', (select coalesce(jsonb_agg(jsonb_build_object('name', r.name, 'level', r.level, 'quests', r.quests)
          || case when public._bridging_shows('quest_scores') then jsonb_build_object('average', round(r.average * 100)::integer) else '{}'::jsonb end
          order by r.average desc, r.quests desc, r.name), '[]'::jsonb)
        from (select p.last_name || ', ' || p.first_name as name, p.level, count(*) as quests, avg(b.best) as average
              from public._bridging_best_quests(v_class, v_since) b join public.bridging_profiles p on p.user_id = b.student_id
              group by p.user_id, p.last_name, p.first_name, p.level) r));
  end if;

  if public._bridging_shows('compare') then
    v := v || jsonb_build_object('compare', (
      with city as (
        select array_agg(distinct a.student_id) as ids from public.bridging_quiz_attempts a where a.kind = 'quest' and a.level = any (v_levels) and a.started_at >= v_since
      ), best as (
        select b.* from city, public._bridging_best_quests(city.ids, v_since) b
      ), grouped as (
        select b.subject_key,
          avg(b.best) filter (where b.student_id = any (v_class)) as class_avg, count(distinct b.student_id) filter (where b.student_id = any (v_class)) as class_n,
          avg(b.best) filter (where p.school_id = me.school_id) as school_avg, count(distinct b.student_id) filter (where p.school_id = me.school_id) as school_n,
          avg(b.best) as city_avg, count(distinct b.student_id) as city_n
        from best b join public.bridging_profiles p on p.user_id = b.student_id group by b.subject_key
      )
      select coalesce(jsonb_agg(jsonb_build_object('subject', g.subject_key,
          -- a small group would give away single students' scores
          'class', case when g.class_n >= case when public._bridging_shows('quest_scores') then 1 else 5 end then round(g.class_avg * 100)::integer end,
          'school', case when g.school_n >= 5 then round(g.school_avg * 100)::integer end,
          'city', case when g.city_n >= 5 then round(g.city_avg * 100)::integer end) order by g.subject_key), '[]'::jsonb)
      from grouped g where g.class_n > 0));
  end if;
  return v;
end; $$;

-- For the spreadsheet: only when export is switched on, and only the columns that are switched on.
create or replace function public.bridging_teacher_export()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me public.bridging_profiles%rowtype := public._bridging_teacher();
begin
  if not public._bridging_shows('export') then raise exception 'Export is switched off.'; end if;
  return (select coalesce(jsonb_agg(public._bridging_summary(c) order by c.level, lower(c.last_name), lower(c.first_name)), '[]'::jsonb) from public._bridging_class(me.user_id) c);
end; $$;

-- ── 4. Access ────────────────────────────────────────────────
alter table public.bridging_teacher_view enable row level security;
revoke all on table public.bridging_teacher_view from public, anon, authenticated;

revoke all on function public._bridging_shows(text), public._bridging_teacher(), public._bridging_class(uuid), public._bridging_best_quests(uuid[], timestamptz),
  public._bridging_minutes(uuid, timestamptz), public._bridging_summary(public.bridging_profiles), public._bridging_switches() from public, anon, authenticated;
revoke all on function public.bridging_admin_teacher_view(), public.bridging_admin_set_teacher_view(text, boolean), public.bridging_teacher_home(), public.bridging_teacher_decide(uuid, boolean),
  public.bridging_teacher_remove(uuid), public.bridging_teacher_student(uuid), public.bridging_teacher_class(), public.bridging_teacher_export() from public, anon, authenticated;
grant execute on function public.bridging_admin_teacher_view(), public.bridging_admin_set_teacher_view(text, boolean), public.bridging_teacher_home(), public.bridging_teacher_decide(uuid, boolean),
  public.bridging_teacher_remove(uuid), public.bridging_teacher_student(uuid), public.bridging_teacher_class(), public.bridging_teacher_export() to authenticated;

notify pgrst, 'reload schema';
commit;
