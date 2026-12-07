-- ─────────────────────────────────────────────────────────────
-- check_consultation_auto_no_show_readonly.sql
-- READ ONLY: changes nothing. Run it BEFORE supabase_migration_consultation_auto_no_show.sql to see which past bookings
-- are still unmarked, and what that file will do with each one. No rows = there are none.
-- ─────────────────────────────────────────────────────────────
with past as (
  select x.scholar_id_number, x.staff_id, x.starts_at,
         (x.starts_at at time zone 'Asia/Manila')::date as day,
         case when extract(hour from x.starts_at at time zone 'Asia/Manila') < 12 then 'AM' else 'PM' end as half,
         x.record_id, x.referral_id
  from public.counseling_slots x
  where x.state = 'booked' and x.scholar_id_number is not null
), due as (
  select p.*,
         greatest((p.day::timestamp + case when p.half = 'AM' then interval '12 hours' else interval '17 hours' end) at time zone 'Asia/Manila', p.starts_at + interval '1 hour') as due_at,
         (exists (select 1 from public.scholar_counseling_records c where c.scholar_id_number = p.scholar_id_number and c.date_visited = p.day)
          or exists (select 1 from public.counseling_slots o where o.scholar_id_number = p.scholar_id_number and o.state = 'attended' and (o.starts_at at time zone 'Asia/Manila')::date = p.day)) as has_record
  from past p
)
select d.day as booked_day, d.half, d.scholar_id_number,
       btrim(s.last_name || ', ' || s.first_name) as scholar,
       btrim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')) as consultation_staff,
       case when d.record_id is not null then 'Renewal' when d.referral_id is not null then 'Referral' else 'Booked by the scholar' end as kind,
       case when d.has_record then 'LEFT ALONE (the scholar has a Daily Record or an attended appointment that day)' else 'Will be marked No-show (no message sent)' end as what_will_happen,
       count(*) over () as total_listed
from due d
left join public.scholars s on s.scholar_id_number = d.scholar_id_number
left join public.users u on u.id = d.staff_id
where d.due_at <= now()
order by d.day, d.half, scholar;
