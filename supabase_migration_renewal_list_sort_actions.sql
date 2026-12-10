-- ─────────────────────────────────────────────────────────────
-- SCHOLAR RENEWAL LISTS: SORT BY THE ACTIONS COLUMN.   Safe to run twice.   Undo: undo_renewal_list_sort_actions.sql
-- Run AFTER supabase_migration_renewal_list_sort.sql (and the files it needs).
--
-- WHAT IT DOES: the Actions heading of the Applications and Not applied lists can be clicked, like the other headings. The scholars are grouped by the KIND of action that waits for
-- them, in the order the actions are done, and the scholars with nothing waiting come last (a second click turns it around):
--    1 Approve the entered grades · 2 Decide the SDP reconsideration · 3 Decide the case (Division Head) · 4 Refer for consultation (has not applied)
--    5 Decide the late application · 6 Review the application · 7 Decide on the INC · 8 Endorse to the Division Head · 9 Approve the endorsement · 10 Confirm the renewal
--    11 Send to the Division Head · 12 Endorse the new scholarship status · 13 Review documents · 14 Refer for Consultation (button) · 15 Change consultation staff (button) · 99 nothing waiting
-- A scholar with several actions is placed by the first of them. It follows the same rules as the Actions column (src/lib/renewalActions.ts); the numbers 14 and 15 (the two optional
-- buttons) use the list's sub-tab (failed / INC) to tell "has a failed subject or INC", which is how the lists already group the scholars.
--
-- WHAT CHANGES: adds one helper function, _renewal_action_rank(), and replaces renewal_tab_list_sorted() (from supabase_migration_renewal_list_sort.sql) with the same function that also
-- knows the sort name 'actions'. No table is changed. Nothing is deleted. The other sorts and renewal_tab_list() are not changed.
-- ─────────────────────────────────────────────────────────────
do $$ begin
  if to_regprocedure('public.renewal_tab_list_sorted(text,text,text,text,text,uuid[],text[],text[],text[],text,text,integer,integer,text,text)') is null then
    raise exception 'STOPPED, nothing changed: run supabase_migration_renewal_list_sort.sql first.';
  end if;
end $$;

-- The rank of ONE scholar (see the list above). Reads only.
create or replace function public._renewal_action_rank(p_sid text, p_school_year text, p_term text, p_basis_year text, p_basis_term text, p_tab text, p_sub text)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  rec public.renewal_records%rowtype;
  v_has boolean;
  best integer := 99;
  v_dh_status text;
  v_booked boolean;
  v_docs integer;
  v_elig text[];
  v_ref text;
begin
  select * into rec from public.renewal_records r where r.scholar_id_number = p_sid and r.school_year = p_school_year and r.term = p_term limit 1;
  v_has := found;

  if public._eg_grades_status(p_sid, p_basis_year, p_basis_term) = 'pending' then best := least(best, 1); end if;
  if exists (select 1 from public.sdp_reconsideration_requests q where q.scholar_id_number = p_sid and q.school_year = p_school_year and q.term = p_term and q.status = 'pending') then best := least(best, 2); end if;

  if not v_has then
    -- has not applied: the evaluator may refer the scholar for a consultation
    select c.eligibility into v_elig from public.renewal_scholar_list_cache c where c.scholar_id_number = p_sid and c.school_year = p_school_year and c.term = p_term;
    select rf.status into v_ref from public.scholar_counseling_referrals rf where rf.scholar_id_number = p_sid and rf.status <> 'approved' order by rf.created_at desc limit 1;
    if 'consultation' = any (coalesce(v_elig, '{}'::text[])) and v_ref is null then best := least(best, 4); end if;
    return best;
  end if;

  select f.status into v_dh_status from public.scholar_counseling_referrals f where f.renewal_record_id = rec.id order by f.created_at desc limit 1;
  if v_dh_status = 'forwarded_to_division_head' then best := least(best, 3); end if;

  best := least(best, case rec.stage
    when 'late_pending' then 5 when 'review_needed' then 6 when 'inc_deadline_passed' then 7 when 'ready_to_endorse' then 8 when 'endorsed_for_approval' then 9
    when 'ready_for_confirmation' then 10 when 'reconsidered' then 10 when 'division_head_approved' then 10 else 99 end);
  if rec.stage = 'needs_consultation_division_head' and coalesce(v_dh_status, '') <> 'forwarded_to_division_head' then best := least(best, 11); end if;
  if rec.stage = 'ready_for_endorsement' then best := least(best, 12); end if;
  select count(*)::integer into v_docs from public.renewal_documents d where d.record_id = rec.id and d.status = 'submitted';
  if v_docs > 0 then best := least(best, 13); end if;

  -- the two optional buttons of the Applications list
  v_booked := exists (select 1 from public.counseling_slots x where x.record_id = rec.id and x.state = 'booked');
  if p_tab = 'applications' then
    if v_booked then best := least(best, 15);
    elsif rec.consultation_done_at is null
          and (p_sub in ('failed1', 'failed2', 'inc') or rec.stage = 'needs_gwa_consultation')
          and rec.stage not in ('renewed', 'removed', 'late_declined', 'late_pending', 'returned', 'ready_for_endorsement', 'endorsed_for_approval', 'awaiting_documents') then best := least(best, 14);
    end if;
  end if;
  return best;
end;
$$;
revoke all on function public._renewal_action_rank(text, text, text, text, text, text, text) from public, anon, authenticated;

create or replace function public.renewal_tab_list_sorted(
  p_school_year text, p_term text, p_tab text, p_sub text default null, p_query text default null, p_schools uuid[] default null, p_year_levels text[] default null, p_programs text[] default null,
  p_statuses text[] default null, p_sdp text default null, p_grades text default null, p_limit integer default 25, p_offset integer default 0,
  p_sort text default null, p_sort_dir text default 'asc')
returns table(
  scholar_id_number text, name text, scholar_status text, school_id uuid, school text, year_level text, program text,
  sdp_applicable boolean, sdp_complied boolean, sdp_missing text, sdp_reconsideration text, grades_state text, graded integer, total integer, failed integer, drp integer, inc integer, review integer,
  eligibility text[], computed_at timestamptz, record_id uuid, stage text, is_late boolean, from_status text, to_status text, sub text, total_rows bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 25), 200));
  v_offset integer := greatest(0, coalesce(p_offset, 0));
  v_dir text := case when lower(coalesce(p_sort_dir, 'asc')) = 'desc' then 'desc' else 'asc' end;
  v_basis_year text; v_basis_term text;
begin
  if not public.can_view_renewal_list() then raise exception 'Not authorized to view renewal applications.'; end if;
  if p_sort is not null and p_sort not in ('scholarIdNumber', 'name', 'yearLevel', 'school', 'program', 'status', 'actions') then raise exception 'Unknown sort.'; end if;
  select b.basis_school_year, b.basis_term into v_basis_year, v_basis_term from public._renewal_basis(p_school_year, p_term) b;
  return query
  with ranked as (
    select t.scholar_id_number as sid,
           count(*) over () as total,
           row_number() over (
             order by
               case when p_sort = 'scholarIdNumber' and v_dir = 'asc' then s.scholar_id_number end asc nulls last,
               case when p_sort = 'scholarIdNumber' and v_dir = 'desc' then s.scholar_id_number end desc nulls last,
               case when p_sort = 'name' and v_dir = 'asc' then lower(t.name) end asc nulls last,
               case when p_sort = 'name' and v_dir = 'desc' then lower(t.name) end desc nulls last,
               case when p_sort = 'yearLevel' and v_dir = 'asc' then nullif(regexp_replace(coalesce(s.year_level, ''), '\D', '', 'g'), '')::integer end asc nulls last,
               case when p_sort = 'yearLevel' and v_dir = 'desc' then nullif(regexp_replace(coalesce(s.year_level, ''), '\D', '', 'g'), '')::integer end desc nulls last,
               case when p_sort = 'school' and v_dir = 'asc' then lower(s.school) end asc nulls last,
               case when p_sort = 'school' and v_dir = 'desc' then lower(s.school) end desc nulls last,
               case when p_sort = 'program' and v_dir = 'asc' then lower(s.course) end asc nulls last,
               case when p_sort = 'program' and v_dir = 'desc' then lower(s.course) end desc nulls last,
               case when p_sort = 'status' and v_dir = 'asc' then lower(s.status) end asc nulls last,
               case when p_sort = 'status' and v_dir = 'desc' then lower(s.status) end desc nulls last,
               case when p_sort = 'actions' and v_dir = 'asc' then public._renewal_action_rank(t.scholar_id_number, p_school_year, p_term, v_basis_year, v_basis_term, p_tab, t.sub) end asc nulls last,
               case when p_sort = 'actions' and v_dir = 'desc' then public._renewal_action_rank(t.scholar_id_number, p_school_year, p_term, v_basis_year, v_basis_term, p_tab, t.sub) end desc nulls last,
               t.name, t.scholar_id_number) as rn
    from public._renewal_tab_core(p_school_year, p_term, p_tab, p_query, p_schools, p_year_levels, p_programs, p_statuses, p_sdp, p_grades) t
    join public.scholars s on s.scholar_id_number = t.scholar_id_number
    where p_sub is null or t.sub = p_sub
  ), pg as (
    select r.sid, r.total, r.rn from ranked r where r.rn > v_offset and r.rn <= v_offset + v_limit
  )
  select f.scholar_id_number, f.name, f.scholar_status, f.school_id, f.school, f.year_level, f.program, f.sdp_applicable, f.sdp_complied, f.sdp_missing, f.sdp_reconsideration, f.grades_state, f.graded, f.total,
         f.failed, f.drp, f.inc, f.review, f.eligibility, f.computed_at, f.record_id, f.stage, f.is_late, f.from_status, f.to_status, f.sub, pg.total
  from pg
  join public._renewal_tab_page_rows(p_school_year, p_term, p_tab, array(select p2.sid from pg p2)) f on f.scholar_id_number = pg.sid
  order by pg.rn;
end;
$$;
revoke all on function public.renewal_tab_list_sorted(text, text, text, text, text, uuid[], text[], text[], text[], text, text, integer, integer, text, text) from public, anon;
grant execute on function public.renewal_tab_list_sorted(text, text, text, text, text, uuid[], text[], text[], text[], text, text, integer, integer, text, text) to authenticated;
