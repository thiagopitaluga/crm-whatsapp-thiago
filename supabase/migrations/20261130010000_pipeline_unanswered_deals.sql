-- Account-scoped lead IDs with an inbound message after the last successful
-- reply. Mirrors inbox_unanswered_counts while returning IDs for Kanban cards.
CREATE OR REPLACE FUNCTION public.pipeline_unanswered_deals(
  p_account uuid,
  p_pipeline uuid
)
RETURNS TABLE (deal_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT d.id
  FROM public.deals d
  WHERE d.account_id = p_account
    AND d.pipeline_id = p_pipeline
    AND d.contact_id IS NOT NULL
    AND (
      EXISTS (
        SELECT 1
        FROM public.conversations c
        WHERE c.account_id = p_account
          AND c.contact_id = d.contact_id
          AND c.status <> 'closed'
          AND EXISTS (
            SELECT 1
            FROM public.messages m
            WHERE m.conversation_id = c.id
              AND m.sender_type = 'customer'
              AND m.created_at > COALESCE((
                SELECT max(o.created_at)
                FROM public.messages o
                WHERE o.conversation_id = c.id
                  AND o.sender_type IN ('agent', 'bot')
                  AND o.status IN ('sent', 'delivered', 'read')
              ), '-infinity'::timestamptz)
          )
      )
      OR EXISTS (
        SELECT 1
        FROM public.instagram_conversations c
        WHERE c.account_id = p_account
          AND (c.deal_id = d.id OR c.contact_id = d.contact_id)
          AND c.status <> 'closed'
          AND EXISTS (
            SELECT 1
            FROM public.instagram_messages m
            WHERE m.account_id = p_account
              AND m.conversation_id = c.id
              AND m.direction = 'inbound'
              AND m.created_at > COALESCE((
                SELECT max(o.created_at)
                FROM public.instagram_messages o
                WHERE o.account_id = p_account
                  AND o.conversation_id = c.id
                  AND o.direction = 'outbound'
              ), '-infinity'::timestamptz)
          )
      )
    );
$$;

REVOKE ALL ON FUNCTION public.pipeline_unanswered_deals(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pipeline_unanswered_deals(uuid, uuid)
  TO service_role;

NOTIFY pgrst, 'reload schema';
