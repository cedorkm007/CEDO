-- undo_consultation_probation_renewal_status.sql — removes the Renewal status column and filter of Probationary Monitoring (the list works as before, without them). Deletes no data.
begin;
drop function if exists public.scholar_probation_monitoring_renewal_page(text, text[], text, text[], text, text, integer, integer, integer, integer);
notify pgrst, 'reload schema';
commit;
