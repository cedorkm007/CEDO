-- ─────────────────────────────────────────────────────────────
-- SCHOLAR RENEWAL > ONE SCHOLAR'S RENEWAL (the page that opens when a name is clicked, e.g. in Renewed): CONSULTATION SUMMARY.   Safe to run twice.   Undo: undo_renewal_consultation_summary.sql
-- Run AFTER supabase_migration_renewal_p3_appointments.sql (it only needs the Daily Records of the consultations).
--
-- WHAT IT DOES: adds one reading function, renewal_consultation_summary(record id). For ONE renewal it returns the consultations that were recorded for it (the Daily Records the consultation staff saved
-- after the scholar attended): the date, the way it was done (Office / Online ...), who consulted, the scholarship status recorded, the FAILED SUBJECTS / INC written down, the FINDINGS, the staff's REMARKS
-- (recommendations), and the days given to comply with an INC. The renewal page shows them in a new "Consultation summary" box. Same people as the page itself: the people who may view renewals.
-- NOTHING ELSE CHANGES: no table, no existing function. It only reads. Nothing is deleted.
-- ─────────────────────────────────────────────────────────────
do $$ begin
  if to_regprocedure('public.can_view_renewals()') is null or to_regprocedure('public._staff_display_name(uuid)') is null then
    raise exception 'STOPPED, nothing changed: run supabase_migration_renewal_p3_appointments.sql first.';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'scholar_counseling_records' and column_name = 'renewal_record_id') then
    raise exception 'STOPPED, nothing changed: run supabase_migration_renewal_p3_appointments.sql first (the Daily Records are not linked to renewals yet).';
  end if;
end $$;

create or replace function public.renewal_consultation_summary(p_record_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.can_view_renewals() then raise exception 'Not authorized to view renewal applications.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', c.id, 'date_visited', c.date_visited, 'visit_type', c.visit_type, 'staff', public._staff_display_name(c.consulted_by), 'status', c.status,
             'failed_subjects', c.failed_subjects, 'findings', c.findings, 'remarks', c.staff_recommendations, 'days_given', c.days_given) order by c.date_visited, c.created_at)
    from public.scholar_counseling_records c where c.renewal_record_id = p_record_id), '[]'::jsonb);
end;
$$;
revoke all on function public.renewal_consultation_summary(uuid) from public, anon;
grant execute on function public.renewal_consultation_summary(uuid) to authenticated;

notify pgrst, 'reload schema';
