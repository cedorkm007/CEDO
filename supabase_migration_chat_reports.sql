-- ─────────────────────────────────────────────────────────────
-- supabase_migration_chat_reports.sql
-- Scholar chat, Phase 4: reports and "Turn into FAQ".
--
-- WHAT THIS DOES
--   * Reports for the Scholar Helpdesk (staff with the Scholar Helpdesk tag): chats per day, how many chats the FAQs answered by themselves,
--     how many were sent to staff and why, the categories, how fast staff answered, urgent chats, and where things stand right now.
--     These are TEAM totals. Per-person numbers (hd_report_staff) can be read ONLY by the IT administrator account (it.admin1).
--   * Reports for the FAQ Manager (staff with the FAQ Manager tag): the questions scholars typed that found no answer, the FAQs that scholars
--     marked "No, this did not help", the FAQs and topics scholars open most, and how many FAQs need a review. Counts only: this never shows a conversation.
--   * "Turn into FAQ": a Helpdesk staff member sends a question and an answer to the FAQ Manager as a DRAFT request. The scholar's name,
--     e-mail addresses and long numbers are removed automatically, and the chat itself is NOT linked to the request.
--     The FAQ Manager then turns the request into a draft FAQ (never published automatically) or dismisses it.
--   * Nothing existing is changed, deleted or overwritten. New: one table (faq_draft_requests) and the functions below.
--
-- NEEDS (run first, in this order): supabase_migration_faq_manager.sql, supabase_migration_chat_panel.sql, supabase_migration_helpdesk.sql
-- Safe to run twice. To go back: undo_chat_reports.sql (it erases the draft requests that are still in the table; no FAQ and no chat is touched).
-- ─────────────────────────────────────────────────────────────
begin;

do $$
begin
  if to_regclass('public.faq_items') is null or to_regclass('public.faq_search_log') is null then
    raise exception 'STOPPED: run supabase_migration_faq_manager.sql first. Nothing was changed.';
  end if;
  if to_regclass('public.helpdesk_conversations') is null or to_regclass('public.faq_feedback') is null then
    raise exception 'STOPPED: run supabase_migration_chat_panel.sql first. Nothing was changed.';
  end if;
  if to_regprocedure('public.hd_counts()') is null or to_regclass('public.helpdesk_transfers') is null then
    raise exception 'STOPPED: run supabase_migration_helpdesk.sql first. Nothing was changed.';
  end if;
  if to_regprocedure('public.is_it_admin()') is null then
    raise exception 'STOPPED: the IT administrator check (is_it_admin) is missing. Nothing was changed.';
  end if;
end $$;

-- ── 1. The table for "Turn into FAQ" ────────────────────────
create table if not exists public.faq_draft_requests (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  created_by  uuid,
  question    text not null check (btrim(question) <> '' and char_length(question) <= 300),
  answer      text not null default '' check (char_length(answer) <= 4000),
  category    text not null default '' check (char_length(category) <= 120),
  status      text not null default 'new' check (status in ('new', 'used', 'dismissed')),
  handled_by  uuid,
  handled_at  timestamptz,
  faq_item_id uuid references public.faq_items(id) on delete set null
);
create index if not exists faq_draft_requests_status_idx on public.faq_draft_requests (status, created_at desc);
alter table public.faq_draft_requests enable row level security;
-- No policy on purpose: only the functions below read or write this table.
revoke all on public.faq_draft_requests from anon, authenticated;

-- ── 2. Helpers (not callable from the website) ──────────────
-- Helpdesk staff, or the IT administrator, may read the team reports.
create or replace function public._hd_need_reports()
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not (public.is_scholar_helpdesk() or public.is_it_admin()) then
    raise exception 'Not authorized: only staff with the Scholar Helpdesk tag can read the reports.';
  end if;
end;
$$;
revoke all on function public._hd_need_reports() from public, anon, authenticated;

-- A date range in Philippine dates: empty means the last 30 days, a reversed range is turned around, and one year is the most.
create or replace function public._report_range(p_from date, p_to date)
returns table (d_from date, d_to date)
language plpgsql
stable
as $$
declare
  v_today date := (now() at time zone 'Asia/Manila')::date;
  a date := coalesce(p_from, coalesce(p_to, v_today) - 29);
  b date := coalesce(p_to, v_today);
begin
  if a > b then
    d_from := b; d_to := a;
  else
    d_from := a; d_to := b;
  end if;
  if d_to - d_from > 365 then d_from := d_to - 365; end if;
  return next;
end;
$$;
revoke all on function public._report_range(date, date) from public, anon, authenticated;

-- Takes a person's details out of a text: e-mail addresses, numbers of four digits or more, and the words of the scholar's name.
create or replace function public._hd_redact(p_text text, p_scholar text)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  t text := coalesce(p_text, '');
  w text;
  sc record;
begin
  t := regexp_replace(t, '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[email]', 'g');
  t := regexp_replace(t, '\d{4,}', '[number]', 'g');
  select first_name, last_name into sc from public.scholars where scholar_id_number = p_scholar;
  if found then
    foreach w in array regexp_split_to_array(lower(btrim(coalesce(sc.first_name, '') || ' ' || coalesce(sc.last_name, ''))), '\s+') loop
      if char_length(w) >= 3 then
        t := regexp_replace(t, '\m' || regexp_replace(w, '([^a-z0-9 ])', '\\\1', 'g') || '\M', '[name]', 'gi');
      end if;
    end loop;
  end if;
  return t;
end;
$$;
revoke all on function public._hd_redact(text, text) from public, anon, authenticated;

-- ── 3. "Turn into FAQ": the Helpdesk side ───────────────────
-- Returns what was really saved (after the automatic clean-up) so the screen can show it. The chat is not linked to the request.
create or replace function public.hd_draft_faq(p_conversation uuid, p_question text, p_answer text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.helpdesk_conversations;
  v_q text;
  v_a text;
  v_id uuid;
begin
  perform public._hd_need_full();
  if not public._hd_can_open(p_conversation) then raise exception 'You cannot open this chat.'; end if;
  select * into c from public.helpdesk_conversations where id = p_conversation;
  if not found then raise exception 'That chat no longer exists.'; end if;
  if btrim(coalesce(p_question, '')) = '' then raise exception 'Write the question that scholars ask.'; end if;
  if btrim(coalesce(p_answer, '')) = '' then raise exception 'Write the answer.'; end if;
  if char_length(p_question) > 400 then raise exception 'The question is too long (300 letters at most).'; end if;
  if char_length(p_answer) > 5000 then raise exception 'The answer is too long (4000 letters at most).'; end if;
  if (select count(*) from public.faq_draft_requests r where r.created_by = auth.uid() and r.created_at > now() - interval '1 day') >= 30 then
    raise exception 'You have sent 30 requests today. Please wait until tomorrow.';
  end if;
  v_q := btrim(public._hd_redact(p_question, c.scholar_id_number));
  v_a := btrim(public._hd_redact(p_answer, c.scholar_id_number));
  if char_length(v_q) > 300 then raise exception 'The question is too long (300 letters at most).'; end if;
  if char_length(v_a) > 4000 then raise exception 'The answer is too long (4000 letters at most).'; end if;
  insert into public.faq_draft_requests (created_by, question, answer, category)
  values (auth.uid(), v_q, v_a, left(coalesce(c.category, ''), 120)) returning id into v_id;
  return jsonb_build_object('id', v_id, 'question', v_q, 'answer', v_a);
end;
$$;
revoke all on function public.hd_draft_faq(uuid, text, text) from public, anon;
grant execute on function public.hd_draft_faq(uuid, text, text) to authenticated;

-- ── 4. "Turn into FAQ": the FAQ Manager side ────────────────
create or replace function public.faq_admin_drafts(p_status text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public._faq_need_admin();
  if coalesce(p_status, 'new') not in ('new', 'used', 'dismissed', 'all') then raise exception 'Choose New, Used, Dismissed or All.'; end if;
  return coalesce((
    select jsonb_agg(x order by (x->>'created_at') desc) from (
      select jsonb_build_object('id', r.id, 'created_at', r.created_at, 'by', public._faq_name(r.created_by), 'question', r.question, 'answer', r.answer,
               'category', r.category, 'status', r.status, 'faq_item_id', r.faq_item_id, 'handled_at', r.handled_at) as x
        from public.faq_draft_requests r
       where coalesce(p_status, 'new') = 'all' or r.status = coalesce(p_status, 'new')
       order by r.created_at desc limit 200
    ) q), '[]'::jsonb);
end;
$$;
revoke all on function public.faq_admin_drafts(text) from public, anon;
grant execute on function public.faq_admin_drafts(text) to authenticated;

-- Makes a DRAFT FAQ out of the request (it is never published here, and it is not counted as reviewed). Returns the new FAQ's id.
create or replace function public.faq_admin_draft_use(p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.faq_draft_requests;
  v_item uuid;
begin
  perform public._faq_need_admin();
  select * into r from public.faq_draft_requests where id = p_id for update;
  if not found then raise exception 'That request no longer exists.'; end if;
  if r.status = 'used' and r.faq_item_id is not null and exists (select 1 from public.faq_items where id = r.faq_item_id) then return r.faq_item_id; end if;
  v_item := public._faq_write(null, jsonb_build_object('question', r.question, 'answer', r.answer, 'status', 'draft'), 'create', false);
  update public.faq_draft_requests set status = 'used', handled_by = auth.uid(), handled_at = now(), faq_item_id = v_item where id = p_id;
  perform public._faq_log('draft', left(r.question, 200), 'Draft FAQ made from a Helpdesk request');
  return v_item;
end;
$$;
revoke all on function public.faq_admin_draft_use(uuid) from public, anon;
grant execute on function public.faq_admin_draft_use(uuid) to authenticated;

create or replace function public.faq_admin_draft_dismiss(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._faq_need_admin();
  update public.faq_draft_requests set status = 'dismissed', handled_by = auth.uid(), handled_at = now() where id = p_id and status = 'new';
  if not found then raise exception 'That request was already handled or no longer exists.'; end if;
end;
$$;
revoke all on function public.faq_admin_draft_dismiss(uuid) from public, anon;
grant execute on function public.faq_admin_draft_dismiss(uuid) to authenticated;

-- ── 5. The FAQ Manager's report (counts only, never a conversation) ──
create or replace function public.faq_admin_report(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  r record;
  v_months integer;
  v_out jsonb;
begin
  perform public._faq_need_admin();
  select d_from, d_to into r from public._report_range(p_from, p_to);
  select review_months into v_months from public.faq_settings;
  select jsonb_build_object(
    'from', r.d_from, 'to', r.d_to,
    'unanswered', coalesce((
      select jsonb_agg(jsonb_build_object('query', q.query, 'times', q.n, 'last_day', q.last_day) order by q.n desc, q.query)
        from (select l.query, sum(l.times)::int as n, max(l.day) as last_day from public.faq_search_log l where l.day between r.d_from and r.d_to group by l.query order by sum(l.times) desc, l.query limit 50) q), '[]'::jsonb),
    'not_helpful', coalesce((
      select jsonb_agg(jsonb_build_object('id', q.id, 'question', q.question, 'status', q.status, 'topic', q.topic, 'no', q.no, 'yes', q.yes) order by q.no desc, q.yes)
        from (select i.id, i.question, i.status, t.name as topic,
                     count(*) filter (where not f.helpful)::int as no, count(*) filter (where f.helpful)::int as yes
                from public.faq_feedback f join public.faq_items i on i.id = f.item_id left join public.faq_topics t on t.id = i.topic_id
               where f.day between r.d_from and r.d_to
               group by i.id, i.question, i.status, t.name
              having count(*) filter (where not f.helpful) > 0
               order by count(*) filter (where not f.helpful) desc, count(*) filter (where f.helpful) limit 50) q), '[]'::jsonb),
    'top_faqs', coalesce((
      select jsonb_agg(jsonb_build_object('id', q.id, 'question', q.question, 'status', q.status, 'shown', q.n) order by q.n desc, q.question)
        from (select i.id, i.question, i.status, count(*)::int as n
                from public.helpdesk_messages m join public.faq_items i on i.id = (m.payload->>'item_id')::uuid
               where m.sender = 'assistant' and m.kind = 'faq' and (m.created_at at time zone 'Asia/Manila')::date between r.d_from and r.d_to
                 and (m.payload->>'item_id') ~ '^[0-9a-f-]{36}$'
               group by i.id, i.question, i.status order by count(*) desc, i.question limit 20) q), '[]'::jsonb),
    'top_topics', coalesce((
      select jsonb_agg(jsonb_build_object('name', q.name, 'opened', q.n) order by q.n desc, q.name)
        from (select coalesce(p.name, t.name) as name, count(*)::int as n
                from public.helpdesk_messages m
                join public.faq_topics t on t.id = (m.payload->>'topic_id')::uuid
                left join public.faq_topics p on p.id = t.parent_id
               where m.sender = 'scholar' and m.kind = 'menu' and (m.created_at at time zone 'Asia/Manila')::date between r.d_from and r.d_to
                 and (m.payload->>'topic_id') ~ '^[0-9a-f-]{36}$'
               group by coalesce(p.name, t.name) order by count(*) desc, coalesce(p.name, t.name) limit 15) q), '[]'::jsonb),
    'overdue', (select count(*) from public.faq_items where status <> 'archived' and (last_reviewed_at is null or last_reviewed_at < now() - make_interval(months => v_months))),
    'review_months', v_months,
    'drafts_new', (select count(*) from public.faq_draft_requests where status = 'new')
  ) into v_out;
  return v_out;
end;
$$;
revoke all on function public.faq_admin_report(date, date) from public, anon;
grant execute on function public.faq_admin_report(date, date) to authenticated;

-- ── 6. The Helpdesk's team report ───────────────────────────
-- Times are plain clock time (not office hours). A chat counts for the day it was STARTED, a forwarded chat for the day it was FORWARDED.
create or replace function public.hd_report(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  r record;
  v_out jsonb;
begin
  perform public._hd_need_reports();
  select d_from, d_to into r from public._report_range(p_from, p_to);
  with cv as (
    select c.*,
           (c.created_at at time zone 'Asia/Manila')::date as d0,
           (c.forwarded_at at time zone 'Asia/Manila')::date as d1,
           exists (select 1 from public.helpdesk_messages m where m.conversation_id = c.id and m.sender = 'scholar') as has_msg,
           exists (select 1 from public.helpdesk_messages m where m.conversation_id = c.id and m.kind = 'faq') as saw_faq
      from public.helpdesk_conversations c
  ),
  st as (select * from cv where d0 between r.d_from and r.d_to and (erased_at is not null or has_msg)),
  fw as (
    select cv.*,
           case when cv.urgent then 'urgent'
                else coalesce((select m.payload->>'reason' from public.helpdesk_messages m where m.conversation_id = cv.id and m.sender = 'assistant' and m.kind = 'handover' order by m.seq desc limit 1),
                              case when cv.erased_at is not null then 'unknown' else 'button' end) end as reason
      from cv where cv.forwarded_at is not null and cv.d1 between r.d_from and r.d_to
  ),
  rt as (select extract(epoch from (first_staff_reply_at - forwarded_at)) / 60.0 as m, urgent from fw where first_staff_reply_at is not null and first_staff_reply_at >= forwarded_at),
  rs as (select extract(epoch from (resolved_at - forwarded_at)) / 3600.0 as h from fw where resolved_at is not null and resolved_at >= forwarded_at),
  days as (select generate_series(r.d_from, r.d_to, interval '1 day')::date as d)
  select jsonb_build_object(
    'from', r.d_from, 'to', r.d_to,
    'started', (select count(*) from st),
    'answered_by_faq', (select count(*) from st where forwarded_at is null and saw_faq),
    'sent_to_staff', (select count(*) from st where forwarded_at is not null),
    'left_without_answer', (select count(*) from st where forwarded_at is null and not saw_faq),
    'per_day', coalesce((select jsonb_agg(jsonb_build_object('day', days.d, 'started', (select count(*) from st where st.d0 = days.d), 'forwarded', (select count(*) from fw where fw.d1 = days.d)) order by days.d) from days), '[]'::jsonb),
    'forwarded', (select count(*) from fw),
    'reasons', coalesce((select jsonb_agg(jsonb_build_object('reason', x.reason, 'n', x.n) order by x.n desc, x.reason) from (select reason, count(*)::int as n from fw group by reason) x), '[]'::jsonb),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('category', x.category, 'n', x.n) order by x.n desc, x.category) from (select coalesce(nullif(btrim(category), ''), 'Not stated') as category, count(*)::int as n from fw group by 1) x), '[]'::jsonb),
    'reply', jsonb_build_object(
      'answered', (select count(*) from rt),
      'not_answered_yet', (select count(*) from fw where first_staff_reply_at is null),
      'average_min', (select round(avg(m)::numeric, 0) from rt),
      'median_min', (select round((percentile_cont(0.5) within group (order by m))::numeric, 0) from rt),
      'slowest_tenth_min', (select round((percentile_cont(0.9) within group (order by m))::numeric, 0) from rt),
      'within_a_day', (select count(*) from rt where m <= 1440)),
    'urgent', jsonb_build_object(
      'chats', (select count(*) from fw where urgent),
      'median_min', (select round((percentile_cont(0.5) within group (order by m))::numeric, 0) from rt where urgent)),
    'resolved', jsonb_build_object(
      'chats', (select count(*) from rs),
      'median_hours', (select round((percentile_cont(0.5) within group (order by h))::numeric, 1) from rs)),
    'reopened', (select coalesce(sum(reopened_count), 0) from fw),
    'now', jsonb_build_object(
      'waiting_staff', (select count(*) from public.helpdesk_conversations where state = 'waiting_staff'),
      'assigned', (select count(*) from public.helpdesk_conversations where state = 'assigned'),
      'waiting_scholar', (select count(*) from public.helpdesk_conversations where state = 'waiting_scholar'),
      'urgent_open', (select count(*) from public.helpdesk_conversations where urgent and forwarded_at is not null and state <> 'resolved'),
      'oldest_waiting_min', (select round(extract(epoch from (now() - min(forwarded_at))) / 60.0) from public.helpdesk_conversations where state = 'waiting_staff')),
    'per_person_allowed', public.is_it_admin()
  ) into v_out;
  return v_out;
end;
$$;
revoke all on function public.hd_report(date, date) from public, anon;
grant execute on function public.hd_report(date, date) to authenticated;

-- ── 7. Per person: ONLY the IT administrator account ────────
create or replace function public.hd_report_staff(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  r record;
  v_out jsonb;
begin
  if not public.is_it_admin() then raise exception 'Not authorized: per-person numbers are for the IT administrator only.'; end if;
  select d_from, d_to into r from public._report_range(p_from, p_to);
  with msgs as (
    select m.staff_id, m.conversation_id from public.helpdesk_messages m
     where m.sender = 'staff' and m.staff_id is not null and (m.created_at at time zone 'Asia/Manila')::date between r.d_from and r.d_to
  ),
  first_reply as (
    select distinct on (c.id) c.id, m.staff_id, extract(epoch from (m.created_at - c.forwarded_at)) / 60.0 as mins
      from public.helpdesk_conversations c join public.helpdesk_messages m on m.conversation_id = c.id and m.sender = 'staff' and m.staff_id is not null
     where c.forwarded_at is not null and (c.forwarded_at at time zone 'Asia/Manila')::date between r.d_from and r.d_to and m.created_at >= c.forwarded_at
     order by c.id, m.seq
  ),
  res as (select c.resolved_by as staff_id from public.helpdesk_conversations c where c.resolved_by is not null and c.resolved_at is not null and (c.resolved_at at time zone 'Asia/Manila')::date between r.d_from and r.d_to),
  tr as (select t.from_staff, t.to_staff from public.helpdesk_transfers t where (t.created_at at time zone 'Asia/Manila')::date between r.d_from and r.d_to),
  people as (
    select staff_id as s from msgs union select staff_id from first_reply union select staff_id from res
    union select from_staff from tr where from_staff is not null union select to_staff from tr
  )
  select coalesce(jsonb_agg(x order by (x->>'replies')::int desc, x->>'name'), '[]'::jsonb) into v_out from (
    select jsonb_build_object(
      'staff_id', p.s, 'name', public._hd_name(p.s),
      'replies', (select count(*) from msgs where msgs.staff_id = p.s),
      'chats_answered', (select count(distinct conversation_id) from msgs where msgs.staff_id = p.s),
      'first_replies', (select count(*) from first_reply f where f.staff_id = p.s),
      'median_first_reply_min', (select round((percentile_cont(0.5) within group (order by f.mins))::numeric, 0) from first_reply f where f.staff_id = p.s),
      'resolved', (select count(*) from res where res.staff_id = p.s),
      'handed_out', (select count(*) from tr where tr.from_staff = p.s),
      'handed_in', (select count(*) from tr where tr.to_staff = p.s)) as x
      from people p where p.s is not null
  ) q;
  return jsonb_build_object('from', r.d_from, 'to', r.d_to, 'people', v_out);
end;
$$;
revoke all on function public.hd_report_staff(date, date) from public, anon;
grant execute on function public.hd_report_staff(date, date) to authenticated;

notify pgrst, 'reload schema';
commit;
