-- ─────────────────────────────────────────────────────────────
-- bridging_phase5_setup.sql
-- KAGAY-ANON BRIDGING APPLICATION, PHASE 5: monitoring for administrators, exports, and teachers resetting their students' passwords.
-- RUN THIS IN THE BRIDGING SUPABASE PROJECT ONLY, after the Phase 1 to 4 files. Safe to run twice. Undo: undo_bridging_phase5_setup.sql
--
--   * One dashboard with filters (school, level, teacher, subject, topic, dates): active students, quests and tests done, average scores,
--     pre-test against post-test, most-missed questions and the students who need help.
--   * One student's activity and scores over time, and Excel exports. Who exported what is recorded in the action log.
--   * A teacher can give a temporary password to a student they confirmed. Every such reset is recorded in the action log.
--   "Needs help" means: an average best quest score under 60% over the last 30 days (at least 3 quests), or no activity for 7 days.
-- ─────────────────────────────────────────────────────────────

begin;

do $$ begin
  if to_regclass('public.scholars') is not null or to_regclass('public.school_accounts') is not null then
    raise exception 'STOPPED, nothing changed: this is your MAIN CEDO database. Run this file in the Bridging project.';
  end if;
  if to_regclass('public.bridging_teacher_view') is null then raise exception 'STOPPED, nothing changed: run bridging_phase4_setup.sql first.'; end if;
end $$;

-- ── 1. Helpers ───────────────────────────────────────────────
-- the students the filters ask for: school, level, teacher (confirmed students of that teacher)
create or replace function public._bridging_filtered_students(p_filter jsonb)
returns uuid[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(p.user_id), '{}')
  from public.bridging_profiles p
  where p.role = 'student' and p.status = 'active'
    and (nullif(p_filter ->> 'school', '') is null or p.school_id = (p_filter ->> 'school')::uuid)
    and (nullif(p_filter ->> 'level', '') is null or p.level = p_filter ->> 'level')
    and (nullif(p_filter ->> 'teacher', '') is null or exists (
      select 1 from public.bridging_links k where k.student_id = p.user_id and k.teacher_id = (p_filter ->> 'teacher')::uuid and k.status = 'confirmed'));
$$;

-- the dates of the filter in Philippine time: from the start of the first day to the start of the day after the last (default: the last 30 days)
create or replace function public._bridging_window(p_filter jsonb, out w_from timestamptz, out w_to timestamptz)
language plpgsql stable as $$
declare v_today date := (now() at time zone 'Asia/Manila')::date;
        v_first date := coalesce(nullif(p_filter ->> 'from', '')::date, v_today - 29);
        v_last date := coalesce(nullif(p_filter ->> 'to', '')::date, v_today);
begin
  if v_last < v_first then raise exception 'The last date must not be before the first date.'; end if;
  if v_last - v_first > 366 then raise exception 'Choose at most one year at a time.'; end if;
  w_from := v_first::timestamp at time zone 'Asia/Manila';
  w_to := (v_last + 1)::timestamp at time zone 'Asia/Manila';
end; $$;

-- who did it, for something a teacher did (the action log otherwise names an administrator)
create or replace function public._bridging_log_as(p_name text, p_action text, p_target text default '', p_details jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.bridging_audit_log (admin_name, action, target, details) values (coalesce(nullif(btrim(p_name), ''), 'Unknown'), p_action, coalesce(p_target, ''), coalesce(p_details, '{}'::jsonb));
$$;

-- ── 2. The dashboard ─────────────────────────────────────────
create or replace function public.bridging_admin_dashboard(p_filter jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_ids uuid[]; v_from timestamptz; v_to timestamptz; v_subject text := nullif(p_filter ->> 'subject', ''); v_topic uuid := nullif(p_filter ->> 'topic', '')::uuid;
  v_out jsonb;
begin
  perform public._bridging_require_admin();
  select w_from, w_to into v_from, v_to from public._bridging_window(p_filter);
  v_ids := public._bridging_filtered_students(p_filter);

  v_out := jsonb_build_object(
    'registered', cardinality(v_ids),
    'newStudents', (select count(*) from public.bridging_profiles p where p.user_id = any (v_ids) and p.created_at >= v_from and p.created_at < v_to),
    -- tests are not split by subject, so they are left out when a subject is chosen
    'testsHidden', v_subject is not null);

  v_out := v_out || (
    select jsonb_build_object('active', count(distinct a.student_id), 'answers', count(*))
    from public.bridging_quiz_attempts a join public.bridging_quiz_items i on i.attempt_id = a.id
    where a.student_id = any (v_ids) and i.answered_at >= v_from and i.answered_at < v_to and (v_subject is null or (a.kind = 'quest' and a.subject_key = v_subject)));

  v_out := v_out || (
    with done as (
      select a.student_id, a.subject_key, coalesce(a.set_id, a.id) as which, max(a.correct::numeric / greatest(a.total, 1)) as best
      from public.bridging_quiz_attempts a
      where a.student_id = any (v_ids) and a.kind = 'quest' and a.finished_at >= v_from and a.finished_at < v_to and (v_subject is null or a.subject_key = v_subject)
      group by a.student_id, a.subject_key, coalesce(a.set_id, a.id)
    ), tests as (
      select a.correct::numeric / greatest(a.total, 1) as score from public.bridging_quiz_attempts a
      where v_subject is null and a.student_id = any (v_ids) and a.kind = 'test' and a.finished_at >= v_from and a.finished_at < v_to
    )
    select jsonb_build_object(
      'questsDone', (select count(*) from done), 'questAverage', (select round(avg(best) * 100)::integer from done),
      'testsDone', (select count(*) from tests), 'testAverage', (select round(avg(score) * 100)::integer from tests),
      'subjects', (select coalesce(jsonb_agg(jsonb_build_object('subject', s.subject_key, 'quests', s.n, 'average', s.average) order by s.subject_key), '[]'::jsonb)
                   from (select subject_key, count(*) as n, round(avg(best) * 100)::integer as average from done group by subject_key) s)));

  -- active students and answers on each day
  v_out := v_out || jsonb_build_object('days', (
    select coalesce(jsonb_agg(jsonb_build_object('date', to_char(d.day, 'YYYY-MM-DD'), 'active', coalesce(x.active, 0), 'answers', coalesce(x.answers, 0)) order by d.day), '[]'::jsonb)
    from generate_series((v_from at time zone 'Asia/Manila')::date, ((v_to - interval '1 second') at time zone 'Asia/Manila')::date, interval '1 day') as d(day)
    left join (
      select (i.answered_at at time zone 'Asia/Manila')::date as day, count(distinct a.student_id) as active, count(*) as answers
      from public.bridging_quiz_attempts a join public.bridging_quiz_items i on i.attempt_id = a.id
      where a.student_id = any (v_ids) and i.answered_at >= v_from and i.answered_at < v_to and (v_subject is null or (a.kind = 'quest' and a.subject_key = v_subject))
      group by 1) x on x.day = d.day::date));

  -- each post-test against the same student's latest pre-test before it (weekly with weekly, monthly with monthly, within 45 days)
  v_out := v_out || jsonb_build_object('prePost', case when v_subject is not null then '[]'::jsonb else (
    select coalesce(jsonb_agg(jsonb_build_object('kind', z.fam, 'pairs', z.n, 'pre', z.pre_avg, 'post', z.post_avg, 'change', z.change) order by z.fam), '[]'::jsonb)
    from (
      select fam, count(*) as n, round(avg(pre) * 100)::integer as pre_avg, round(avg(post) * 100)::integer as post_avg, round(avg(post - pre) * 100)::integer as change
      from (
        select split_part(p.test_type, '_', 1) as fam, p.correct::numeric / greatest(p.total, 1) as post,
          (select pr.correct::numeric / greatest(pr.total, 1) from public.bridging_quiz_attempts pr
            where pr.student_id = p.student_id and pr.kind = 'test' and pr.test_type = split_part(p.test_type, '_', 1) || '_pre'
              and pr.finished_at is not null and pr.finished_at < p.finished_at and pr.finished_at > p.finished_at - interval '45 days'
            order by pr.finished_at desc limit 1) as pre
        from public.bridging_quiz_attempts p
        where p.student_id = any (v_ids) and p.kind = 'test' and p.test_type in ('weekly_post', 'monthly_post') and p.finished_at >= v_from and p.finished_at < v_to) t
      where pre is not null group by fam) z) end);

  -- item analysis: each student's FIRST answer to a question in the dates, questions answered by at least 3 students
  v_out := v_out || jsonb_build_object('missed', (
    select coalesce(jsonb_agg(to_jsonb(m) order by m."wrongPercent" desc, m.answered desc, m.question), '[]'::jsonb) from (
      select q.id as "questionId", q.subject_key as subject, q.level, (select t.name from public.bridging_topics t where t.id = q.topic_id) as topic,
        (array_agg(ver.body order by ver.version desc))[1] as question,
        (array_agg((select c ->> 'text' from jsonb_array_elements(ver.choices) c where c ->> 'key' = ver.correct) order by ver.version desc))[1] as answer,
        count(*) as answered, count(*) filter (where not f.was_right) as wrong, round(100.0 * count(*) filter (where not f.was_right) / count(*))::integer as "wrongPercent"
      from (
        select distinct on (a.student_id, i.question_id) a.student_id, i.question_id, i.version_id, (i.chosen = x.correct) as was_right
        from public.bridging_quiz_attempts a
        join public.bridging_quiz_items i on i.attempt_id = a.id and i.chosen is not null
        join public.bridging_question_versions x on x.id = i.version_id
        where a.student_id = any (v_ids) and i.answered_at >= v_from and i.answered_at < v_to
        order by a.student_id, i.question_id, i.answered_at
      ) f
      join public.bridging_questions q on q.id = f.question_id and (v_subject is null or q.subject_key = v_subject) and (v_topic is null or q.topic_id = v_topic)
      join public.bridging_question_versions ver on ver.id = f.version_id
      group by q.id having count(*) >= 3 and count(*) filter (where not f.was_right) > 0
      order by 9 desc, 7 desc limit 20) m));

  -- students who need help (always the last 30 days and last 7 days, whatever the dates)
  v_out := v_out || (
    with q30 as (
      select b.student_id, count(*) as n, avg(b.best) as average from public._bridging_best_quests(v_ids, now() - interval '30 days') b group by b.student_id
    ), seen as (
      select a.student_id, max(i.answered_at) as at from public.bridging_quiz_attempts a join public.bridging_quiz_items i on i.attempt_id = a.id
      where a.student_id = any (v_ids) group by a.student_id
    ), help as (
      select p.user_id, p.last_name || ', ' || p.first_name as name, p.level,
        coalesce((select s.name from public.bridging_schools s where s.id = p.school_id), p.requested_school_name) as school,
        (select coalesce(t.last_name || ', ' || t.first_name, k.teacher_name) from public.bridging_links k left join public.bridging_profiles t on t.user_id = k.teacher_id where k.student_id = p.user_id and k.status in ('confirmed', 'pending')) as teacher,
        round(q30.average * 100)::integer as average, q30.n as quests, seen.at as last_active,
        array_remove(array[case when q30.n >= 3 and q30.average < 0.6 then 'low scores' end,
                           case when (seen.at is null or seen.at < now() - interval '7 days') and p.created_at < now() - interval '7 days' then 'no activity for 7 days' end], null) as reasons
      from public.bridging_profiles p left join q30 on q30.student_id = p.user_id left join seen on seen.student_id = p.user_id
      where p.user_id = any (v_ids)
    )
    select jsonb_build_object(
      'helpCount', (select count(*) from help where cardinality(reasons) > 0),
      'help', (select coalesce(jsonb_agg(jsonb_build_object('userId', h.user_id, 'name', h.name, 'level', h.level, 'school', h.school, 'teacher', h.teacher,
                  'average', h.average, 'quests', h.quests, 'lastActive', h.last_active, 'reasons', h.reasons) order by h.average nulls last, h.last_active nulls first), '[]'::jsonb)
               from (select * from help where cardinality(reasons) > 0 order by average nulls last, last_active nulls first limit 50) h)));
  return v_out;
end; $$;

-- ── 3. One student ───────────────────────────────────────────
create or replace function public.bridging_admin_student(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare p public.bridging_profiles%rowtype;
begin
  perform public._bridging_require_admin();
  select * into p from public.bridging_profiles x where x.user_id = p_user and x.role = 'student';
  if not found then raise exception 'That student was not found.'; end if;
  return jsonb_build_object(
    'name', p.last_name || ', ' || p.first_name, 'username', p.username, 'level', p.level, 'status', p.status, 'createdAt', p.created_at,
    'school', coalesce((select s.name from public.bridging_schools s where s.id = p.school_id), p.requested_school_name),
    'teacher', (select coalesce(t.last_name || ', ' || t.first_name, k.teacher_name) || ' (' || k.status || ')' from public.bridging_links k left join public.bridging_profiles t on t.user_id = k.teacher_id where k.student_id = p.user_id),
    'lastActive', (select max(i.answered_at) from public.bridging_quiz_attempts a join public.bridging_quiz_items i on i.attempt_id = a.id where a.student_id = p.user_id),
    'minutes30', public._bridging_minutes(p.user_id, now() - interval '30 days'),
    'days', (select coalesce(jsonb_agg(jsonb_build_object('date', to_char(d.day, 'YYYY-MM-DD'), 'answers', coalesce(x.n, 0)) order by d.day), '[]'::jsonb)
             from generate_series((now() at time zone 'Asia/Manila')::date - 89, (now() at time zone 'Asia/Manila')::date, interval '1 day') as d(day)
             left join (select (i.answered_at at time zone 'Asia/Manila')::date as day, count(*) as n from public.bridging_quiz_attempts a join public.bridging_quiz_items i on i.attempt_id = a.id
                        where a.student_id = p.user_id and i.answered_at >= now() - interval '91 days' group by 1) x on x.day = d.day::date),
    'quests', (select coalesce(jsonb_agg(to_jsonb(x) order by x.date desc, x.subject), '[]'::jsonb) from (
        select to_char(max(a.quest_date), 'YYYY-MM-DD') as date, max(a.subject_key) as subject, max(a.tier) as tier, count(*) as tries,
          (array_agg(a.correct order by a.correct::numeric / greatest(a.total, 1) desc))[1] as correct, (array_agg(a.total order by a.correct::numeric / greatest(a.total, 1) desc))[1] as total
        from public.bridging_quiz_attempts a where a.student_id = p.user_id and a.kind = 'quest' and exists (select 1 from public.bridging_quiz_items i where i.attempt_id = a.id and i.chosen is not null)
        group by coalesce(a.set_id, a.id) order by max(a.quest_date) desc limit 90) x),
    'tests', (select coalesce(jsonb_agg(jsonb_build_object('title', a.title, 'testType', a.test_type, 'correct', a.correct, 'total', a.total, 'at', a.finished_at) order by a.finished_at desc), '[]'::jsonb)
              from public.bridging_quiz_attempts a where a.student_id = p.user_id and a.kind = 'test' and a.finished_at is not null));
end; $$;

-- ── 4. Exports (the administrator's own copy of personal data: each one is written to the action log) ──
create or replace function public.bridging_admin_export_students(p_filter jsonb default '{}'::jsonb, p_limit integer default 1000, p_offset integer default 0)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_ids uuid[]; v_from timestamptz; v_to timestamptz; v_total integer; v_rows jsonb;
begin
  perform public._bridging_require_admin();
  select w_from, w_to into v_from, v_to from public._bridging_window(p_filter);
  v_ids := public._bridging_filtered_students(p_filter);
  v_total := cardinality(v_ids);
  select coalesce(jsonb_agg(r order by r.name), '[]'::jsonb) into v_rows from (
    select p.last_name || ', ' || p.first_name as name, p.username, p.level, p.created_at as "registeredAt",
      coalesce((select s.name from public.bridging_schools s where s.id = p.school_id), p.requested_school_name) as school,
      (select coalesce(t.last_name || ', ' || t.first_name, k.teacher_name) from public.bridging_links k left join public.bridging_profiles t on t.user_id = k.teacher_id where k.student_id = p.user_id and k.status in ('confirmed', 'pending')) as teacher,
      (select max(i.answered_at) from public.bridging_quiz_attempts a join public.bridging_quiz_items i on i.attempt_id = a.id where a.student_id = p.user_id) as "lastActive",
      (select count(distinct coalesce(a.set_id, a.id)) from public.bridging_quiz_attempts a where a.student_id = p.user_id and a.kind = 'quest' and a.finished_at >= v_from and a.finished_at < v_to) as quests,
      (select round(avg(b.best) * 100)::integer from (
         select max(a.correct::numeric / greatest(a.total, 1)) as best from public.bridging_quiz_attempts a
         where a.student_id = p.user_id and a.kind = 'quest' and a.finished_at >= v_from and a.finished_at < v_to group by coalesce(a.set_id, a.id)) b) as "questAverage",
      (select count(*) from public.bridging_quiz_attempts a where a.student_id = p.user_id and a.kind = 'test' and a.finished_at >= v_from and a.finished_at < v_to) as tests,
      (select round(avg(a.correct::numeric / greatest(a.total, 1)) * 100)::integer from public.bridging_quiz_attempts a
         where a.student_id = p.user_id and a.kind = 'test' and a.finished_at >= v_from and a.finished_at < v_to) as "testAverage",
      public._bridging_minutes(p.user_id, now() - interval '30 days') as minutes30
    from public.bridging_profiles p where p.user_id = any (v_ids) order by lower(p.last_name), lower(p.first_name), p.user_id
    offset greatest(coalesce(p_offset, 0), 0) limit least(greatest(coalesce(p_limit, 1000), 1), 1000)) r;
  if coalesce(p_offset, 0) = 0 then perform public._bridging_log('exported students', v_total || ' student(s)', p_filter); end if;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end; $$;

-- item analysis for every question that was answered in the dates (no minimum number of students)
create or replace function public.bridging_admin_export_questions(p_filter jsonb default '{}'::jsonb, p_limit integer default 2000, p_offset integer default 0)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_ids uuid[]; v_from timestamptz; v_to timestamptz; v_subject text := nullif(p_filter ->> 'subject', ''); v_topic uuid := nullif(p_filter ->> 'topic', '')::uuid; v_total integer; v_rows jsonb;
begin
  perform public._bridging_require_admin();
  select w_from, w_to into v_from, v_to from public._bridging_window(p_filter);
  v_ids := public._bridging_filtered_students(p_filter);
  with per as (
    select q.id as question_id, q.subject_key, q.level, q.tier, q.topic_id, f.version_id, f.was_right
    from (
      select distinct on (a.student_id, i.question_id) a.student_id, i.question_id, i.version_id, (i.chosen = x.correct) as was_right
      from public.bridging_quiz_attempts a join public.bridging_quiz_items i on i.attempt_id = a.id and i.chosen is not null
      join public.bridging_question_versions x on x.id = i.version_id
      where a.student_id = any (v_ids) and i.answered_at >= v_from and i.answered_at < v_to
      order by a.student_id, i.question_id, i.answered_at) f
    join public.bridging_questions q on q.id = f.question_id and (v_subject is null or q.subject_key = v_subject) and (v_topic is null or q.topic_id = v_topic)
  ), grouped as (
    select question_id, max(subject_key) as subject, max(level) as level, max(tier) as tier, (array_agg(topic_id))[1] as topic_id,
      (array_agg(version_id order by (select v.version from public.bridging_question_versions v where v.id = per.version_id) desc))[1] as version_id,
      count(*) as answered, count(*) filter (where not was_right) as wrong
    from per group by question_id
  )
  select (select count(*) from grouped),
    (select coalesce(jsonb_agg(jsonb_build_object('subject', g.subject, 'level', g.level, 'tier', g.tier, 'topic', (select t.name from public.bridging_topics t where t.id = g.topic_id),
        'question', ver.body, 'answer', (select c ->> 'text' from jsonb_array_elements(ver.choices) c where c ->> 'key' = ver.correct),
        'answered', g.answered, 'wrong', g.wrong, 'wrongPercent', round(100.0 * g.wrong / g.answered)::integer) order by round(100.0 * g.wrong / g.answered) desc, g.answered desc), '[]'::jsonb)
     from (select * from grouped order by round(100.0 * wrong / answered) desc, answered desc offset greatest(coalesce(p_offset, 0), 0) limit least(greatest(coalesce(p_limit, 2000), 1), 2000)) g
     join public.bridging_question_versions ver on ver.id = g.version_id)
  into v_total, v_rows;
  if coalesce(p_offset, 0) = 0 then perform public._bridging_log('exported question analysis', v_total || ' question(s)', p_filter); end if;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end; $$;

-- written by the screen after the older people export (that function only reads)
create or replace function public.bridging_admin_note_export(p_what text, p_rows integer)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._bridging_require_admin();
  perform public._bridging_log('exported ' || left(coalesce(p_what, 'a list'), 60), coalesce(p_rows, 0) || ' row(s)');
end; $$;

-- ── 5. A teacher gives a temporary password to a student they confirmed ──
create or replace function public.bridging_teacher_can_reset(p_student uuid)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare me public.bridging_profiles%rowtype := public._bridging_teacher();
begin
  return exists (select 1 from public._bridging_class(me.user_id) c where c.user_id = p_student);
end; $$;

create or replace function public.bridging_teacher_after_reset(p_student uuid)
returns void language plpgsql security definer set search_path = public as $$
declare me public.bridging_profiles%rowtype := public._bridging_teacher();
begin
  if not exists (select 1 from public._bridging_class(me.user_id) c where c.user_id = p_student) then raise exception 'That student is not in your list.'; end if;
  update public.bridging_profiles set must_change_password = true, updated_at = now() where user_id = p_student;
  update public.bridging_requests set status = 'done', handled_at = now() where user_id = p_student and kind = 'password_reset' and status = 'open';
  perform public._bridging_log_as('Teacher ' || me.first_name || ' ' || me.last_name, 'reset a student''s password', public._bridging_person_label(p_student));
end; $$;

-- ── 6. Access ────────────────────────────────────────────────
revoke all on function public._bridging_filtered_students(jsonb), public._bridging_window(jsonb), public._bridging_log_as(text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.bridging_admin_dashboard(jsonb), public.bridging_admin_student(uuid), public.bridging_admin_export_students(jsonb, integer, integer),
  public.bridging_admin_export_questions(jsonb, integer, integer), public.bridging_admin_note_export(text, integer),
  public.bridging_teacher_can_reset(uuid), public.bridging_teacher_after_reset(uuid) from public, anon, authenticated;
grant execute on function public.bridging_admin_dashboard(jsonb), public.bridging_admin_student(uuid), public.bridging_admin_export_students(jsonb, integer, integer),
  public.bridging_admin_export_questions(jsonb, integer, integer), public.bridging_admin_note_export(text, integer),
  public.bridging_teacher_can_reset(uuid), public.bridging_teacher_after_reset(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
