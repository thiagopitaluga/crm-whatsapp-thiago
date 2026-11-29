-- General tasks may exist without a lead. Linked tasks keep lead visibility rules.
BEGIN;
ALTER TABLE public.tasks ALTER COLUMN contact_id DROP NOT NULL;

DROP POLICY IF EXISTS tasks_select ON public.tasks;
CREATE POLICY tasks_select ON public.tasks FOR SELECT
  USING (
    public.is_account_member(account_id, 'admin')
    OR (contact_id IS NULL AND public.is_account_member(account_id))
    OR EXISTS (
      SELECT 1 FROM public.contacts contact
      WHERE contact.id = tasks.contact_id
        AND contact.account_id = tasks.account_id
        AND public.can_view_lead(contact.account_id, contact.assigned_to)
    )
  );
COMMIT;
