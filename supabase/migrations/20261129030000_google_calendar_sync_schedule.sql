-- The bearer credential is provisioned separately in Supabase Vault.
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

CREATE OR REPLACE FUNCTION public.invoke_google_calendar_sync()
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE bearer text;
BEGIN
  SELECT decrypted_secret INTO bearer FROM vault.decrypted_secrets WHERE name='organizap_calendar_cron_secret' LIMIT 1;
  IF bearer IS NULL THEN RETURN NULL; END IF;
  RETURN net.http_get(
    url:='https://organizap.tpxdigital.com/api/google-calendar/cron',
    headers:=jsonb_build_object('Authorization','Bearer '||bearer),
    timeout_milliseconds:=180000
  );
END $$;
REVOKE ALL ON FUNCTION public.invoke_google_calendar_sync() FROM PUBLIC,anon,authenticated;

DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM cron.job WHERE jobname='organizap-google-calendar-sync') THEN
    PERFORM cron.unschedule('organizap-google-calendar-sync');
  END IF;
  PERFORM cron.schedule('organizap-google-calendar-sync','*/2 * * * *','SELECT public.invoke_google_calendar_sync();');
END $$;
