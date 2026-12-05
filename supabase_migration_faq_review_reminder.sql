-- ─────────────────────────────────────────────────────────────
-- supabase_migration_faq_review_reminder.sql
-- Scholar chat, Phase 4 follow-up: a bell reminder for FAQs that need a review.
--
-- WHAT THIS DOES
--   * Adds ONE function, faq_review_remind(). When a staff member with the FAQ Manager tag signs in, the portal calls it. If some FAQs
--     have not been reviewed for the number of months in the FAQ Manager's Settings, the staff member gets ONE bell notification
--     ("N FAQs need a review"), with a button that opens the FAQ Manager.
--   * It never sends more than one reminder a week to the same person, and never while an earlier reminder is still unread,
--     so the bell does not fill up. Nobody else is notified, and the text names no scholar.
--   * It needs no scheduled job (no pg_cron): it runs when an FAQ editor opens the portal.
--   * Nothing existing is changed, deleted or overwritten. New: one function.
--
-- NEEDS (run first): supabase_migration_faq_manager.sql   (the Phase 4 file is not required)
-- Safe to run twice. To go back: undo_faq_review_reminder.sql (it also clears the reminder notices from the bell).
-- ─────────────────────────────────────────────────────────────
begin;

do $$
begin
  if to_regclass('public.faq_items') is null or to_regclass('public.faq_settings') is null or to_regprocedure('public.is_faq_admin()') is null then
    raise exception 'STOPPED: run supabase_migration_faq_manager.sql first. Nothing was changed.';
  end if;
  if to_regclass('public.notifications') is null then
    raise exception 'STOPPED: the notifications table was not found. Nothing was changed. Please tell the developer.';
  end if;
end $$;

-- Returns 1 when a reminder was added to the caller's bell, otherwise 0 (not an FAQ editor, nothing to review, or reminded recently).
create or replace function public.faq_review_remind()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_months integer;
  v_n integer;
begin
  if v_me is null or not public.is_faq_admin() then return 0; end if;
  if not exists (select 1 from public.users u where u.id = v_me) then return 0; end if;

  select review_months into v_months from public.faq_settings limit 1;
  if v_months is null then return 0; end if;

  -- The same rule as the FAQ Manager's "Not reviewed for N months": a FAQ that is not archived and was never reviewed, or not for N months.
  select count(*) into v_n from public.faq_items
   where status <> 'archived' and (last_reviewed_at is null or last_reviewed_at < now() - make_interval(months => v_months));
  if v_n = 0 then return 0; end if;

  -- At most one reminder a week, and none while the last one is still unread.
  if exists (select 1 from public.notifications n
              where n.type = 'faq_review' and n.user_id = v_me and (n.read = false or n."timestamp" > now() - interval '7 days')) then
    return 0;
  end if;

  insert into public.notifications (id, type, user_id, user_name, title, message, "timestamp", read, reference_id)
  values (gen_random_uuid(), 'faq_review', v_me, '', 'FAQs need a review',
          case when v_n = 1 then '1 FAQ has not been reviewed for ' else v_n::text || ' FAQs have not been reviewed for ' end
            || v_months::text || case when v_months = 1 then ' month' else ' months' end
            || '. Old answers can mislead scholars. Open the FAQ Manager to check them.',
          now(), false, '');
  return 1;
end;
$$;
revoke all on function public.faq_review_remind() from public, anon;
grant execute on function public.faq_review_remind() to authenticated;

notify pgrst, 'reload schema';
commit;
