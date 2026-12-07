-- ─────────────────────────────────────────────────────────────
-- supabase_migration_sdp_checklist_renewal_split.sql
-- SDP CHECKLIST: "NOT COMPLIED" SPLIT INTO RENEWED AND NOT RENEWED.   Safe to run twice.   Undo: undo_sdp_checklist_renewal_split.sql
-- Run AFTER supabase_migration_sdp_checklist_reconsidered_filter.sql.
--
--   * "Renewed" = the scholar's renewal for the semester AFTER the one being viewed is confirmed (the same rule the Checklist already uses; test windows do not count).
--     "Not renewed" = every other Not complied scholar, including applications still being processed.
--   * The Checklist page function accepts two more filters; one new function gives the two numbers for the buttons.
--   * NOTHING about the credits, about Complied / Not complied or about any renewal changes, and the other filters work as before.
--   * Replaces 1 function and adds 1. Both only read. No table is changed. Nothing is deleted.
-- ─────────────────────────────────────────────────────────────

begin;

do $$ begin
  if to_regprocedure('public.scholars_sdp_reconsidered_count(text,text,text)') is null or to_regprocedure('public._sdp_renewed_ids(text,text)') is null then
    raise exception 'STOPPED, nothing changed: run supabase_migration_sdp_checklist_reconsidered_filter.sql first.';
  end if;
end $$;

create or replace function public.scholars_sdp_checklist_page(
  p_school_year text, p_semester text, p_search text default '', p_filter text default 'all',
  p_sort text default 'default', p_dir text default 'asc', p_page integer default 1, p_page_size integer default 50, p_year_level text default null
)
returns table(
  scholar_id_number text, name text,
  community_service integer, community_volunteerism integer, formation_program integer,
  applicable boolean, complied boolean, missing text, year_level text, total_count bigint
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_q text := lower(btrim(coalesce(p_search, '')));
  v_size integer := least(greatest(coalesce(p_page_size, 50), 1), 200);
  v_off integer := (greatest(coalesce(p_page, 1), 1) - 1) * v_size;
  v_dir text := case when lower(coalesce(p_dir, 'asc')) = 'desc' then 'desc' else 'asc' end;
  v_filter text := coalesce(p_filter, 'all');
  v_sort text := coalesce(p_sort, 'default');
  v_order text;
  v_tie text;
  v_where text;
  v_yl text := nullif(lower(btrim(coalesce(p_year_level, ''))), '');      -- only the scholars of this year level (for example '3rd year'); null = every year level
  v_ren boolean := public._sdp_renewal_view(p_school_year, p_semester);      -- the semester after the current one, while it is being renewed: only the renewed scholars
begin
  if not public.has_staff_tag('sdp_monitoring') then
    raise exception 'Not authorized to view the SDP checklist.';
  end if;
  if v_filter not in ('all', 'complied', 'not_complied', 'reconsidered', 'not_complied_renewed', 'not_complied_unrenewed') then raise exception 'Unknown filter.'; end if;
  if v_sort not in ('default', 'id', 'name', 'community_service', 'community_volunteerism', 'formation_program', 'result', 'year') then raise exception 'Unknown sort.'; end if;
  if v_sort = 'default' then v_dir := 'asc'; end if;

  -- "@" stands for the table name; it is replaced below. Only fixed text is put together here, never the caller's text.
  v_tie := format('@.last_name %1$s, @.first_name %1$s, @.sid %1$s', v_dir);
  v_order := case v_sort
    when 'id' then format('lower(@.sid) %s, ', v_dir) || v_tie
    when 'name' then format('lower(@.nm) %s, ', v_dir) || v_tie
    when 'community_service' then format('@.community_service %s, ', v_dir) || v_tie
    when 'community_volunteerism' then format('@.community_volunteerism %s, ', v_dir) || v_tie
    when 'formation_program' then format('@.formation_program %s, ', v_dir) || v_tie
    when 'year' then format('@.yr %s, ', v_dir) || v_tie
    when 'result' then format('(case when @.complied is null then 2 when @.complied then 1 else 0 end) %s, ', v_dir) || v_tie
    else v_tie
  end;
  v_where := case v_filter when 'complied' then 'and c.complied is true' when 'not_complied' then 'and c.complied is false'
    when 'reconsidered' then 'and exists (select 1 from public.sdp_reconsideration_requests rr where rr.status = ''approved'' and rr.basis_school_year = $4 and rr.basis_term = $5 and rr.scholar_id_number = c.scholar_id_number)'
    -- Not complied, split by whether the scholar's renewal for the semester AFTER the one viewed is confirmed (test renewals do not count)
    when 'not_complied_renewed' then 'and c.complied is false and c.scholar_id_number in (select x.scholar_id_number from public._sdp_next_semester($4, $5) n cross join lateral public._sdp_renewed_ids(n.school_year, n.semester) x where x.scholar_id_number is not null)'
    when 'not_complied_unrenewed' then 'and c.complied is false and c.scholar_id_number not in (select x.scholar_id_number from public._sdp_next_semester($4, $5) n cross join lateral public._sdp_renewed_ids(n.school_year, n.semester) x where x.scholar_id_number is not null)'
    else '' end;

  if v_filter = 'all' and v_sort in ('default', 'id', 'name') then
    -- Fast way: choose the page of scholars first, then work out the SDP result for only those scholars.
    return query execute
      'with matched as (
         select s.scholar_id_number as sid, s.first_name, s.last_name, s.first_name || '' '' || s.last_name as nm, s.year_level as yl,
                coalesce(nullif(substring(s.year_level from ''[0-9]+''), ''''), ''99'')::int as yr
         from public.scholars s
         where s.status <> ''Removed''
           and ($7 is null or lower(btrim(s.year_level)) = $7)
           and (not $6 or s.scholar_id_number in (select x.scholar_id_number from public._sdp_renewed_ids($4, $5) x))
           and ($1 = '''' or position($1 in lower(s.first_name || '' '' || s.last_name)) > 0 or position($1 in lower(s.scholar_id_number)) > 0)
       ), pg as (
         select m.*, count(*) over () as total from matched m order by ' || replace(v_order, '@', 'm') || ' limit $2 offset $3
       ), comp as (
         select * from public._sdp_compliance_view_ids($4, $5, coalesce((select array_agg(pg2.sid) from pg pg2), ''{}''::text[]))
       )
       select pg.sid, pg.nm, c.community_service, c.community_volunteerism, c.formation_program, c.applicable, c.complied, c.missing, pg.yl, pg.total
       from pg join comp c on c.scholar_id_number = pg.sid
       order by ' || replace(v_order, '@', 'pg')
    using v_q, v_size, v_off, p_school_year, p_semester, v_ren, v_yl;
  else
    -- The filter or the sort depends on the result itself, so it needs everyone's result: taken from the saved totals (brought up to date first if any credit changed).
    if not v_ren then perform public._sdp_saved_totals_ensure(p_school_year, p_semester); end if;
    return query execute
      'with comp as (select * from public._sdp_compliance_saved($4, $5)),
       base as (
         select c.scholar_id_number as sid, s.first_name, s.last_name, s.first_name || '' '' || s.last_name as nm, s.year_level as yl,
                coalesce(nullif(substring(s.year_level from ''[0-9]+''), ''''), ''99'')::int as yr,
                c.community_service, c.community_volunteerism, c.formation_program, c.applicable, c.complied, c.missing
         from comp c join public.scholars s on s.scholar_id_number = c.scholar_id_number
         where ($1 = '''' or position($1 in lower(s.first_name || '' '' || s.last_name)) > 0 or position($1 in lower(s.scholar_id_number)) > 0)
           and ($6 is null or lower(btrim(s.year_level)) = $6) ' || v_where || '
       )
       select b.sid, b.nm, b.community_service, b.community_volunteerism, b.formation_program, b.applicable, b.complied, b.missing, b.yl, count(*) over ()
       from base b order by ' || replace(v_order, '@', 'b') || ' limit $2 offset $3'
    using v_q, v_size, v_off, p_school_year, p_semester, v_yl;
  end if;
end;
$$;
revoke all on function public.scholars_sdp_checklist_page(text, text, text, text, text, text, integer, integer, text) from public, anon;
grant execute on function public.scholars_sdp_checklist_page(text, text, text, text, text, text, integer, integer, text) to authenticated;

-- How many of the Not complied scholars are renewed / not renewed, and for which semester. NO ROW = there is no renewal for the semester after this one (the split is then not offered).
create or replace function public.scholars_sdp_not_complied_by_renewal(p_school_year text, p_semester text, p_year_level text default null)
returns table(renewal_school_year text, renewal_semester text, renewed bigint, not_renewed bigint)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_year text;
  v_sem text;
  v_yl text := nullif(lower(btrim(coalesce(p_year_level, ''))), '');
begin
  if not public.has_staff_tag('sdp_monitoring') then
    raise exception 'Not authorized to view the SDP checklist.';
  end if;
  if p_semester ilike '%summer%' then return; end if;      -- Summer has no SDP requirement
  select n.school_year, n.semester into v_year, v_sem from public._sdp_next_semester(p_school_year, p_semester) n;
  if not exists (select 1 from public.renewal_windows w where w.school_year = v_year and w.term = v_sem and w.testers is null)
     and not exists (select 1 from public._sdp_renewed_ids(v_year, v_sem)) then
    return;
  end if;
  if not public._sdp_renewal_view(p_school_year, p_semester) then perform public._sdp_saved_totals_ensure(p_school_year, p_semester); end if;
  return query
  with done as (select x.scholar_id_number as sid from public._sdp_renewed_ids(v_year, v_sem) x),
  lacking as (
    select c.scholar_id_number as sid
    from public._sdp_compliance_saved(p_school_year, p_semester) c
    join public.scholars s on s.scholar_id_number = c.scholar_id_number
    where c.complied is false and (v_yl is null or lower(btrim(s.year_level)) = v_yl)
  )
  select v_year, v_sem, count(d.sid), count(*) - count(d.sid)
  from lacking l left join done d on d.sid = l.sid;
end;
$$;
revoke all on function public.scholars_sdp_not_complied_by_renewal(text, text, text) from public, anon;
grant execute on function public.scholars_sdp_not_complied_by_renewal(text, text, text) to authenticated;

notify pgrst, 'reload schema';

commit;
