-- ─────────────────────────────────────────────────────────────
-- supabase_migration_sdp_required_credits.sql
-- SDP MONITORING: A "REQUIRED CREDITS" TAB. SDP Monitoring staff can change how many SDP credits a scholar needs in a semester (for one scholar,
-- a group picked with a filter, or everyone). The scholar is told, and sees the new number on the SDP tab.   Safe to run twice.
-- Undo: undo_sdp_required_credits.sql
-- Run AFTER supabase_migration_sdp_added_credits_shrink.sql (the last SDP update).
--
--   * The standard stays 3 credits per category. A change is saved for ONE semester and ONE category ("Institutional Volunteerism needs 4 in 2nd Semester 2026-2027").
--     It can be 0 to 20. Setting it back to 3 removes the change.
--   * The credits added after an approved SDP reconsideration are still ADDED on top (a scholar who needs 4 and was added 2 needs 6).
--   * Everything that works out the requirement now reads one list (the new view sdp_required_extra_v = the reconsideration credits + the changes made here):
--     the Checklist, the scholar's SDP tab, the carry-over of extra credits to the next semester, the renewal's SDP check and the SDP reconsideration.
--     Nothing else about how credits are counted changes. Scholars that were never changed are worked out exactly as before.
--   * Every change is written to a history (who, when, what it was, what it became, why), and each scholar gets a notification.
--   * Adds 2 tables (the changes, their history), 1 view, 8 functions, and replaces 11 existing functions (only where they read the credits owed).
--     Nothing is deleted.
-- ─────────────────────────────────────────────────────────────

begin;

do $$ begin
  if to_regprocedure('public._sdp_debts_refresh(text[])') is null or to_regprocedure('public.scholars_sdp_extra_required_for(text,text,text[])') is null
     or to_regprocedure('public._sdp_period_totals_ids(text,text,text[])') is null or to_regprocedure('public._actor_name()') is null then
    raise exception 'STOPPED, nothing changed: run supabase_migration_sdp_added_credits_shrink.sql (and the earlier SDP files) first.';
  end if;
end $$;

-- ── 1. The changes made here, and their history ─────────────────────────
create table if not exists public.sdp_required_overrides (
  id                uuid primary key default gen_random_uuid(),
  scholar_id_number text not null references public.scholars(scholar_id_number) on delete cascade,
  school_year       text not null,
  semester          text not null,
  category          text not null check (category in ('community_service', 'community_volunteerism', 'formation_program')),
  required          integer not null check (required between 0 and 20),
  reason            text not null default '',
  set_by            uuid,
  set_by_label      text,
  set_at            timestamptz not null default now(),
  unique (scholar_id_number, school_year, semester, category)
);
create index if not exists sdp_required_overrides_period_idx on public.sdp_required_overrides (school_year, semester);
alter table public.sdp_required_overrides enable row level security;      -- no policy: only the functions below read or write it
revoke all on table public.sdp_required_overrides from public, anon, authenticated;

create table if not exists public.sdp_required_changes (
  id                uuid primary key default gen_random_uuid(),
  batch_id          uuid not null,
  scholar_id_number text not null references public.scholars(scholar_id_number) on delete cascade,
  school_year       text not null,
  semester          text not null,
  category          text not null,
  old_required      integer not null,
  new_required      integer not null,
  action            text not null check (action in ('set', 'reset')),
  reason            text not null default '',
  changed_by        uuid,
  changed_by_label  text,
  changed_at        timestamptz not null default now()
);
create index if not exists sdp_required_changes_scholar_idx on public.sdp_required_changes (scholar_id_number, changed_at desc);
create index if not exists sdp_required_changes_batch_idx on public.sdp_required_changes (batch_id);
alter table public.sdp_required_changes enable row level security;
revoke all on table public.sdp_required_changes from public, anon, authenticated;

-- ── 2. ONE list of what is added to (or taken from) the standard 3 ─────────────
-- Same columns as sdp_reconsideration_debts, so the functions below only needed the table name replaced. A change made here is stored as the NUMBER REQUIRED,
-- and shows here as the difference from the standard (4 needed = +1, 2 needed = -1). A number equal to the standard adds nothing.
create or replace view public.sdp_required_extra_v as
  select d.scholar_id_number, d.category, d.amount::integer as amount, d.apply_school_year, d.apply_semester
  from public.sdp_reconsideration_debts d
  union all
  select o.scholar_id_number, o.category, (o.required - public.sdp_category_credit_required())::integer, o.school_year, o.semester
  from public.sdp_required_overrides o
  where o.required <> public.sdp_category_credit_required();
revoke all on table public.sdp_required_extra_v from public, anon, authenticated;

-- ── 3. The existing functions read that list instead of only the reconsideration credits ──────
-- Each function is read from the database as it is NOW and only the table name is replaced; if one does not look as expected, NOTHING is changed.
do $$
declare
  rule record;
  v_def text;
  v_n integer;
  v_todo text[] := '{}';
begin
  for rule in
    select * from (values
      ('public._sdp_compliance(text,text,text)',                $q$from public.sdp_reconsideration_debts d where d.apply_school_year$q$, $q$from public.sdp_required_extra_v d where d.apply_school_year$q$, 1),
      ('public._sdp_compliance_ids(text,text,text[])',           $q$from public.sdp_reconsideration_debts d where d.apply_school_year$q$, $q$from public.sdp_required_extra_v d where d.apply_school_year$q$, 1),
      ('public._sdp_compliance_saved_plain(text,text)',          $q$from public.sdp_reconsideration_debts d where d.apply_school_year$q$, $q$from public.sdp_required_extra_v d where d.apply_school_year$q$, 1),
      ('public._sdp_period_totals(text,text,text)',              $q$public.sdp_reconsideration_debts d$q$, $q$public.sdp_required_extra_v d$q$, 2),
      ('public._sdp_period_totals_ids(text,text,text[])',        $q$public.sdp_reconsideration_debts d$q$, $q$public.sdp_required_extra_v d$q$, 2),
      ('public._sdp_required_map(text,text,text)',               $q$public.sdp_reconsideration_debts d$q$, $q$public.sdp_required_extra_v d$q$, 1),
      ('public.scholars_sdp_extra_required(text,text)',          $q$public.sdp_reconsideration_debts d$q$, $q$public.sdp_required_extra_v d$q$, 1),
      ('public.scholars_sdp_extra_required_for(text,text,text[])', $q$public.sdp_reconsideration_debts d$q$, $q$public.sdp_required_extra_v d$q$, 1),
      ('public._sdp_debts_refresh(text[])',                      $q$public.sdp_reconsideration_debts d2$q$, $q$public.sdp_required_extra_v d2$q$, 1),
      ('public._sdp_data_fingerprint()',                         $q$from public.sdp_reconsideration_debts d);$q$,
        $q$from public.sdp_reconsideration_debts d) || case when exists (select 1 from public.sdp_required_overrides) then '|' || (select count(*)::text || ':' || coalesce(sum(hashtext(o.id::text || o.scholar_id_number || o.category || '/' || o.required::text || '/' || o.school_year || '/' || o.semester)::bigint), 0)::text from public.sdp_required_overrides o) else '' end;$q$, 1),
      ('public.scholar_live_stamp()',                            $q$public._live_part('select count(*) from public.sdp_reconsideration_debts where scholar_id_number = $1', v_id),$q$,
        $q$public._live_part('select count(*) from public.sdp_reconsideration_debts where scholar_id_number = $1', v_id),
    public._live_part('select count(*) || '':'' || coalesce(max(set_at)::text, '''') from public.sdp_required_overrides where scholar_id_number = $1', v_id),$q$, 1)
    ) as t(sig, f, t, n)
  loop
    v_def := pg_get_functiondef(rule.sig::regprocedure);
    v_n := (length(v_def) - length(replace(v_def, rule.f, ''))) / length(rule.f);
    if v_n = 0 and position(rule.t in v_def) > 0 then continue; end if;      -- already done (this file was run before)
    if v_n <> rule.n then
      raise exception 'STOPPED, nothing changed: % does not look as expected (found % place(s) to change, expected %). Please tell the developer.', rule.sig, v_n, rule.n;
    end if;
    execute replace(v_def, rule.f, rule.t);
  end loop;
end $$;

-- ── 4. Who is in a group (one place, used by the list and by "apply") ────────────
create or replace function public._sdp_required_match(
  p_school_year text, p_semester text, p_search text, p_year_level text, p_school text, p_course text, p_only_changed boolean
)
returns table(sid text)
language sql
stable
security definer
set search_path = public
as $$
  select s.scholar_id_number
  from public.scholars s
  where s.status <> 'Removed'
    and (nullif(lower(btrim(coalesce(p_search, ''))), '') is null
         or position(lower(btrim(p_search)) in lower(s.first_name || ' ' || s.last_name)) > 0
         or position(lower(btrim(p_search)) in lower(s.scholar_id_number)) > 0)
    and (nullif(btrim(coalesce(p_year_level, '')), '') is null or lower(btrim(s.year_level)) = lower(btrim(p_year_level)))
    and (nullif(btrim(coalesce(p_school, '')), '') is null or lower(btrim(s.school)) = lower(btrim(p_school)))
    and (nullif(btrim(coalesce(p_course, '')), '') is null or lower(btrim(s.course)) = lower(btrim(p_course)))
    and (not coalesce(p_only_changed, false) or exists (
          select 1 from public.sdp_required_overrides o where o.scholar_id_number = s.scholar_id_number and o.school_year = p_school_year and o.semester = p_semester));
$$;
revoke all on function public._sdp_required_match(text, text, text, text, text, text, boolean) from public, anon, authenticated;

-- The choices of the filters (year levels, schools, courses that exist on the scholars' records).
create or replace function public.sdp_required_options()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_staff_tag('sdp_monitoring') then raise exception 'Not authorized to manage the required SDP credits.'; end if;
  return jsonb_build_object(
    'year_levels', coalesce((select jsonb_agg(v order by v) from (select distinct btrim(s.year_level) v from public.scholars s where s.status <> 'Removed' and btrim(coalesce(s.year_level, '')) <> '') x), '[]'::jsonb),
    'schools', coalesce((select jsonb_agg(v order by v) from (select distinct btrim(s.school) v from public.scholars s where s.status <> 'Removed' and btrim(coalesce(s.school, '')) <> '') x), '[]'::jsonb),
    'courses', coalesce((select jsonb_agg(v order by v) from (select distinct btrim(s.course) v from public.scholars s where s.status <> 'Removed' and btrim(coalesce(s.course, '')) <> '') x), '[]'::jsonb));
end;
$$;
revoke all on function public.sdp_required_options() from public, anon;
grant execute on function public.sdp_required_options() to authenticated;

-- All the scholar numbers of a group (to apply a change to everyone in the filter, a few hundred at a time).
create or replace function public.sdp_required_ids(
  p_school_year text, p_semester text, p_search text default '', p_year_level text default null, p_school text default null, p_course text default null, p_only_changed boolean default false
)
returns text[]
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_staff_tag('sdp_monitoring') then raise exception 'Not authorized to manage the required SDP credits.'; end if;
  return coalesce((select array_agg(m.sid order by m.sid) from public._sdp_required_match(p_school_year, p_semester, p_search, p_year_level, p_school, p_course, p_only_changed) m), '{}'::text[]);
end;
$$;
revoke all on function public.sdp_required_ids(text, text, text, text, text, text, boolean) from public, anon;
grant execute on function public.sdp_required_ids(text, text, text, text, text, text, boolean) to authenticated;

-- One page of the list: the requirement of each scholar for the chosen semester, split into the standard, what was added (reconsideration) and what CEDO set.
create or replace function public.sdp_required_page(
  p_school_year text, p_semester text, p_search text default '', p_year_level text default null, p_school text default null, p_course text default null,
  p_only_changed boolean default false, p_page integer default 1, p_page_size integer default 50
)
returns table(
  scholar_id_number text, name text, year_level text, school text, course text,
  required_cs integer, required_cv integer, required_fp integer,
  set_cs integer, set_cv integer, set_fp integer,
  added_cs integer, added_cv integer, added_fp integer,
  reason text, total_count bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_size integer := least(greatest(coalesce(p_page_size, 50), 1), 200);
  v_off integer := (greatest(coalesce(p_page, 1), 1) - 1) * v_size;
  v_std integer := public.sdp_category_credit_required();
begin
  if not public.has_staff_tag('sdp_monitoring') then raise exception 'Not authorized to manage the required SDP credits.'; end if;
  return query
  with m as (
    select s.scholar_id_number as sid, s.first_name, s.last_name, s.year_level as yl, s.school as sc, s.course as co
    from public.scholars s
    where s.scholar_id_number in (select x.sid from public._sdp_required_match(p_school_year, p_semester, p_search, p_year_level, p_school, p_course, p_only_changed) x)
  ), pg as (
    select m.*, count(*) over () as total from m order by lower(m.last_name), lower(m.first_name), m.sid limit v_size offset v_off
  ), ov as (
    select o.scholar_id_number as sid,
      max(o.required) filter (where o.category = 'community_service') as cs, max(o.required) filter (where o.category = 'community_volunteerism') as cv, max(o.required) filter (where o.category = 'formation_program') as fp,
      (array_agg(o.reason order by o.set_at desc))[1] as reason
    from public.sdp_required_overrides o
    where o.school_year = p_school_year and o.semester = p_semester and o.scholar_id_number in (select pg1.sid from pg pg1)
    group by o.scholar_id_number
  ), dd as (
    select d.scholar_id_number as sid,
      coalesce(sum(d.amount) filter (where d.category = 'community_service'), 0)::integer as cs, coalesce(sum(d.amount) filter (where d.category = 'community_volunteerism'), 0)::integer as cv,
      coalesce(sum(d.amount) filter (where d.category = 'formation_program'), 0)::integer as fp
    from public.sdp_reconsideration_debts d
    where d.apply_school_year = p_school_year and d.apply_semester = p_semester and d.scholar_id_number in (select pg2.sid from pg pg2)
    group by d.scholar_id_number
  )
  select pg.sid, pg.first_name || ' ' || pg.last_name, pg.yl, pg.sc, pg.co,
    coalesce(ov.cs, v_std) + coalesce(dd.cs, 0), coalesce(ov.cv, v_std) + coalesce(dd.cv, 0), coalesce(ov.fp, v_std) + coalesce(dd.fp, 0),
    ov.cs, ov.cv, ov.fp,
    coalesce(dd.cs, 0), coalesce(dd.cv, 0), coalesce(dd.fp, 0),
    ov.reason, pg.total
  from pg left join ov on ov.sid = pg.sid left join dd on dd.sid = pg.sid
  order by lower(pg.last_name), lower(pg.first_name), pg.sid;
end;
$$;
revoke all on function public.sdp_required_page(text, text, text, text, text, text, boolean, integer, integer) from public, anon;
grant execute on function public.sdp_required_page(text, text, text, text, text, text, boolean, integer, integer) to authenticated;

-- ── 5. Change the requirement of the scholars given (the screen sends a few hundred at a time) ────────
-- p_cs / p_cv / p_fp: the number now needed in Institutional Volunteerism / Community Volunteerism / Formation Program (null = leave that category alone).
-- p_reset = true: take away every change made here for these scholars in this semester (back to the standard).
create or replace function public.sdp_required_apply(
  p_school_year text, p_semester text, p_ids text[], p_cs integer, p_cv integer, p_fp integer, p_reset boolean, p_reason text, p_batch uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_std integer := public.sdp_category_credit_required();
  v_reason text := left(btrim(coalesce(p_reason, '')), 500);
  v_batch uuid := coalesce(p_batch, gen_random_uuid());
  v_uid uuid := auth.uid();
  v_label text := public._actor_name();
  v_cats text[] := array['community_service', 'community_volunteerism', 'formation_program'];
  v_term text := public._renewal_term_label(p_school_year, p_semester);
  v_ids text[];
  v_aff text[] := '{}';
  v_sid text;
  v_cat text;
  v_name text;
  v_want integer;
  v_old integer;
  v_target integer;
  v_body text;
  v_changes integer := 0;
  v_rec record;
begin
  if not public.has_staff_tag('sdp_monitoring') then raise exception 'Not authorized to manage the required SDP credits.'; end if;
  if coalesce(btrim(p_school_year), '') = '' or coalesce(btrim(p_semester), '') = '' then raise exception 'Choose the semester first.'; end if;
  if p_semester ilike 'summer%' then raise exception 'Summer has no SDP requirement, so it cannot be changed.'; end if;
  if char_length(v_reason) < 3 then raise exception 'Please write the reason for the change.'; end if;
  if not coalesce(p_reset, false) and p_cs is null and p_cv is null and p_fp is null then raise exception 'Enter the number of credits for at least one category.'; end if;
  if (p_cs is not null and (p_cs < 0 or p_cs > 20)) or (p_cv is not null and (p_cv < 0 or p_cv > 20)) or (p_fp is not null and (p_fp < 0 or p_fp > 20)) then
    raise exception 'The credits needed must be a whole number from 0 to 20.';
  end if;
  if coalesce(array_length(p_ids, 1), 0) = 0 then raise exception 'No scholars were chosen.'; end if;
  if array_length(p_ids, 1) > 1000 then raise exception 'Too many scholars at once (the screen sends a few hundred at a time).'; end if;

  select coalesce(array_agg(distinct s.scholar_id_number), '{}') into v_ids from public.scholars s where s.scholar_id_number = any (p_ids) and s.status <> 'Removed';

  foreach v_sid in array v_ids loop
    v_body := '';
    foreach v_cat in array v_cats loop
      if coalesce(p_reset, false) then v_want := v_std;
      else
        v_want := case v_cat when 'community_service' then p_cs when 'community_volunteerism' then p_cv else p_fp end;
        if v_want is null then continue; end if;
      end if;
      select o.required into v_old from public.sdp_required_overrides o
        where o.scholar_id_number = v_sid and o.school_year = p_school_year and o.semester = p_semester and o.category = v_cat;
      v_old := coalesce(v_old, v_std);
      v_target := v_want;
      continue when v_target = v_old;
      if v_target = v_std then
        delete from public.sdp_required_overrides o where o.scholar_id_number = v_sid and o.school_year = p_school_year and o.semester = p_semester and o.category = v_cat;
      else
        insert into public.sdp_required_overrides (scholar_id_number, school_year, semester, category, required, reason, set_by, set_by_label, set_at)
        values (v_sid, p_school_year, p_semester, v_cat, v_target, v_reason, v_uid, v_label, now())
        on conflict (scholar_id_number, school_year, semester, category)
        do update set required = excluded.required, reason = excluded.reason, set_by = excluded.set_by, set_by_label = excluded.set_by_label, set_at = excluded.set_at;
      end if;
      insert into public.sdp_required_changes (batch_id, scholar_id_number, school_year, semester, category, old_required, new_required, action, reason, changed_by, changed_by_label)
      values (v_batch, v_sid, p_school_year, p_semester, v_cat, v_old, v_target, case when v_target = v_std and coalesce(p_reset, false) then 'reset' else 'set' end, v_reason, v_uid, v_label);
      v_name := case v_cat when 'community_service' then 'Institutional Volunteerism' when 'community_volunteerism' then 'Community Volunteerism' else 'Formation Program' end;
      v_body := v_body || case when v_body = '' then '' else '; ' end || v_name || ': ' || v_old || ' to ' || v_target || ' credit' || case when v_target = 1 then '' else 's' end;
      v_changes := v_changes + 1;
    end loop;
    if v_body <> '' then
      v_aff := array_append(v_aff, v_sid);
      perform public._notify_scholar(v_sid, 'sdp_required_changed', 'Your SDP requirement was updated',
        'CEDO changed the SDP credits you need for ' || v_term || ' (' || v_body || '). Reason: ' || v_reason || ' You can see the new numbers on your SDP tab.', null);
    end if;
  end loop;

  if coalesce(array_length(v_aff, 1), 0) > 0 then
    perform public._sdp_debts_refresh(v_aff);      -- credits added after a reconsideration follow the new requirement of the semester they came from
    -- an application that looks at this semester's SDP is checked again (it may be complete now, or no longer)
    for v_rec in
      select distinct r.scholar_id_number as sid
      from public.renewal_records r
      cross join lateral public._renewal_basis(r.school_year, r.term) b
      where r.scholar_id_number = any (v_aff) and b.basis_school_year = p_school_year and b.basis_term = p_semester and public._renewal_is_active_stage(r.stage)
    loop
      perform public._renewal_recheck_scholar(v_rec.sid);
    end loop;
  end if;
  return jsonb_build_object('batch_id', v_batch, 'scholars_changed', coalesce(array_length(v_aff, 1), 0), 'changes', v_changes, 'scholars_checked', coalesce(array_length(v_ids, 1), 0));
end;
$$;
revoke all on function public.sdp_required_apply(text, text, text[], integer, integer, integer, boolean, text, uuid) from public, anon;
grant execute on function public.sdp_required_apply(text, text, text[], integer, integer, integer, boolean, text, uuid) to authenticated;

-- ── 6. History ─────────────────────────────────────────────
create or replace function public.sdp_required_history(p_scholar_id_number text)
returns table(changed_at timestamptz, school_year text, semester text, category text, old_required integer, new_required integer, action text, reason text, changed_by_label text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_staff_tag('sdp_monitoring') then raise exception 'Not authorized to manage the required SDP credits.'; end if;
  return query
  select c.changed_at, c.school_year, c.semester, c.category, c.old_required, c.new_required, c.action, c.reason, c.changed_by_label
  from public.sdp_required_changes c where c.scholar_id_number = p_scholar_id_number order by c.changed_at desc, c.category limit 200;
end;
$$;
revoke all on function public.sdp_required_history(text) from public, anon;
grant execute on function public.sdp_required_history(text) to authenticated;

-- The latest changes, one line for each time a change was applied (to one scholar or to a whole group).
create or replace function public.sdp_required_batches(p_limit integer default 30)
returns table(batch_id uuid, changed_at timestamptz, changed_by_label text, school_year text, semester text, reason text, scholars bigint, summary text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_staff_tag('sdp_monitoring') then raise exception 'Not authorized to manage the required SDP credits.'; end if;
  return query
  select c.batch_id, min(c.changed_at), max(c.changed_by_label), max(c.school_year), max(c.semester), max(c.reason), count(distinct c.scholar_id_number),
    string_agg(distinct (case c.category when 'community_service' then 'Institutional Volunteerism' when 'community_volunteerism' then 'Community Volunteerism' else 'Formation Program' end)
      || ': ' || case when c.action = 'reset' then 'back to ' || c.new_required else 'now ' || c.new_required end, '; ')
  from public.sdp_required_changes c
  group by c.batch_id
  order by min(c.changed_at) desc
  limit least(greatest(coalesce(p_limit, 30), 1), 100);
end;
$$;
revoke all on function public.sdp_required_batches(integer) from public, anon;
grant execute on function public.sdp_required_batches(integer) to authenticated;

-- ── 7. The scholar's own view: what CEDO changed for the semester shown on the SDP tab ─────────
create or replace function public.fetch_scholar_sdp_adjustment()
returns table(category text, required integer, reason text, set_at timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_id text := public.current_scholar_id_number();
  v_year text;
  v_sem text;
begin
  if v_id is null then raise exception 'Only signed-in scholars can view SDP progress.'; end if;
  select vp.school_year, vp.semester into v_year, v_sem from public._sdp_view_period(v_id) vp;
  if v_year is null or v_sem is null then return; end if;
  return query
  select o.category, o.required, o.reason, o.set_at
  from public.sdp_required_overrides o
  where o.scholar_id_number = v_id and o.school_year = v_year and o.semester = v_sem and o.required <> public.sdp_category_credit_required();
end;
$$;
revoke all on function public.fetch_scholar_sdp_adjustment() from public, anon;
grant execute on function public.fetch_scholar_sdp_adjustment() to authenticated;

commit;
