-- Undo of supabase_migration_renewal_consultation_summary.sql: removes the reading function. Nothing else was changed, so nothing else is touched. Safe to run twice.
-- (The renewal page then simply does not show the "Consultation summary" box.)
drop function if exists public.renewal_consultation_summary(uuid);
notify pgrst, 'reload schema';
