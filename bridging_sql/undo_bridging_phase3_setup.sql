-- undo_bridging_phase3_setup.sql  (BRIDGING project only)
-- Removes what Phase 3 added. THIS ERASES every quest and test result of every student. Questions, schedules and accounts are kept.
begin;

do $$ begin
  if to_regclass('public.bridging_teacher_view') is not null then raise exception 'STOPPED, nothing changed: run undo_bridging_phase4_setup.sql first.'; end if;
end $$;

do $$ begin
  if to_regclass('public.scholars') is not null then raise exception 'STOPPED, nothing changed: this is your MAIN CEDO database.'; end if;
end $$;

drop function if exists public.bridging_home();
drop function if exists public.bridging_tests();
drop function if exists public.bridging_start(uuid);
drop function if exists public.bridging_attempt(uuid);
drop function if exists public.bridging_answer(uuid, integer, text);
drop function if exists public.bridging_submit(uuid);
drop function if exists public._bridging_finish_due(uuid);
drop function if exists public._bridging_grade(uuid, timestamptz);
drop function if exists public._bridging_set_size(uuid);
drop function if exists public._bridging_set_open(public.bridging_sets);
drop function if exists public._bridging_test_title(text, text);
drop function if exists public._bridging_student();
drop index if exists public.bridging_sets_for_students;
drop table if exists public.bridging_quiz_items, public.bridging_quiz_attempts;

notify pgrst, 'reload schema';
commit;
