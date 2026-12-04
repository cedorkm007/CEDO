-- ─────────────────────────────────────────────────────────────
-- undo_sdp_required_credits.sql
-- Undoes supabase_migration_sdp_required_credits.sql: the functions read only the reconsideration credits again, and the "Required credits" tab's tables,
-- view and functions are removed. EVERY CHANGE MADE WITH THE TAB IS FORGOTTEN (scholars go back to 3 credits per category, plus any credits added after an approved reconsideration).
-- The notifications that were already sent stay. Safe to run twice.
-- ─────────────────────────────────────────────────────────────
begin;

do $$
declare
  rule record;
  v_def text;
  v_n integer;
begin
  for rule in
    select * from (values
      ('public._sdp_compliance(text,text,text)',                $q$from public.sdp_required_extra_v d where d.apply_school_year$q$, $q$from public.sdp_reconsideration_debts d where d.apply_school_year$q$),
      ('public._sdp_compliance_ids(text,text,text[])',           $q$from public.sdp_required_extra_v d where d.apply_school_year$q$, $q$from public.sdp_reconsideration_debts d where d.apply_school_year$q$),
      ('public._sdp_compliance_saved_plain(text,text)',          $q$from public.sdp_required_extra_v d where d.apply_school_year$q$, $q$from public.sdp_reconsideration_debts d where d.apply_school_year$q$),
      ('public._sdp_period_totals(text,text,text)',              $q$public.sdp_required_extra_v d$q$, $q$public.sdp_reconsideration_debts d$q$),
      ('public._sdp_period_totals_ids(text,text,text[])',        $q$public.sdp_required_extra_v d$q$, $q$public.sdp_reconsideration_debts d$q$),
      ('public._sdp_required_map(text,text,text)',               $q$public.sdp_required_extra_v d$q$, $q$public.sdp_reconsideration_debts d$q$),
      ('public.scholars_sdp_extra_required(text,text)',          $q$public.sdp_required_extra_v d$q$, $q$public.sdp_reconsideration_debts d$q$),
      ('public.scholars_sdp_extra_required_for(text,text,text[])', $q$public.sdp_required_extra_v d$q$, $q$public.sdp_reconsideration_debts d$q$),
      ('public._sdp_debts_refresh(text[])',                      $q$public.sdp_required_extra_v d2$q$, $q$public.sdp_reconsideration_debts d2$q$),
      ('public._sdp_data_fingerprint()',
        $q$from public.sdp_reconsideration_debts d) || case when exists (select 1 from public.sdp_required_overrides) then '|' || (select count(*)::text || ':' || coalesce(sum(hashtext(o.id::text || o.scholar_id_number || o.category || '/' || o.required::text || '/' || o.school_year || '/' || o.semester)::bigint), 0)::text from public.sdp_required_overrides o) else '' end;$q$,
        $q$from public.sdp_reconsideration_debts d);$q$),
      ('public.scholar_live_stamp()',
        $q$public._live_part('select count(*) from public.sdp_reconsideration_debts where scholar_id_number = $1', v_id),
    public._live_part('select count(*) || '':'' || coalesce(max(set_at)::text, '''') from public.sdp_required_overrides where scholar_id_number = $1', v_id),$q$,
        $q$public._live_part('select count(*) from public.sdp_reconsideration_debts where scholar_id_number = $1', v_id),$q$)
    ) as t(sig, f, t)
  loop
    v_def := pg_get_functiondef(rule.sig::regprocedure);
    v_n := (length(v_def) - length(replace(v_def, rule.f, ''))) / length(rule.f);
    if v_n > 0 then execute replace(v_def, rule.f, rule.t); end if;      -- nothing to undo if this function was never changed
  end loop;
end $$;

drop function if exists public.fetch_scholar_sdp_adjustment();
drop function if exists public.sdp_required_batches(integer);
drop function if exists public.sdp_required_history(text);
drop function if exists public.sdp_required_apply(text, text, text[], integer, integer, integer, boolean, text, uuid);
drop function if exists public.sdp_required_page(text, text, text, text, text, text, boolean, integer, integer);
drop function if exists public.sdp_required_ids(text, text, text, text, text, text, boolean);
drop function if exists public.sdp_required_options();
drop function if exists public._sdp_required_match(text, text, text, text, text, text, boolean);
drop view if exists public.sdp_required_extra_v;
drop table if exists public.sdp_required_changes;
drop table if exists public.sdp_required_overrides;

commit;
