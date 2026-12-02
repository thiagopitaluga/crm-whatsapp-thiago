BEGIN;
CREATE TABLE public.ai_local_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  label text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  models jsonb NOT NULL DEFAULT '[]',
  last_seen_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.ai_local_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  connection_id uuid NOT NULL REFERENCES public.ai_local_connections(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','done','failed')),
  payload jsonb,
  result jsonb,
  error text,
  lease_token uuid,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_local_jobs_pending ON public.ai_local_jobs(connection_id,status,created_at);
ALTER TABLE public.ai_local_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_local_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_local_connections,public.ai_local_jobs FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.ai_local_connections,public.ai_local_jobs TO service_role;
CREATE POLICY ai_local_connections_read ON public.ai_local_connections FOR SELECT TO authenticated USING(public.is_account_member(account_id,'admin'));
GRANT SELECT(id,account_id,label,models,last_seen_at,revoked_at,created_at) ON public.ai_local_connections TO authenticated;

ALTER TABLE public.ai_configs ALTER COLUMN api_key DROP NOT NULL;
ALTER TABLE public.ai_configs ADD COLUMN local_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN local_connection_id uuid REFERENCES public.ai_local_connections(id) ON DELETE SET NULL,
  ADD COLUMN local_model text,
  ADD COLUMN local_fallback_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN local_crm_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.ai_usage_log DROP CONSTRAINT IF EXISTS ai_usage_log_provider_check;
ALTER TABLE public.ai_usage_log ADD CONSTRAINT ai_usage_log_provider_check CHECK(provider IN ('openai','anthropic','ollama'));

CREATE FUNCTION public.enqueue_local_ai(p_account uuid,p_connection uuid,p_payload jsonb,p_timeout integer DEFAULT 90) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE c public.ai_local_connections; j uuid;
BEGIN
  SELECT * INTO c FROM ai_local_connections WHERE id=p_connection AND account_id=p_account FOR UPDATE;
  IF NOT FOUND OR c.revoked_at IS NOT NULL OR c.last_seen_at IS NULL OR c.last_seen_at<now()-interval '75 seconds' THEN RAISE EXCEPTION 'local_offline'; END IF;
  IF jsonb_typeof(p_payload)<>'object' OR length(p_payload::text)>180000 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(c.models) m WHERE m->>'name'=p_payload->>'model') THEN RAISE EXCEPTION 'local_model_invalid'; END IF;
  DELETE FROM ai_local_jobs WHERE connection_id=c.id AND expires_at<now();
  IF (SELECT count(*) FROM ai_local_jobs WHERE connection_id=c.id AND status IN ('pending','processing'))>=3 THEN RAISE EXCEPTION 'local_busy'; END IF;
  INSERT INTO ai_local_jobs(account_id,connection_id,payload,expires_at) VALUES(p_account,c.id,p_payload,now()+make_interval(secs=>greatest(5,least(coalesce(p_timeout,90),120)))) RETURNING id INTO j;
  RETURN j;
END $$;

CREATE FUNCTION public.claim_local_ai(p_connection uuid,p_models jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE c public.ai_local_connections; j public.ai_local_jobs;
BEGIN
  SELECT * INTO c FROM ai_local_connections WHERE id=p_connection AND revoked_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF jsonb_typeof(p_models)<>'array' OR jsonb_array_length(p_models)>30 OR length(p_models::text)>12000 THEN RAISE EXCEPTION 'invalid_models'; END IF;
  UPDATE ai_local_connections SET last_seen_at=now(),models=p_models WHERE id=c.id;
  DELETE FROM ai_local_jobs WHERE connection_id=c.id AND expires_at<now();
  IF EXISTS(SELECT 1 FROM ai_local_jobs WHERE connection_id=c.id AND status='processing') THEN RETURN NULL; END IF;
  SELECT * INTO j FROM ai_local_jobs WHERE connection_id=c.id AND status='pending' AND expires_at>now() ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE ai_local_jobs SET status='processing',lease_token=gen_random_uuid() WHERE id=j.id RETURNING * INTO j;
  RETURN jsonb_build_object('id',j.id,'lease_token',j.lease_token,'payload',j.payload,'expires_at',j.expires_at);
END $$;

CREATE FUNCTION public.finish_local_ai(p_connection uuid,p_job uuid,p_lease uuid,p_result jsonb,p_error text DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF p_result IS NOT NULL AND length(p_result::text)>100000 THEN RAISE EXCEPTION 'result_too_large'; END IF;
  UPDATE ai_local_jobs j SET status=CASE WHEN p_error IS NULL THEN 'done' ELSE 'failed' END,payload=NULL,result=p_result,error=left(p_error,120)
    WHERE j.id=p_job AND j.connection_id=p_connection AND j.lease_token=p_lease AND j.status='processing' AND j.expires_at>now()
      AND EXISTS(SELECT 1 FROM ai_local_connections c WHERE c.id=p_connection AND c.revoked_at IS NULL AND c.account_id=j.account_id);
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.enqueue_local_ai(uuid,uuid,jsonb,integer),public.claim_local_ai(uuid,jsonb),public.finish_local_ai(uuid,uuid,uuid,jsonb,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_local_ai(uuid,uuid,jsonb,integer),public.claim_local_ai(uuid,jsonb),public.finish_local_ai(uuid,uuid,uuid,jsonb,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
