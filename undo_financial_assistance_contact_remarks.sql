-- undo_financial_assistance_contact_remarks.sql — removes the two columns added for Financial Assistance (contact number, remarks).
-- To protect what staff typed, it STOPS and changes nothing while any applicant has a contact number or remarks saved: export the list first, then clear them on purpose.
begin;
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'financial_assistance_applicants' and column_name = 'contact_number')
     and exists (select 1 from public.financial_assistance_applicants where coalesce(contact_number, '') <> '' or coalesce(remarks, '') <> '') then
    raise exception 'STOPPED, nothing changed: some applicants have a contact number or remarks saved. Export the list first.';
  end if;
end $$;
alter table public.financial_assistance_applicants
  drop column if exists contact_number,
  drop column if exists remarks;
notify pgrst, 'reload schema';
commit;
