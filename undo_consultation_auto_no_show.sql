-- ─────────────────────────────────────────────────────────────
-- undo_consultation_auto_no_show.sql
-- Turns OFF the automatic No-show of supabase_migration_consultation_auto_no_show.sql.   Safe to run twice.
--
-- Appointments already marked No-show STAY marked (nothing is deleted or changed), and a wrong automatic one can still be
-- corrected with "They did attend": for that reason the auto_no_show column and the marking function are kept.
-- ─────────────────────────────────────────────────────────────
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(j.jobid) from cron.job j where j.jobname = 'consultation-auto-no-show';
  end if;
end $$;

drop function if exists public.consultation_auto_no_show(boolean);
drop function if exists public._consult_no_show_due(timestamptz);

notify pgrst, 'reload schema';

select 'Automatic No-show is OFF. Mark attendance by hand as before.' as result;
