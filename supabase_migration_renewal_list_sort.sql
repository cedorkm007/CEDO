-- ─────────────────────────────────────────────────────────────
-- SCHOLAR RENEWAL LISTS: SORT BY A COLUMN HEADING (Scholar ID, Name, Year, School, Program, Status).   Safe to run twice.   Undo: undo_renewal_list_sort.sql
-- Run AFTER supabase_migration_renewal_lists_speed.sql.
--
-- WHAT IT DOES: the Applications / Renewed / Not applied lists are read one page (25 scholars) at a time. To sort the WHOLE list by a column (not just the 25 on screen), the
-- database has to do the sorting before it cuts the page. This adds ONE new function, renewal_tab_list_sorted(), that does exactly what renewal_tab_list() does (same scholars, same
-- details, same filters, same sub-tabs) and, in addition, sorts by the column and direction it is given.
--
-- WHAT IS NOT CHANGED: renewal_tab_list() and every other function stay exactly as they are. No table is changed. Nothing is deleted. Until this file is run, the lists keep working
-- in name order; clicking a column heading then shows a note that this update is missing.
-- ─────────────────────────────────────────────────────────────
do $$ begin
  if to_regprocedure('public._renewal_tab_core(text,text,text,text,uuid[],text[],text[],text[],text,text)') is null
     or to_regprocedure('public._renewal_tab_page_rows(text,text,text,text[])') is null then
    raise exception 'STOPPED, nothing changed: run supabase_migration_renewal_lists_speed.sql first.';
  end if;
end $$;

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
begin
  if not public.can_view_renewal_list() then raise exception 'Not authorized to view renewal applications.'; end if;
  if p_sort is not null and p_sort not in ('scholarIdNumber', 'name', 'yearLevel', 'school', 'program', 'status') then raise exception 'Unknown sort.'; end if;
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
