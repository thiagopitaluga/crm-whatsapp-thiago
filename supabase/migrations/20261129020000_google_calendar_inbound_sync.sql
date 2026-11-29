BEGIN;
ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS google_calendar_id text,
  ADD COLUMN IF NOT EXISTS google_calendar_etag text,
  ADD COLUMN IF NOT EXISTS google_calendar_start jsonb,
  ADD COLUMN IF NOT EXISTS google_calendar_end jsonb;

UPDATE public.tasks t SET google_calendar_id = coalesce(c.calendar_id, 'primary')
FROM public.google_calendar_connections c
WHERE c.account_id=t.account_id AND t.google_calendar_event_id IS NOT NULL AND t.google_calendar_id IS NULL;

CREATE TABLE IF NOT EXISTS public.google_calendar_sync_states (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  calendar_id text NOT NULL,
  sync_token text,
  page_token text,
  channel_id uuid UNIQUE,
  channel_token_hash text,
  resource_id text,
  channel_expires_at timestamptz,
  last_synced_at timestamptz,
  last_error text,
  watch_error text,
  lease_id uuid,
  lease_until timestamptz,
  PRIMARY KEY (account_id, calendar_id)
);
ALTER TABLE public.google_calendar_sync_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.google_calendar_sync_states FROM anon, authenticated;
GRANT ALL ON public.google_calendar_sync_states TO service_role;
INSERT INTO public.google_calendar_sync_states(account_id,calendar_id)
SELECT account_id, coalesce(calendar_id,'primary') FROM public.google_calendar_connections WHERE status='connected'
ON CONFLICT DO NOTHING;
INSERT INTO public.google_calendar_sync_states(account_id,calendar_id)
SELECT DISTINCT account_id,google_calendar_id FROM public.tasks WHERE google_calendar_event_id IS NOT NULL AND google_calendar_id IS NOT NULL
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.claim_google_calendar_sync(p_account_id uuid, p_calendar_id text, p_lease_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  UPDATE public.google_calendar_sync_states SET lease_id=p_lease_id,lease_until=now()+interval '3 minutes'
  WHERE account_id=p_account_id AND calendar_id=p_calendar_id AND (lease_until IS NULL OR lease_until<now());
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.claim_google_calendar_sync(uuid,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_google_calendar_sync(uuid,text,uuid) TO service_role;
COMMIT;
