BEGIN;
CREATE TABLE public.ai_pipeline_analysis_controls (
  pipeline_id uuid PRIMARY KEY REFERENCES public.pipelines(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_scan_at timestamptz,
  last_served_at timestamptz
);
CREATE TABLE public.ai_pipeline_analysis_items (
  pipeline_id uuid NOT NULL REFERENCES public.ai_pipeline_analysis_controls(pipeline_id) ON DELETE CASCADE,
  deal_id uuid NOT NULL REFERENCES public.deals(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id uuid REFERENCES public.conversations(id) ON DELETE SET NULL,
  source_message_id uuid REFERENCES public.messages(id) ON DELETE SET NULL,
  status text NOT NULL CHECK(status IN ('pending','processing','done','skipped','failed')),
  reason text,
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  lease_token uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(pipeline_id,deal_id)
);
CREATE INDEX ai_pipeline_analysis_due ON public.ai_pipeline_analysis_items(status,available_at);
CREATE INDEX ai_pipeline_analysis_conversation ON public.ai_pipeline_analysis_items(conversation_id,status,lease_until);
ALTER TABLE public.ai_pipeline_analysis_controls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_pipeline_analysis_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY ai_pipeline_analysis_controls_read ON public.ai_pipeline_analysis_controls FOR SELECT TO authenticated USING(public.is_account_member(account_id,'agent'));
CREATE POLICY ai_pipeline_analysis_items_read ON public.ai_pipeline_analysis_items FOR SELECT TO authenticated USING(public.is_account_member(account_id,'agent'));
REVOKE ALL ON public.ai_pipeline_analysis_controls,public.ai_pipeline_analysis_items FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.ai_pipeline_analysis_controls,public.ai_pipeline_analysis_items TO authenticated;
GRANT ALL ON public.ai_pipeline_analysis_controls,public.ai_pipeline_analysis_items TO service_role;

CREATE FUNCTION public.sync_pipeline_ai_analysis(p_pipeline_id uuid,p_force boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_control public.ai_pipeline_analysis_controls;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('pipeline-ai-analysis-claim'));
  SELECT * INTO v_control FROM ai_pipeline_analysis_controls WHERE pipeline_id=p_pipeline_id FOR UPDATE;
  IF NOT FOUND OR NOT v_control.enabled OR (NOT p_force AND v_control.last_scan_at>now()-interval '40 seconds') THEN RETURN; END IF;
  DELETE FROM ai_pipeline_analysis_items i WHERE i.pipeline_id=p_pipeline_id AND NOT EXISTS(SELECT 1 FROM deals d WHERE d.id=i.deal_id AND d.pipeline_id=p_pipeline_id AND d.account_id=v_control.account_id);
  INSERT INTO ai_pipeline_analysis_items AS old(pipeline_id,deal_id,account_id,conversation_id,source_message_id,status,reason)
  SELECT p_pipeline_id,d.id,d.account_id,c.id,c.source_id,
    CASE WHEN c.source_id IS NULL THEN 'skipped' WHEN a.source_message_id=c.source_id THEN 'done' ELSE 'pending' END,
    CASE WHEN c.source_id IS NULL THEN 'Sem histórico de texto do lead para analisar.' ELSE NULL END
  FROM deals d
  LEFT JOIN LATERAL (
    SELECT conv.id,m.id AS source_id FROM conversations conv
    JOIN LATERAL(SELECT id FROM messages WHERE conversation_id=conv.id AND sender_type='customer' AND content_type='text' AND length(trim(coalesce(content_text,'')))>0 ORDER BY created_at DESC,id DESC LIMIT 1) m ON true
    WHERE conv.contact_id=d.contact_id AND conv.account_id=d.account_id
    ORDER BY conv.last_message_at DESC NULLS LAST,conv.created_at DESC,conv.id LIMIT 1
  ) c ON true
  LEFT JOIN ai_conversation_analyses a ON a.conversation_id=c.id AND a.account_id=d.account_id
  WHERE d.pipeline_id=p_pipeline_id AND d.account_id=v_control.account_id
  ON CONFLICT(pipeline_id,deal_id) DO UPDATE SET
    conversation_id=excluded.conversation_id,source_message_id=excluded.source_message_id,status=excluded.status,reason=excluded.reason,attempts=0,available_at=now(),lease_until=NULL,lease_token=NULL,updated_at=now()
  WHERE (old.status<>'processing' OR old.lease_until<now()) AND
    (old.source_message_id IS DISTINCT FROM excluded.source_message_id OR old.conversation_id IS DISTINCT FROM excluded.conversation_id OR (excluded.status='done' AND old.status<>'done'));
  UPDATE ai_pipeline_analysis_controls SET last_scan_at=now() WHERE pipeline_id=p_pipeline_id;
END $$;

CREATE FUNCTION public.set_pipeline_ai_analysis(p_account_id uuid,p_pipeline_id uuid,p_enabled boolean,p_user_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('pipeline-ai-analysis-claim'));
  IF NOT EXISTS(SELECT 1 FROM pipelines WHERE id=p_pipeline_id AND account_id=p_account_id) THEN RAISE EXCEPTION 'Pipeline not found'; END IF;
  INSERT INTO ai_pipeline_analysis_controls(pipeline_id,account_id,enabled,updated_by) VALUES(p_pipeline_id,p_account_id,p_enabled,p_user_id)
  ON CONFLICT(pipeline_id) DO UPDATE SET enabled=excluded.enabled,updated_by=excluded.updated_by,updated_at=now();
  IF p_enabled THEN
    UPDATE ai_pipeline_analysis_items SET status='pending',attempts=0,reason=NULL,available_at=now(),updated_at=now()
      WHERE pipeline_id=p_pipeline_id AND status IN('failed','skipped') AND source_message_id IS NOT NULL;
    PERFORM sync_pipeline_ai_analysis(p_pipeline_id,true);
  END IF;
END $$;

CREATE FUNCTION public.claim_pipeline_ai_analysis()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_item public.ai_pipeline_analysis_items; v_token uuid:=gen_random_uuid();
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('pipeline-ai-analysis-claim'));
  UPDATE ai_pipeline_analysis_items SET status='pending',lease_until=NULL,lease_token=NULL WHERE status='processing' AND lease_until<now();
  SELECT i.* INTO v_item FROM ai_pipeline_analysis_items i
  JOIN ai_pipeline_analysis_controls c ON c.pipeline_id=i.pipeline_id AND c.account_id=i.account_id AND c.enabled
  JOIN ai_configs cfg ON cfg.account_id=i.account_id AND NOT cfg.automation_paused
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

CREATE FUNCTION public.pipeline_ai_analysis_progress(p_pipeline_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT jsonb_build_object('enabled',coalesce((SELECT enabled FROM ai_pipeline_analysis_controls WHERE pipeline_id=p_pipeline_id),false),
    'total',count(*),'analyzed',count(*) FILTER(WHERE i.status='done'),'skipped',count(*) FILTER(WHERE i.status='skipped'),
    'failed',count(*) FILTER(WHERE i.status='failed'),'pending',count(*) FILTER(WHERE i.status='pending'),'processing',count(*) FILTER(WHERE i.status='processing'))
  FROM ai_pipeline_analysis_items i JOIN deals d ON d.id=i.deal_id AND d.pipeline_id=i.pipeline_id AND d.account_id=i.account_id WHERE i.pipeline_id=p_pipeline_id;
$$;
REVOKE ALL ON FUNCTION public.sync_pipeline_ai_analysis(uuid,boolean),public.set_pipeline_ai_analysis(uuid,uuid,boolean,uuid),public.claim_pipeline_ai_analysis() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sync_pipeline_ai_analysis(uuid,boolean),public.set_pipeline_ai_analysis(uuid,uuid,boolean,uuid),public.claim_pipeline_ai_analysis() TO service_role;
REVOKE ALL ON FUNCTION public.pipeline_ai_analysis_progress(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.pipeline_ai_analysis_progress(uuid) TO authenticated,service_role;
COMMIT;
