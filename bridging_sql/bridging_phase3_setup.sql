-- ─────────────────────────────────────────────────────────────
-- bridging_phase3_setup.sql
-- KAGAY-ANON BRIDGING APPLICATION, PHASE 3: students take quests and tests.
-- RUN THIS IN THE BRIDGING SUPABASE PROJECT ONLY, after the Phase 1 and Phase 2 files. Safe to run twice. Undo: undo_bridging_phase3_setup.sql
--
--   * A daily quest is open only on its date. Students may retake it that day as often as they like; the best score counts.
--   * A weekly or monthly test is taken once. The score shows when it is submitted; the correct answers and explanations only after the test closes.
--   * Every answer is saved as it is given, and keeps the wording the student saw even if the question is edited later.
--   * Students can only see their own answers and scores, and never a correct answer before they have answered. All times are Philippine time.
-- ─────────────────────────────────────────────────────────────

begin;

do $$ begin
  if to_regclass('public.scholars') is not null or to_regclass('public.school_accounts') is not null then
    raise exception 'STOPPED, nothing changed: this is your MAIN CEDO database. Run this file in the Bridging project.';
  end if;
  if to_regclass('public.bridging_sets') is null then raise exception 'STOPPED, nothing changed: run bridging_phase2_setup.sql first.'; end if;
end $$;

-- ── 1. Tables ────────────────────────────────────────────────
create table if not exists public.bridging_quiz_attempts (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.bridging_profiles(user_id) on delete cascade,
  set_id uuid references public.bridging_sets(id) on delete set null,
  kind text not null check (kind in ('quest', 'test')),
  level text not null,
  subject_key text,                                   -- quests
  tier text,                                          -- quests
  test_type text,                                     -- tests
  title text not null default '',
  quest_date date,                                    -- quests
  total integer not null,
  correct integer not null default 0,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
-- tests: when the answers may be seen (the closing time when the test was started; a later change of the closing time counts instead)
alter table public.bridging_quiz_attempts add column if not exists answers_at timestamptz;
create index if not exists bridging_quiz_attempts_mine on public.bridging_quiz_attempts (student_id, set_id);
create index if not exists bridging_quiz_attempts_set on public.bridging_quiz_attempts (set_id);
-- never two unfinished tries of the same set, and never two tries at all of a test
create unique index if not exists bridging_quiz_attempts_open on public.bridging_quiz_attempts (student_id, set_id) where finished_at is null;
create unique index if not exists bridging_quiz_attempts_one_test on public.bridging_quiz_attempts (student_id, set_id) where kind = 'test';

create table if not exists public.bridging_quiz_items (
  attempt_id uuid not null references public.bridging_quiz_attempts(id) on delete cascade,
  position integer not null,
  question_id uuid not null references public.bridging_questions(id),
  version_id uuid not null references public.bridging_question_versions(id),   -- the wording this student saw
  chosen text,
  is_correct boolean,
  answered_at timestamptz,
  primary key (attempt_id, position)
);

create index if not exists bridging_sets_for_students on public.bridging_sets (level, kind, opens_at) where status = 'published';

-- ── 2. Helpers ───────────────────────────────────────────────
create or replace function public._bridging_student()
returns public.bridging_profiles language plpgsql stable security definer set search_path = public as $$
declare v public.bridging_profiles%rowtype := public._bridging_me();
begin
  if v.role <> 'student' then raise exception 'Quests and tests are for students.'; end if;
  return v;
end; $$;

create or replace function public._bridging_set_open(s public.bridging_sets)
returns boolean language sql stable as $$
  select s.status = 'published'
    and (s.kind = 'test' or s.opens_at is not null)
    and (s.opens_at is null or s.opens_at <= now())
    and (s.closes_at is null or s.closes_at > now());
$$;

-- the published questions of a set
create or replace function public._bridging_set_size(p_set uuid)
returns integer language sql stable security definer set search_path = public as $$
  select count(*)::integer from public.bridging_set_items i join public.bridging_questions q on q.id = i.question_id
  where i.set_id = p_set and q.status = 'published' and q.archived_at is null;
$$;

create or replace function public._bridging_grade(p_attempt uuid, p_at timestamptz)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.bridging_quiz_items i set is_correct = coalesce(i.chosen = v.correct, false)
    from public.bridging_question_versions v where i.attempt_id = p_attempt and v.id = i.version_id;
  update public.bridging_quiz_attempts a set finished_at = p_at,
    correct = (select count(*) from public.bridging_quiz_items i where i.attempt_id = a.id and i.is_correct)
    where a.id = p_attempt;
end; $$;

-- Tries left unfinished when their quest or test closed are marked with what was answered in time.
create or replace function public._bridging_finish_due(p_student uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select a.id, s.closes_at from public.bridging_quiz_attempts a join public.bridging_sets s on s.id = a.set_id
    where a.student_id = p_student and a.finished_at is null and s.closes_at <= now()
  loop
    perform public._bridging_grade(r.id, r.closes_at);
  end loop;
end; $$;

create or replace function public._bridging_test_title(p_title text, p_type text)
returns text language sql immutable as $$
  select coalesce(nullif(btrim(p_title), ''), case p_type when 'weekly_pre' then 'Weekly pre-test' when 'weekly_post' then 'Weekly post-test'
    when 'monthly_pre' then 'Monthly pre-test' else 'Monthly post-test' end);
$$;

-- ── 3. What the student sees ─────────────────────────────────
-- Home: today's quests, tests open now, this month's calendar, averages per subject and the latest results.
create or replace function public.bridging_home()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me public.bridging_profiles%rowtype := public._bridging_student();
  v_today date := (now() at time zone 'Asia/Manila')::date;
  v_month date := date_trunc('month', now() at time zone 'Asia/Manila')::date;
begin
  perform public._bridging_finish_due(me.user_id);
  return jsonb_build_object(
    'today', to_char(v_today, 'YYYY-MM-DD'),
    'quests', (select coalesce(jsonb_agg(jsonb_build_object(
        'setId', s.id, 'subject', s.subject_key, 'tier', s.tier, 'title', s.set_label, 'questions', public._bridging_set_size(s.id),
        'tries', (select count(*) from public.bridging_quiz_attempts a where a.student_id = me.user_id and a.set_id = s.id and a.finished_at is not null),
        'best', (select jsonb_build_object('correct', a.correct, 'total', a.total) from public.bridging_quiz_attempts a
                   where a.student_id = me.user_id and a.set_id = s.id order by a.correct::numeric / greatest(a.total, 1) desc, a.started_at limit 1),
        'resume', (select a.id from public.bridging_quiz_attempts a where a.student_id = me.user_id and a.set_id = s.id and a.finished_at is null)
      ) order by s.subject_key, array_position(array['easy', 'intermediate', 'difficult'], s.tier), s.set_label), '[]'::jsonb)
      from public.bridging_sets s where s.kind = 'quest' and s.level = me.level and public._bridging_set_open(s) and public._bridging_set_size(s.id) > 0),
    'tests', (select coalesce(jsonb_agg(jsonb_build_object('setId', s.id, 'title', public._bridging_test_title(s.title, s.test_type), 'closesAt', s.closes_at) order by s.closes_at nulls last), '[]'::jsonb)
      from public.bridging_sets s where s.kind = 'test' and s.level = me.level and public._bridging_set_open(s) and public._bridging_set_size(s.id) > 0
        and not exists (select 1 from public.bridging_quiz_attempts a where a.student_id = me.user_id and a.set_id = s.id and a.finished_at is not null)),
    'month', (select coalesce(jsonb_agg(jsonb_build_object('date', to_char(d.day, 'YYYY-MM-DD'), 'sets', d.sets, 'done', d.done) order by d.day), '[]'::jsonb) from (
      select (s.opens_at at time zone 'Asia/Manila')::date as day, count(*) as sets,
             count(*) filter (where exists (select 1 from public.bridging_quiz_attempts a where a.student_id = me.user_id and a.set_id = s.id and a.finished_at is not null)) as done
      from public.bridging_sets s
      where s.kind = 'quest' and s.level = me.level and s.status = 'published' and s.opens_at <= now()
        and s.opens_at >= v_month::timestamp at time zone 'Asia/Manila' and public._bridging_set_size(s.id) > 0
      group by 1) d),
    'subjects', (select coalesce(jsonb_agg(jsonb_build_object('subject', x.subject_key, 'quests', x.n, 'average', x.average) order by x.subject_key), '[]'::jsonb) from (
      select b.subject_key, count(*) as n, round(avg(b.best) * 100)::integer as average from (
        select a.subject_key, coalesce(a.set_id, a.id) as which, max(a.correct::numeric / greatest(a.total, 1)) as best
        from public.bridging_quiz_attempts a where a.student_id = me.user_id and a.kind = 'quest'
          and exists (select 1 from public.bridging_quiz_items i where i.attempt_id = a.id and i.chosen is not null)
        group by a.subject_key, coalesce(a.set_id, a.id)) b
      group by b.subject_key) x),
    'recent', (select coalesce(jsonb_agg(to_jsonb(r) order by r."startedAt" desc), '[]'::jsonb) from (
      select a.id as "attemptId", a.subject_key as subject, a.tier, a.title, to_char(a.quest_date, 'YYYY-MM-DD') as date, a.correct, a.total, a.started_at as "startedAt"
      from public.bridging_quiz_attempts a where a.student_id = me.user_id and a.kind = 'quest' and a.finished_at is not null
      order by a.started_at desc limit 10) r));
end; $$;

-- Tests of the student's level: open now, coming, and the ones already taken or closed.
create or replace function public.bridging_tests()
returns jsonb language plpgsql security definer set search_path = public as $$
declare me public.bridging_profiles%rowtype := public._bridging_student();
begin
  perform public._bridging_finish_due(me.user_id);
  return (
    with mine as (
      select a.* from public.bridging_quiz_attempts a where a.student_id = me.user_id and a.kind = 'test'
    ), listed as (
      select s.id as set_id, public._bridging_test_title(s.title, s.test_type) as title, s.test_type, s.opens_at, s.closes_at,
        case when public._bridging_set_open(s) then 'open' when s.opens_at > now() then 'upcoming' else 'closed' end as state,
        public._bridging_set_size(s.id) as questions, a.id as attempt_id, a.finished_at, a.correct, a.total
      from public.bridging_sets s left join mine a on a.set_id = s.id
      where s.kind = 'test' and ((s.level = me.level and s.status = 'published' and public._bridging_set_size(s.id) > 0) or a.id is not null)
      union all
      -- taken tests whose schedule was removed since
      select null, a.title, a.test_type, null, null, 'closed', a.total, a.id, a.finished_at, a.correct, a.total from mine a where a.set_id is null
    )
    select coalesce(jsonb_agg(jsonb_build_object('setId', l.set_id, 'title', l.title, 'testType', l.test_type, 'opensAt', l.opens_at, 'closesAt', l.closes_at,
        'state', l.state, 'questions', l.questions,
        'attempt', case when l.attempt_id is null then null else jsonb_build_object('id', l.attempt_id, 'finished', l.finished_at is not null,
          'correct', case when l.finished_at is not null then l.correct end, 'total', l.total) end)
      order by array_position(array['open', 'upcoming', 'closed'], l.state), case when l.state = 'closed' then null else coalesce(l.opens_at, l.closes_at) end, coalesce(l.finished_at, l.closes_at) desc nulls last), '[]'::jsonb)
    from (select * from listed order by array_position(array['open', 'upcoming', 'closed'], state), coalesce(finished_at, closes_at) desc nulls last limit 60) l);
end; $$;

-- Starts a quest or test, or goes back to the unfinished try. Returns the try's id.
create or replace function public.bridging_start(p_set uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare me public.bridging_profiles%rowtype := public._bridging_student(); s public.bridging_sets%rowtype; v_id uuid; v_total integer;
begin
  perform public._bridging_finish_due(me.user_id);
  select * into s from public.bridging_sets x where x.id = p_set;
  if not found or s.level <> me.level then raise exception 'That is not available for your level.'; end if;
  if not public._bridging_set_open(s) then
    raise exception '%', case s.kind when 'quest' then 'This quest is not open. A daily quest is open only on its date.' else 'This test is not open.' end;
  end if;
  select a.id into v_id from public.bridging_quiz_attempts a where a.student_id = me.user_id and a.set_id = s.id and a.finished_at is null;
  if v_id is not null then return v_id; end if;
  if s.kind = 'test' and exists (select 1 from public.bridging_quiz_attempts a where a.student_id = me.user_id and a.set_id = s.id) then
    raise exception 'You have already taken this test.';
  end if;
  v_total := public._bridging_set_size(s.id);
  if v_total = 0 then raise exception 'There are no questions here yet.'; end if;
  begin
    insert into public.bridging_quiz_attempts (student_id, set_id, kind, level, subject_key, tier, test_type, title, quest_date, total, answers_at)
    values (me.user_id, s.id, s.kind, s.level, s.subject_key, s.tier, s.test_type,
            case s.kind when 'quest' then s.set_label else public._bridging_test_title(s.title, s.test_type) end,
            case s.kind when 'quest' then (s.opens_at at time zone 'Asia/Manila')::date end, v_total, case s.kind when 'test' then s.closes_at end)
    returning id into v_id;
  exception when unique_violation then          -- two taps at the same moment
    select a.id into v_id from public.bridging_quiz_attempts a where a.student_id = me.user_id and a.set_id = s.id order by a.started_at desc limit 1;
    return v_id;
  end;
  insert into public.bridging_quiz_items (attempt_id, position, question_id, version_id)
    select v_id, row_number() over (order by i.position), q.id, v.id
    from public.bridging_set_items i
    join public.bridging_questions q on q.id = i.question_id and q.status = 'published' and q.archived_at is null
    join public.bridging_question_versions v on v.question_id = q.id and v.version = q.version
    where i.set_id = s.id;
  return v_id;
end; $$;

-- One try with its questions. The correct answer and explanation are included only where the student may see them.
create or replace function public.bridging_attempt(p_attempt uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me public.bridging_profiles%rowtype := public._bridging_student(); a public.bridging_quiz_attempts%rowtype; s public.bridging_sets%rowtype;
  v_open boolean := false; v_answers_at timestamptz; v_all boolean;
begin
  perform public._bridging_finish_due(me.user_id);
  select * into a from public.bridging_quiz_attempts x where x.id = p_attempt and x.student_id = me.user_id;
  if not found then raise exception 'That was not found.'; end if;
  select * into s from public.bridging_sets x where x.id = a.set_id;
  if found then v_open := public._bridging_set_open(s); end if;
  v_answers_at := coalesce(s.closes_at, a.answers_at);
  -- every answer: a finished quest, or a finished test that has closed
  v_all := a.finished_at is not null and (a.kind = 'quest' or coalesce(v_answers_at <= now(), false));
  return jsonb_build_object('id', a.id, 'setId', a.set_id, 'kind', a.kind, 'title', a.title, 'subject', a.subject_key, 'tier', a.tier,
    'date', to_char(a.quest_date, 'YYYY-MM-DD'), 'total', a.total, 'finished', a.finished_at is not null,
    'correct', case when a.finished_at is not null or a.kind = 'quest' then a.correct end,
    'open', v_open, 'closesAt', s.closes_at,
    'revealed', v_all, 'answersAt', case when a.kind = 'test' and not v_all then v_answers_at end,
    'items', (select coalesce(jsonb_agg(jsonb_build_object('position', i.position, 'body', v.body, 'imagePath', v.image_path, 'choices', v.choices, 'chosen', i.chosen)
        || case when v_all or (a.kind = 'quest' and i.chosen is not null)
             then jsonb_build_object('answer', v.correct, 'explanation', v.explanation, 'isCorrect', coalesce(i.chosen = v.correct, false))
             else '{}'::jsonb end
        order by i.position), '[]'::jsonb)
      from public.bridging_quiz_items i join public.bridging_question_versions v on v.id = i.version_id where i.attempt_id = a.id));
end; $$;

-- Saves one answer. Quest: it is final and the result and explanation come back at once. Test: it can be changed until the test is submitted.
create or replace function public.bridging_answer(p_attempt uuid, p_position integer, p_choice text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me public.bridging_profiles%rowtype := public._bridging_student(); a public.bridging_quiz_attempts%rowtype; s public.bridging_sets%rowtype;
  i public.bridging_quiz_items%rowtype; v public.bridging_question_versions%rowtype;
begin
  select * into a from public.bridging_quiz_attempts x where x.id = p_attempt and x.student_id = me.user_id for update;
  if not found then raise exception 'That was not found.'; end if;
  select * into i from public.bridging_quiz_items x where x.attempt_id = a.id and x.position = p_position;
  if not found then raise exception 'That question was not found.'; end if;
  select * into v from public.bridging_question_versions x where x.id = i.version_id;
  -- a quest answer is given once; asking again (a slow connection) only returns the same result
  if not (a.kind = 'quest' and i.chosen is not null) then
    if a.finished_at is not null then raise exception 'This % is already finished.', a.kind; end if;
    select * into s from public.bridging_sets x where x.id = a.set_id;
    if not found or not public._bridging_set_open(s) then raise exception 'This % has closed.', a.kind; end if;
    if p_choice is null or not exists (select 1 from jsonb_array_elements(v.choices) c where c ->> 'key' = p_choice) then raise exception 'Choose one of the answers.'; end if;
    update public.bridging_quiz_items x set chosen = p_choice, answered_at = now(), is_correct = case when a.kind = 'quest' then p_choice = v.correct end
      where x.attempt_id = a.id and x.position = p_position;
    i.chosen := p_choice;
    if a.kind = 'quest' then
      update public.bridging_quiz_attempts x set
        correct = (select count(*) from public.bridging_quiz_items y where y.attempt_id = a.id and y.is_correct),
        finished_at = case when not exists (select 1 from public.bridging_quiz_items y where y.attempt_id = a.id and y.chosen is null) then now() end
        where x.id = a.id returning * into a;
    end if;
  end if;
  if a.kind = 'test' then return jsonb_build_object('chosen', i.chosen); end if;
  return jsonb_build_object('chosen', i.chosen, 'answer', v.correct, 'explanation', v.explanation, 'isCorrect', i.chosen = v.correct,
    'finished', a.finished_at is not null, 'correct', a.correct);
end; $$;

create or replace function public.bridging_submit(p_attempt uuid)
returns void language plpgsql security definer set search_path = public as $$
declare me public.bridging_profiles%rowtype := public._bridging_student(); a public.bridging_quiz_attempts%rowtype;
begin
  perform public._bridging_finish_due(me.user_id);
  select * into a from public.bridging_quiz_attempts x where x.id = p_attempt and x.student_id = me.user_id for update;
  if not found or a.kind <> 'test' then raise exception 'That test was not found.'; end if;
  if a.finished_at is not null then return; end if;
  if not exists (select 1 from public.bridging_sets s where s.id = a.set_id and public._bridging_set_open(s)) then raise exception 'This test has closed.'; end if;
  perform public._bridging_grade(a.id, now());
end; $$;

-- ── 4. Access ────────────────────────────────────────────────
-- Nobody reads or changes these tables directly: only through the functions above, which look at who is signed in.
alter table public.bridging_quiz_attempts enable row level security;
alter table public.bridging_quiz_items enable row level security;
revoke all on table public.bridging_quiz_attempts, public.bridging_quiz_items from public, anon, authenticated;

revoke all on function public._bridging_student(), public._bridging_set_open(public.bridging_sets), public._bridging_set_size(uuid), public._bridging_grade(uuid, timestamptz),
  public._bridging_finish_due(uuid), public._bridging_test_title(text, text) from public, anon, authenticated;
revoke all on function public.bridging_home(), public.bridging_tests(), public.bridging_start(uuid), public.bridging_attempt(uuid), public.bridging_answer(uuid, integer, text), public.bridging_submit(uuid)
  from public, anon, authenticated;
grant execute on function public.bridging_home(), public.bridging_tests(), public.bridging_start(uuid), public.bridging_attempt(uuid), public.bridging_answer(uuid, integer, text), public.bridging_submit(uuid)
  to authenticated;

notify pgrst, 'reload schema';
commit;
