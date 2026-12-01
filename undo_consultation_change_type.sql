-- undo_consultation_change_type.sql: removes the "Change type" option. Appointments and referrals keep whatever type they have now.
-- The history lines about changes stay, so the extra allowed word in the booking history is kept too.
begin;
drop function if exists public.consultation_change_type(text, uuid, uuid, boolean);
drop function if exists public.consultation_type_info(uuid, uuid, uuid);
drop function if exists public._consult_can_change_type();
notify pgrst, 'reload schema';
commit;
