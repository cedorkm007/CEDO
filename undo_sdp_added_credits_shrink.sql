-- UNDO of supabase_migration_sdp_added_credits_shrink.sql: every added amount goes back to the amount that was approved, the automatic update is removed, and the table is as before.
-- Safe to run twice. Nothing else is touched.
begin;

drop trigger if exists a_sdp_debts_refresh_on_attendance on public.sdp_attendance;
drop trigger if exists a_sdp_debts_refresh_on_reserved on public.sdp_reserved_credits;
drop trigger if exists sdp_debts_set_original on public.sdp_reconsideration_debts;
drop function if exists public._sdp_debts_refresh_trg();
drop function if exists public._sdp_debts_refresh(text[]);
drop function if exists public._sdp_debts_set_original();

do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'sdp_reconsideration_debts' and column_name = 'original_amount') then
    update public.sdp_reconsideration_debts set amount = original_amount where original_amount is not null and original_amount > 0 and amount is distinct from original_amount;
  end if;
end $$;

drop index if exists public.sdp_reconsideration_debts_scholar_idx;
alter table public.sdp_reconsideration_debts drop constraint if exists sdp_reconsideration_debts_amount_check;
alter table public.sdp_reconsideration_debts add constraint sdp_reconsideration_debts_amount_check check (amount > 0);
alter table public.sdp_reconsideration_debts drop column if exists original_amount;

notify pgrst, 'reload schema';
commit;
