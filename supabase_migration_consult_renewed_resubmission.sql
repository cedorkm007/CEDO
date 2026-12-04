-- ─────────────────────────────────────────────────────────────
-- supabase_migration_consult_renewed_resubmission.sql
-- CONSULTATION TOOL > RENEWAL CASES: RENEWED SCHOLARS WHOSE DOCUMENT WAS OPENED FOR RESUBMISSION.   Safe to run twice.   Undo: undo_consult_renewed_resubmission.sql
-- Run AFTER supabase_migration_renewal_resubmission_renewed.sql and supabase_migration_renewal_document_indicators.sql.
--
--   * A document of a RENEWED scholar that was opened for resubmission (study plan, letter from the dean, clearance) is marked. While it waits for the scholar's new file, or for approval of that file,
--     the scholar's case shows in Renewal Cases under "Documents and consultation" (and "All open cases"), so the consultation staff can approve or return the new file themselves.
--     When the new file is approved the case leaves those lists.
--   * A new group "Renewed scholars" lists the scholars who are already renewed, so the consultation staff can also open an approved document for resubmission ("Allow resubmission").
--     Nothing about the renewal changes: it stays Renewed.
--   * A new file returned by the staff can be replaced by the scholar again (before, a renewed scholar could upload only once after the document was opened).
--   * Adds 1 column (renewal_documents.reopened_renewed), 1 index, 1 helper function; replaces 4 functions (the cases page, the terms, the allow/guard pair). The counts function gets one more number.
--     Nothing is deleted.
-- ─────────────────────────────────────────────────────────────

begin;

do $$ begin
  if to_regprocedure('public.renewal_consult_cases_page(text,text,text,text,integer,integer,uuid)') is null or to_regprocedure('public._renewal_documents_guard()') is null
     or not exists (select 1 from pg_proc where proname = 'renewal_allow_resubmission' and prosrc like '%v_renewed%') then
    raise exception 'STOPPED, nothing changed: run supabase_migration_renewal_resubmission_renewed.sql and supabase_migration_renewal_document_indicators.sql first (in the main CEDO project).';
  end if;
end $$;

-- 1. The marker, and a small index to find the renewed applications that have a document waiting.
alter table public.renewal_documents add column if not exists reopened_renewed boolean not null default false;
create index if not exists renewal_documents_reopened_idx on public.renewal_documents (record_id) where reopened_renewed;

-- 2. Does a renewed application have a document that was opened for resubmission and is not approved yet (waiting for the new file, or for its approval)?
create or replace function public._renewal_has_reopened(p_record_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.renewal_documents d
                 where d.record_id = p_record_id and d.reopened_renewed and d.status in ('returned', 'submitted') and d.kind in ('study_plan', 'inc_letter', 'clearance'));
$$;
revoke all on function public._renewal_has_reopened(uuid) from public, anon, authenticated;

-- 3. The existing functions, changed where needed (each is read as it is NOW; if one does not look as expected NOTHING is changed).
do $$
declare
  rule record;
  v_def text;
  v_pat text;
  v_pat_done text;
  v_n integer;
  v_i integer := 0;
begin
  for rule in
    select * from (values
      -- allowing a resubmission on a renewed application marks the document
      ('public.renewal_allow_resubmission(uuid)',
        $q$resubmission_allowed_at = now(), resubmission_allowed_by = auth.uid() where id = d.id;$q$,
        $q$resubmission_allowed_at = now(), resubmission_allowed_by = auth.uid(), reopened_renewed = v_renewed where id = d.id;$q$, 1),
      -- the scholar's new file: also allowed again after the staff returned the new file; the new file carries the marker
      ('public._renewal_documents_guard()',
        $q$and exists (select 1 from public.renewal_documents d where d.record_id = new.record_id and d.kind = new.kind and d.resubmission_allowed_at is not null);$q$,
        $q$and exists (select 1 from public.renewal_documents d where d.record_id = new.record_id and d.kind = new.kind and (d.resubmission_allowed_at is not null or (d.reopened_renewed and d.status = 'returned')));$q$, 1),
      ('public._renewal_documents_guard()',
        $q$delete from public.renewal_documents d where d.record_id = new.record_id and d.kind = new.kind and d.resubmission_allowed_at is not null;$q$,
        $q$new.reopened_renewed := coalesce(v_slot, false);
  delete from public.renewal_documents d where d.record_id = new.record_id and d.kind = new.kind and (d.resubmission_allowed_at is not null or (v_slot and d.reopened_renewed and d.status = 'returned'));$q$, 1),
      -- the cases page: the group "renewed", and the renewed applications with a document waiting
      ('public.renewal_consult_cases_page(text,text,text,text,integer,integer,uuid)',
        $q$in ('ready', 'work', 'sent') then lower(p_group) else null end;$q$,
        $q$in ('ready', 'work', 'sent', 'renewed') then lower(p_group) else null end;$q$, 1),
      ('public.renewal_consult_cases_page(text,text,text,text,integer,integer,uuid)',
        $q$select r.*, case r.stage when 'ready_for_endorsement' then 'ready' when 'endorsed_for_approval' then 'sent' else 'work' end as g,$q$,
        $q$select r.*, case when r.stage = 'renewed' and not public._renewal_has_reopened(r.id) then 'renewed' when r.stage = 'ready_for_endorsement' then 'ready' when r.stage = 'endorsed_for_approval' then 'sent' else 'work' end as g,$q$, 1),
      ('public.renewal_consult_cases_page(text,text,text,text,integer,integer,uuid)',
        $q$where r.stage in ('needs_study_plan_consultation', 'ready_for_endorsement', 'endorsed_for_approval', 'awaiting_documents', 'needs_inc_letter_consultation', 'inc_waiting_compliance', 'inc_deadline_passed')
      and (p_record_id is null or r.id = p_record_id)$q$,
        $q$where (r.stage in ('needs_study_plan_consultation', 'ready_for_endorsement', 'endorsed_for_approval', 'awaiting_documents', 'needs_inc_letter_consultation', 'inc_waiting_compliance', 'inc_deadline_passed')
           or (r.stage = 'renewed' and (v_group = 'renewed' or p_record_id is not null or public._renewal_has_reopened(r.id))))
      and (p_record_id is null or r.id = p_record_id)$q$, 1),
      -- the terms that have open cases
      ('public.renewal_consult_case_terms()',
        $q$select r.school_year as sy, r.term as tm, count(*) as c from public.renewal_records r
    where r.stage in ('needs_study_plan_consultation', 'ready_for_endorsement', 'endorsed_for_approval', 'awaiting_documents', 'needs_inc_letter_consultation', 'inc_waiting_compliance', 'inc_deadline_passed')$q$,
        $q$select r.school_year as sy, r.term as tm, count(*) as c from public.renewal_records r
    where (r.stage in ('needs_study_plan_consultation', 'ready_for_endorsement', 'endorsed_for_approval', 'awaiting_documents', 'needs_inc_letter_consultation', 'inc_waiting_compliance', 'inc_deadline_passed')
           or (r.stage = 'renewed' and public._renewal_has_reopened(r.id)))$q$, 1)
    ) as t(sig, f, t, n)
  loop
    v_i := v_i + 1;
    -- the text to find is matched ignoring differences in spaces, tabs and line endings (a file saved on Windows must not matter)
    v_def := pg_get_functiondef(rule.sig::regprocedure);
    v_pat := regexp_replace(regexp_replace(rule.f, '([][\\^$.|?*+(){}])', '\\\1', 'g'), '\s+', '\\s+', 'g');
    v_pat_done := regexp_replace(regexp_replace(rule.t, '([][\\^$.|?*+(){}])', '\\\1', 'g'), '\s+', '\\s+', 'g');
    select count(*) into v_n from regexp_matches(v_def, v_pat, 'g');
    if v_n = 0 and v_def ~ v_pat_done then continue; end if;      -- already done (this file was run before)
    if v_n <> rule.n then
      raise exception 'STOPPED, nothing changed: % does not look as expected (change number %: found % place(s), expected %). Please send this message to the developer.', rule.sig, v_i, v_n, rule.n;
    end if;
    execute regexp_replace(v_def, v_pat, replace(rule.t, '\', '\\'), 'g');
  end loop;
end $$;

-- 4. The numbers on the group buttons: one more, the renewed scholars (the "Documents and consultation" number includes the renewed ones with a document waiting).
drop function if exists public.renewal_consult_case_counts(text, text, text);
create or replace function public.renewal_consult_case_counts(p_school_year text default null, p_term text default null, p_search text default '')
returns table(ready_count bigint, work_count bigint, sent_count bigint, renewed_count bigint)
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
         count(*) filter (where r.stage not in ('ready_for_endorsement', 'endorsed_for_approval', 'renewed') or (r.stage = 'renewed' and x.ro)),
         count(*) filter (where r.stage = 'endorsed_for_approval'),
         count(*) filter (where r.stage = 'renewed' and not x.ro)
  from public.renewal_records r
  join public.scholars s on s.scholar_id_number = r.scholar_id_number
  cross join lateral (select case when r.stage = 'renewed' then public._renewal_has_reopened(r.id) else false end as ro) x
  where r.stage in ('needs_study_plan_consultation', 'ready_for_endorsement', 'endorsed_for_approval', 'awaiting_documents', 'needs_inc_letter_consultation', 'inc_waiting_compliance', 'inc_deadline_passed', 'renewed')
    and (p_school_year is null or (r.school_year = p_school_year and r.term = p_term))
    and (v_q = '' or s.scholar_id_number ilike '%' || v_q || '%' or s.first_name ilike '%' || v_q || '%' or s.last_name ilike '%' || v_q || '%'
         or concat_ws(' ', s.first_name, s.last_name) ilike '%' || v_q || '%' or concat_ws(' ', s.last_name, s.first_name) ilike '%' || v_q || '%');
end;
$$;
revoke all on function public.renewal_consult_case_counts(text, text, text) from public, anon;
grant execute on function public.renewal_consult_case_counts(text, text, text) to authenticated;

notify pgrst, 'reload schema';
commit;
