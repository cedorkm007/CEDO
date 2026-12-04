-- ─────────────────────────────────────────────────────────────
-- undo_consult_renewed_resubmission.sql
-- Undoes supabase_migration_consult_renewed_resubmission.sql: Renewal Cases lists only the open cases again (no renewed scholars, no "Renewed scholars" group),
-- the scholar can upload only once for a document opened on a renewed application (as before), and the marker column is removed.
-- A document that is waiting right now stays as it is (it can still be approved from the Scholar Renewal page). Safe to run twice.
-- ─────────────────────────────────────────────────────────────
begin;

do $$
declare
  rule record;
  v_def text;
  v_pat text;
  v_n integer;
begin
  for rule in
    select * from (values
      ('public.renewal_allow_resubmission(uuid)',
        $q$resubmission_allowed_at = now(), resubmission_allowed_by = auth.uid(), reopened_renewed = v_renewed where id = d.id;$q$,
        $q$resubmission_allowed_at = now(), resubmission_allowed_by = auth.uid() where id = d.id;$q$),
      ('public._renewal_documents_guard()',
        $q$and exists (select 1 from public.renewal_documents d where d.record_id = new.record_id and d.kind = new.kind and (d.resubmission_allowed_at is not null or (d.reopened_renewed and d.status = 'returned')));$q$,
        $q$and exists (select 1 from public.renewal_documents d where d.record_id = new.record_id and d.kind = new.kind and d.resubmission_allowed_at is not null);$q$),
      ('public._renewal_documents_guard()',
        $q$new.reopened_renewed := coalesce(v_slot, false);
  delete from public.renewal_documents d where d.record_id = new.record_id and d.kind = new.kind and (d.resubmission_allowed_at is not null or (v_slot and d.reopened_renewed and d.status = 'returned'));$q$,
        $q$delete from public.renewal_documents d where d.record_id = new.record_id and d.kind = new.kind and d.resubmission_allowed_at is not null;$q$),
      ('public.renewal_consult_cases_page(text,text,text,text,integer,integer,uuid)',
        $q$in ('ready', 'work', 'sent', 'renewed') then lower(p_group) else null end;$q$,
        $q$in ('ready', 'work', 'sent') then lower(p_group) else null end;$q$),
      ('public.renewal_consult_cases_page(text,text,text,text,integer,integer,uuid)',
        $q$select r.*, case when r.stage = 'renewed' and not public._renewal_has_reopened(r.id) then 'renewed' when r.stage = 'ready_for_endorsement' then 'ready' when r.stage = 'endorsed_for_approval' then 'sent' else 'work' end as g,$q$,
        $q$select r.*, case r.stage when 'ready_for_endorsement' then 'ready' when 'endorsed_for_approval' then 'sent' else 'work' end as g,$q$),
      ('public.renewal_consult_cases_page(text,text,text,text,integer,integer,uuid)',
        $q$where (r.stage in ('needs_study_plan_consultation', 'ready_for_endorsement', 'endorsed_for_approval', 'awaiting_documents', 'needs_inc_letter_consultation', 'inc_waiting_compliance', 'inc_deadline_passed')
           or (r.stage = 'renewed' and (v_group = 'renewed' or p_record_id is not null or public._renewal_has_reopened(r.id))))
      and (p_record_id is null or r.id = p_record_id)$q$,
        $q$where r.stage in ('needs_study_plan_consultation', 'ready_for_endorsement', 'endorsed_for_approval', 'awaiting_documents', 'needs_inc_letter_consultation', 'inc_waiting_compliance', 'inc_deadline_passed')
      and (p_record_id is null or r.id = p_record_id)$q$),
      ('public.renewal_consult_case_terms()',
        $q$select r.school_year as sy, r.term as tm, count(*) as c from public.renewal_records r
    where (r.stage in ('needs_study_plan_consultation', 'ready_for_endorsement', 'endorsed_for_approval', 'awaiting_documents', 'needs_inc_letter_consultation', 'inc_waiting_compliance', 'inc_deadline_passed')
           or (r.stage = 'renewed' and public._renewal_has_reopened(r.id)))$q$,
        $q$select r.school_year as sy, r.term as tm, count(*) as c from public.renewal_records r
    where r.stage in ('needs_study_plan_consultation', 'ready_for_endorsement', 'endorsed_for_approval', 'awaiting_documents', 'needs_inc_letter_consultation', 'inc_waiting_compliance', 'inc_deadline_passed')$q$)
    ) as t(sig, f, t)
  loop
    v_def := pg_get_functiondef(rule.sig::regprocedure);
    v_pat := regexp_replace(regexp_replace(rule.f, '([][\\^$.|?*+(){}])', '\\\1', 'g'), '\s+', '\\s+', 'g');
    select count(*) into v_n from regexp_matches(v_def, v_pat, 'g');
    if v_n > 0 then execute regexp_replace(v_def, v_pat, replace(rule.t, '\', '\\'), 'g'); end if;      -- nothing to undo if this function was never changed
  end loop;
end $$;

drop function if exists public.renewal_consult_case_counts(text, text, text);
create or replace function public.renewal_consult_case_counts(p_school_year text default null, p_term text default null, p_search text default '')
returns table(ready_count bigint, work_count bigint, sent_count bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_q text := replace(replace(replace(btrim(coalesce(p_search, '')), '\', '\\'), '%', '\%'), '_', '\_');
begin
  if not public.is_scholar_counseling_staff() then raise exception 'Only the consultation staff can see these cases.'; end if;
  return query
  select count(*) filter (where r.stage = 'ready_for_endorsement'),
         count(*) filter (where r.stage not in ('ready_for_endorsement', 'endorsed_for_approval')),
         count(*) filter (where r.stage = 'endorsed_for_approval')
  from public.renewal_records r join public.scholars s on s.scholar_id_number = r.scholar_id_number
  where r.stage in ('needs_study_plan_consultation', 'ready_for_endorsement', 'endorsed_for_approval', 'awaiting_documents', 'needs_inc_letter_consultation', 'inc_waiting_compliance', 'inc_deadline_passed')
    and (p_school_year is null or (r.school_year = p_school_year and r.term = p_term))
    and (v_q = '' or s.scholar_id_number ilike '%' || v_q || '%' or s.first_name ilike '%' || v_q || '%' or s.last_name ilike '%' || v_q || '%'
         or concat_ws(' ', s.first_name, s.last_name) ilike '%' || v_q || '%' or concat_ws(' ', s.last_name, s.first_name) ilike '%' || v_q || '%');
end;
$$;
revoke all on function public.renewal_consult_case_counts(text, text, text) from public, anon;
grant execute on function public.renewal_consult_case_counts(text, text, text) to authenticated;

drop function if exists public._renewal_has_reopened(uuid);
drop index if exists public.renewal_documents_reopened_idx;
alter table public.renewal_documents drop column if exists reopened_renewed;

notify pgrst, 'reload schema';
commit;
