-- ─────────────────────────────────────────────────────────────
-- supabase_migration_sdp_added_credits_shrink.sql
-- SDP: THE CREDITS ADDED TO A REQUIREMENT SHRINK AS THE SCHOLAR EARNS THE MISSING CREDITS.   Safe to run twice.   Undo: undo_sdp_added_credits_shrink.sql
-- Run AFTER the SDP reconsideration files (a to d). The screens are unchanged: they already show 3 + what is added.
--
--   * Before: when an SDP reconsideration was approved, the credits that were lacking were saved ONCE as "added to the next semester's requirement" (for example +3 Institutional and
--     +3 Community). Credits recorded later for the semester that was lacking changed nothing, so a scholar who afterwards earned 3 Institutional and 1 Community still owed 3 and 3.
--   * Now: each added amount is kept as it was approved (the "original"), and the amount that counts is the SMALLER of the original and what the scholar still lacks in the semester that
--     was lacking. It follows the credits both ways: credits recorded later lower it (down to 0), credits taken away raise it again, never above the original.
--   * It is brought up to date automatically whenever a credit (attendance or reserved credit) of a scholar who has added credits is recorded, changed or removed, and once now for everyone.
--   * What changes: the number in the table sdp_reconsideration_debts (column amount; a new column original_amount keeps the approved amount; a row may now reach 0). Nothing is deleted.
--     The approved requests, their notes, the Complied results and the credits themselves are NOT touched.
-- ─────────────────────────────────────────────────────────────

begin;

do $$ begin
  if to_regclass('public.sdp_reconsideration_debts') is null or to_regprocedure('public._sdp_period_totals_ids(text,text,text[])') is null then
    raise exception 'STOPPED, nothing changed: this is not the main CEDO database, or the SDP reconsideration files have not been run. Run this file in the main CEDO project.';
  end if;
end $$;

-- 1. The approved amount is kept; the amount that counts may reach 0.
alter table public.sdp_reconsideration_debts add column if not exists original_amount integer;
update public.sdp_reconsideration_debts set original_amount = amount where original_amount is null;

do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.sdp_reconsideration_debts'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%amount > 0%' and conname <> 'sdp_reconsideration_debts_amount_check' loop
    execute format('alter table public.sdp_reconsideration_debts drop constraint %I', c.conname);
  end loop;
  alter table public.sdp_reconsideration_debts drop constraint if exists sdp_reconsideration_debts_amount_check;
  alter table public.sdp_reconsideration_debts add constraint sdp_reconsideration_debts_amount_check check (amount >= 0);
end $$;

create index if not exists sdp_reconsideration_debts_scholar_idx on public.sdp_reconsideration_debts (scholar_id_number);

-- A new row (the approval) keeps its amount as the approved one. The approval functions need no change.
create or replace function public._sdp_debts_set_original()
returns trigger
language plpgsql
as $$
begin
  new.original_amount := coalesce(new.original_amount, new.amount);
  return new;
end;
$$;
drop trigger if exists sdp_debts_set_original on public.sdp_reconsideration_debts;
create trigger sdp_debts_set_original before insert on public.sdp_reconsideration_debts for each row execute function public._sdp_debts_set_original();

-- 2. Bring the amounts up to date: for the given scholars, or for everyone (null). Returns how many rows changed.
--    amount = the smaller of the approved amount and what the scholar still lacks in the semester that was lacking (its requirement, 3 + what was added to it, minus the credits counted for it).
create or replace function public._sdp_debts_refresh(p_ids text[] default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  b record;
  v_changed integer := 0;
  v_n integer;
begin
  for b in
    select distinct r.basis_school_year as y, r.basis_term as s
    from public.sdp_reconsideration_debts d join public.sdp_reconsideration_requests r on r.id = d.request_id
    where p_ids is null or d.scholar_id_number = any (p_ids)
  loop
    with tot as (select t.scholar_id_number as sid, t.category as cat, t.total from public._sdp_period_totals_ids(b.y, b.s, p_ids) t),
         bd as (select d2.scholar_id_number as sid, d2.category as cat, sum(d2.amount)::integer as amt
                from public.sdp_reconsideration_debts d2
                where d2.apply_school_year = b.y and d2.apply_semester = b.s and (p_ids is null or d2.scholar_id_number = any (p_ids))
                group by d2.scholar_id_number, d2.category),
         fresh as (
           select d.id,
                  greatest(0, least(coalesce(d.original_amount, d.amount), public.sdp_category_credit_required() + coalesce(bd.amt, 0) - coalesce(tot.total, 0)))::integer as amt
           from public.sdp_reconsideration_debts d
           join public.sdp_reconsideration_requests r on r.id = d.request_id
           left join tot on tot.sid = d.scholar_id_number and tot.cat = d.category
           left join bd on bd.sid = d.scholar_id_number and bd.cat = d.category
           where r.basis_school_year = b.y and r.basis_term = b.s and (p_ids is null or d.scholar_id_number = any (p_ids))
         )
    update public.sdp_reconsideration_debts d set amount = f.amt from fresh f where d.id = f.id and d.amount is distinct from f.amt;
    get diagnostics v_n = row_count;
    v_changed := v_changed + v_n;
  end loop;
  return v_changed;
end;
$$;
revoke all on function public._sdp_debts_refresh(text[]) from public, anon, authenticated;

-- 3. Automatic: whenever a credit of a scholar who has added credits is recorded, changed or removed. Named with an "a_" so it runs before the other checks on the same change.
create or replace function public._sdp_debts_refresh_trg()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new text;
  v_old text;
begin
  if tg_op <> 'DELETE' then v_new := new.scholar_id_number; end if;
  if tg_op <> 'INSERT' then v_old := old.scholar_id_number; end if;
  if v_new is not null and exists (select 1 from public.sdp_reconsideration_debts d where d.scholar_id_number = v_new) then
    perform public._sdp_debts_refresh(array[v_new]);
  end if;
  if v_old is not null and v_old is distinct from v_new and exists (select 1 from public.sdp_reconsideration_debts d where d.scholar_id_number = v_old) then
    perform public._sdp_debts_refresh(array[v_old]);
  end if;
  return null;
end;
$$;
revoke all on function public._sdp_debts_refresh_trg() from public, anon, authenticated;

drop trigger if exists a_sdp_debts_refresh_on_attendance on public.sdp_attendance;
create trigger a_sdp_debts_refresh_on_attendance after insert or update or delete on public.sdp_attendance
  for each row execute function public._sdp_debts_refresh_trg();
drop trigger if exists a_sdp_debts_refresh_on_reserved on public.sdp_reserved_credits;
create trigger a_sdp_debts_refresh_on_reserved after insert or update or delete on public.sdp_reserved_credits
  for each row execute function public._sdp_debts_refresh_trg();

-- 4. Once now, for everyone who has added credits (credits recorded since the approval are counted).
select public._sdp_debts_refresh(null);

notify pgrst, 'reload schema';

commit;
