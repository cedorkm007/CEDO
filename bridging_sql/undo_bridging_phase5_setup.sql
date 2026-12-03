-- undo_bridging_phase5_setup.sql  (BRIDGING project only)
-- Removes the monitoring dashboard, the student view, the exports and the teachers' password reset. Nothing students, teachers or administrators entered is erased.
begin;

do $$ begin
  if to_regclass('public.scholars') is not null then raise exception 'STOPPED, nothing changed: this is your MAIN CEDO database.'; end if;
end $$;

drop function if exists public.bridging_admin_dashboard(jsonb);
drop function if exists public.bridging_admin_student(uuid);
drop function if exists public.bridging_admin_export_students(jsonb, integer, integer);
drop function if exists public.bridging_admin_export_questions(jsonb, integer, integer);
drop function if exists public.bridging_admin_note_export(text, integer);
drop function if exists public.bridging_teacher_can_reset(uuid);
drop function if exists public.bridging_teacher_after_reset(uuid);
drop function if exists public._bridging_log_as(text, text, text, jsonb);
drop function if exists public._bridging_filtered_students(jsonb);
drop function if exists public._bridging_window(jsonb);

notify pgrst, 'reload schema';
commit;
