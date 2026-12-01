-- ─────────────────────────────────────────────────────────────
-- supabase_migration_consultation_bulk_consultant.sql
-- CONSULTATION TOOL > BULK ADD RECORDS: A "CONSULTANT" COLUMN.   Safe to run twice.   Undo: undo_consultation_bulk_consultant.sql
--
--   * Each row of the file may name the CONSULTANT (name or username). Empty = the staff member who uploads, as before.
--   * Only consultation staff can be named: someone who has the Scholar Consultation tool, or who already has consultation records.
--   * A name that matches nobody, or more than one person, is refused with a message (that row is not added).
--   * Who uploaded each bulk record is noted in a new small table (counseling_bulk_encoded).
--   * No existing record is changed or deleted. No existing table is altered.
-- Needs supabase_migration_consultation_bulk_records.sql.
-- ─────────────────────────────────────────────────────────────

begin;

do $$ begin
  if to_regprocedure('public.counseling_bulk_records(jsonb,boolean)') is null then
    raise exception 'STOPPED, nothing changed: run supabase_migration_consultation_bulk_records.sql first.';
  end if;
end $$;

-- who uploaded a bulk record (the record itself shows the consultant)
create table if not exists public.counseling_bulk_encoded (
  record_id uuid primary key references public.scholar_counseling_records(id) on delete cascade,
  encoded_by uuid,
  encoded_at timestamptz not null default now()
);
alter table public.counseling_bulk_encoded enable row level security;
revoke all on table public.counseling_bulk_encoded from anon, authenticated;

-- "Juan  D. Cruz" and "juan d cruz" are the same name
create or replace function public._counseling_name_key(p text)
returns text language sql immutable as $$
  select btrim(regexp_replace(translate(lower(coalesce(p, '')), '.,', '  '), '\s+', ' ', 'g'));
$$;
revoke all on function public._counseling_name_key(text) from public, anon, authenticated;

-- The staff who may be named as consultant.
create or replace function public._counseling_consultant_list()
returns table(id uuid, username text, name text, keys text[])
language sql stable security definer set search_path = public as $$
  select u.id, u.username,
         btrim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')),
         array_remove(array[
           public._counseling_name_key(u.username),
           public._counseling_name_key(concat_ws(' ', u.first_name, u.last_name)),
           public._counseling_name_key(concat_ws(' ', u.first_name, u.last_name, u.suffix)),
           public._counseling_name_key(concat_ws(' ', u.last_name, u.first_name)),
           public._counseling_name_key(concat_ws(' ', u.first_name, left(nullif(btrim(u.middle_name), ''), 1), u.last_name)),
           public._counseling_name_key(concat_ws(' ', u.first_name, nullif(btrim(u.middle_name), ''), u.last_name)),
           public._counseling_name_key(concat_ws(' ', u.last_name, u.first_name, left(nullif(btrim(u.middle_name), ''), 1))),
           public._counseling_name_key(concat_ws(' ', u.last_name, u.first_name, nullif(btrim(u.middle_name), '')))
         ], '')
  from public.users u
  where exists (select 1 from public.staff_account_tags t where t.staff_id = u.id and t.tag_key = 'scholar_counseling')
     or exists (select 1 from public.scholar_counseling_records r where r.consulted_by = u.id);
$$;
revoke all on function public._counseling_consultant_list() from public, anon, authenticated;

-- For the screen: the names that can be written in the Consultant column.
create or replace function public.counseling_bulk_consultants()
returns table(name text, username text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_scholar_counseling_staff() then raise exception 'Not authorized to use the Scholar Consultation Tool.'; end if;
  return query select c.name, c.username from public._counseling_consultant_list() c order by lower(c.name), c.username;
end; $$;
revoke all on function public.counseling_bulk_consultants() from public, anon;
grant execute on function public.counseling_bulk_consultants() to authenticated;

create or replace function public.counseling_bulk_records(p_rows jsonb, p_dry_run boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  e record;
  v_out jsonb := '[]'::jsonb;
  v_seen text[] := '{}';
  v_today date := (now() at time zone 'Asia/Manila')::date;
  v_ok boolean; v_err text; v_dup boolean;
  v_id_in text; v_id text; v_name text; v_cur text;
  v_date date; v_date_in text;
  v_status text; v_status_in text; v_visit text; v_visit_in text;
  v_fail text; v_find text; v_rec text; v_key text;
  v_con_in text; v_con uuid; v_con_name text; v_con_matches integer; v_record uuid;
begin
  if not public.is_scholar_counseling_staff() then
    raise exception 'Not authorized to use the Scholar Consultation Tool.';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'The rows must be a list.'; end if;
  if jsonb_array_length(p_rows) > 500 then raise exception 'At most 500 rows can be sent at a time.'; end if;

  for e in select x.elem, x.n from jsonb_array_elements(p_rows) with ordinality as x(elem, n) order by x.n loop
    v_ok := true; v_err := null; v_dup := false; v_name := null; v_status := null; v_visit := null; v_date := null; v_id := null;
    v_con := null; v_con_name := null;
    v_id_in := btrim(coalesce(e.elem ->> 'id', ''));
    v_date_in := btrim(coalesce(e.elem ->> 'date', ''));
    v_status_in := btrim(coalesce(e.elem ->> 'status', ''));
    v_visit_in := btrim(coalesce(e.elem ->> 'visit_type', ''));
    v_fail := btrim(coalesce(e.elem ->> 'failed', ''));
    v_find := btrim(coalesce(e.elem ->> 'findings', ''));
    v_rec := btrim(coalesce(e.elem ->> 'recommendations', ''));
    v_con_in := btrim(coalesce(e.elem ->> 'consultant', ''));

    -- the scholar
    if v_id_in = '' then v_ok := false; v_err := 'The Scholar ID is empty.';
    else
      select s.scholar_id_number, btrim(s.first_name || ' ' || s.last_name), s.status into v_id, v_name, v_cur
        from public.scholars s where lower(s.scholar_id_number) = lower(v_id_in) limit 1;
      if v_id is null then v_ok := false; v_err := 'No scholar has the Scholar ID "' || left(v_id_in, 40) || '".'; end if;
    end if;
    -- the date
    if v_ok then
      if v_date_in = '' then v_ok := false; v_err := 'The date visited is empty.';
      else
        begin
          if v_date_in !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'bad'; end if;
          v_date := v_date_in::date;
        exception when others then v_ok := false; v_err := 'The date visited "' || left(v_date_in, 30) || '" is not a valid date.';
        end;
        if v_ok and v_date > v_today then v_ok := false; v_err := 'The date visited is in the future (these are past records).';
        elsif v_ok and v_date < date '2000-01-01' then v_ok := false; v_err := 'The date visited is too old to be right.';
        end if;
      end if;
    end if;
    -- the consultant (empty = the person uploading)
    if v_ok then
      if v_con_in = '' then
        v_con := auth.uid();
        select btrim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')) into v_con_name from public.users u where u.id = v_con;
      else
        -- a username wins over a name that happens to look the same
        select count(*), (array_agg(c.id))[1], (array_agg(c.name))[1] into v_con_matches, v_con, v_con_name
          from public._counseling_consultant_list() c where public._counseling_name_key(c.username) = public._counseling_name_key(v_con_in);
        if v_con_matches <> 1 then
          select count(*), (array_agg(c.id))[1], (array_agg(c.name))[1] into v_con_matches, v_con, v_con_name
            from public._counseling_consultant_list() c where public._counseling_name_key(v_con_in) = any (c.keys);
        end if;
        if v_con_matches = 0 then v_ok := false; v_con := null; v_con_name := null; v_err := 'No consultation staff is named "' || left(v_con_in, 60) || '". Use a name or username from the list.';
        elsif v_con_matches > 1 then v_ok := false; v_con := null; v_con_name := null; v_err := 'More than one staff account is named "' || left(v_con_in, 60) || '". Write the username instead.';
        end if;
      end if;
    end if;
    -- the status (empty = the scholar's current status) and the visit type (empty = Office)
    if v_ok then
      if v_status_in = '' then v_status := v_cur;
      else select s into v_status from unnest(array['Regular', 'Probationary', 'On leave', 'Reconsidered', 'Removed']) s where lower(s) = lower(v_status_in) limit 1;
        if v_status is null then v_ok := false; v_err := 'The status "' || left(v_status_in, 30) || '" is not one of Regular, Probationary, On leave, Reconsidered or Removed.'; end if;
      end if;
    end if;
    if v_ok then
      if v_visit_in = '' then v_visit := 'Office';
      else select s into v_visit from unnest(array['Office', 'KSB Client', 'Home Visit']) s where lower(s) = lower(v_visit_in) limit 1;
        if v_visit is null then v_ok := false; v_err := 'The visit type "' || left(v_visit_in, 30) || '" is not Office, KSB Client or Home Visit.'; end if;
      end if;
    end if;
    if v_ok and (char_length(v_fail) > 1000 or char_length(v_find) > 5000 or char_length(v_rec) > 5000) then
      v_ok := false; v_err := 'A text is too long (failed subjects up to 1,000 characters; findings and recommendations up to 5,000).';
    end if;
    -- already recorded (in the database, or earlier in this same file)?
    if v_ok then
      v_key := lower(v_id) || '|' || v_date::text || '|' || v_visit || '|' || v_fail || '|' || v_find || '|' || v_rec;
      v_dup := v_key = any (v_seen) or exists (
        select 1 from public.scholar_counseling_records r
        where r.scholar_id_number = v_id and r.date_visited = v_date and r.visit_type = v_visit
          and btrim(r.failed_subjects) = v_fail and btrim(r.findings) = v_find and btrim(r.staff_recommendations) = v_rec);
      v_seen := v_seen || v_key;
      if not v_dup and not coalesce(p_dry_run, true) then
        insert into public.scholar_counseling_records (scholar_id_number, status, consulted_by, date_visited, failed_subjects, findings, staff_recommendations, visit_type)
        values (v_id, v_status, v_con, v_date, v_fail, v_find, v_rec, v_visit)
        returning id into v_record;
        insert into public.counseling_bulk_encoded (record_id, encoded_by) values (v_record, auth.uid()) on conflict do nothing;
      end if;
    end if;

    v_out := v_out || jsonb_build_array(jsonb_build_object('i', e.n, 'ok', v_ok, 'duplicate', v_dup, 'error', v_err, 'scholar_id', v_id, 'name', v_name,
                                                          'status', v_status, 'visit_type', v_visit, 'date', v_date, 'consultant', v_con_name));
  end loop;
  return v_out;
end;
$$;
revoke all on function public.counseling_bulk_records(jsonb, boolean) from public, anon;
grant execute on function public.counseling_bulk_records(jsonb, boolean) to authenticated;

notify pgrst, 'reload schema';

commit;
