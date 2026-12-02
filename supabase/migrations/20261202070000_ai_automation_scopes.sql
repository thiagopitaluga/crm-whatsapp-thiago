BEGIN;
ALTER TABLE public.ai_configs ADD COLUMN chat_paused boolean NOT NULL DEFAULT false,ADD COLUMN crm_paused boolean NOT NULL DEFAULT false;
UPDATE public.ai_configs SET chat_paused=automation_paused,crm_paused=automation_paused;
CREATE FUNCTION public.set_account_ai_scope(p_account_id uuid,p_scope text,p_enabled boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE result jsonb;
BEGIN
  IF p_scope NOT IN ('chat','crm','both') OR p_scope IS NULL OR p_enabled IS NULL THEN RAISE EXCEPTION 'Invalid AI scope'; END IF;
  UPDATE ai_configs SET
    chat_paused=CASE WHEN p_scope IN('chat','both') THEN NOT p_enabled ELSE chat_paused END,
    crm_paused=CASE WHEN p_scope IN('crm','both') THEN NOT p_enabled ELSE crm_paused END,
    automation_paused=(CASE WHEN p_scope IN('chat','both') THEN NOT p_enabled ELSE chat_paused END) AND (CASE WHEN p_scope IN('crm','both') THEN NOT p_enabled ELSE crm_paused END)
  WHERE account_id=p_account_id
  RETURNING jsonb_build_object('chat_enabled',NOT chat_paused,'crm_enabled',NOT crm_paused,'enabled',NOT automation_paused) INTO result;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.set_account_ai_scope(uuid,text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.set_account_ai_scope(uuid,text,boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_pipeline_ai_analysis()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_item public.ai_pipeline_analysis_items; v_token uuid:=gen_random_uuid();
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('pipeline-ai-analysis-claim'));
  UPDATE ai_pipeline_analysis_items SET status='pending',lease_until=NULL,lease_token=NULL WHERE status='processing' AND lease_until<now();
  SELECT i.* INTO v_item FROM ai_pipeline_analysis_items i
  JOIN ai_pipeline_analysis_controls c ON c.pipeline_id=i.pipeline_id AND c.account_id=i.account_id AND c.enabled
  JOIN ai_configs cfg ON cfg.account_id=i.account_id AND NOT cfg.crm_paused
  JOIN deals d ON d.id=i.deal_id AND d.pipeline_id=i.pipeline_id AND d.account_id=i.account_id
  WHERE i.status='pending' AND i.available_at<=now() AND i.conversation_id IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM ai_pipeline_analysis_items running WHERE running.conversation_id=i.conversation_id AND running.status='processing' AND running.lease_until>=now())
    AND NOT EXISTS(SELECT 1 FROM ai_conversation_analysis_jobs live WHERE live.conversation_id=i.conversation_id AND live.status='running' AND live.updated_at>now()-interval '5 minutes')
  ORDER BY c.last_served_at ASC NULLS FIRST,i.updated_at,i.deal_id
  FOR UPDATE OF i SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE ai_pipeline_analysis_items SET status='processing',lease_until=now()+interval '5 minutes',lease_token=v_token,attempts=attempts+1,updated_at=now()
    WHERE pipeline_id=v_item.pipeline_id AND deal_id=v_item.deal_id RETURNING * INTO v_item;
  UPDATE ai_pipeline_analysis_controls SET last_served_at=now() WHERE pipeline_id=v_item.pipeline_id;
  RETURN to_jsonb(v_item);
END $$;
COMMIT;
