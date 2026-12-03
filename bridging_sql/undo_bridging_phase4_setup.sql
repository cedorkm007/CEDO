-- undo_bridging_phase4_setup.sql  (BRIDGING project only)
-- Removes the teacher side's functions and the eight switches. Nothing students did is erased, and confirmed or declined teacher links are kept.
begin;

do $$ begin
  if to_regprocedure('public.bridging_admin_dashboard(jsonb)') is not null then raise exception 'STOPPED, nothing changed: run undo_bridging_phase5_setup.sql first.'; end if;
end $$;

do $$ begin
  if to_regclass('public.scholars') is not null then raise exception 'STOPPED, nothing changed: this is your MAIN CEDO database.'; end if;
end $$;

drop function if exists public.bridging_admin_teacher_view();
drop function if exists public.bridging_admin_set_teacher_view(text, boolean);
drop function if exists public.bridging_teacher_home();
drop function if exists public.bridging_teacher_decide(uuid, boolean);
drop function if exists public.bridging_teacher_remove(uuid);
drop function if exists public.bridging_teacher_student(uuid);
drop function if exists public.bridging_teacher_class();
drop function if exists public.bridging_teacher_export();
drop function if exists public._bridging_summary(public.bridging_profiles);
drop function if exists public._bridging_switches();
drop function if exists public._bridging_minutes(uuid, timestamptz);
drop function if exists public._bridging_best_quests(uuid[], timestamptz);
drop function if exists public._bridging_class(uuid);
drop function if exists public._bridging_teacher();
drop function if exists public._bridging_shows(text);
drop index if exists public.bridging_quiz_attempts_recent;
drop table if exists public.bridging_teacher_view;

notify pgrst, 'reload schema';
commit;
