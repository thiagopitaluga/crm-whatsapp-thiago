BEGIN;
CREATE TABLE public.ai_autotraining_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  agent_id uuid NOT NULL REFERENCES public.ai_agents(id) ON DELETE CASCADE,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  channel_key text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','ready','applied','cancelled','failed')),
  conversation_ids uuid[] NOT NULL,
  total integer NOT NULL CHECK(total BETWEEN 1 AND 1000),
  processed integer NOT NULL DEFAULT 0,
  skipped integer NOT NULL DEFAULT 0,
  summaries jsonb NOT NULL DEFAULT '[]',
  draft jsonb,
  source_settings jsonb NOT NULL,
  source_updated_at timestamptz NOT NULL,
  applied_settings jsonb,
  error text,
  attempts integer NOT NULL DEFAULT 0,
  lease_token uuid,
  lease_until timestamptz,
  available_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ai_autotraining_active_agent ON public.ai_autotraining_jobs(agent_id) WHERE status IN ('queued','running');
CREATE INDEX ai_autotraining_due ON public.ai_autotraining_jobs(status,available_at);
ALTER TABLE public.ai_autotraining_jobs ENABLE ROW LEVEL SECURITY;
CREATE POLICY ai_autotraining_read ON public.ai_autotraining_jobs FOR SELECT TO authenticated USING(public.is_account_member(account_id,'admin'));
REVOKE ALL ON public.ai_autotraining_jobs FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.ai_autotraining_jobs TO authenticated;
GRANT ALL ON public.ai_autotraining_jobs TO service_role;

CREATE FUNCTION public.start_ai_autotraining(p_account uuid,p_agent uuid,p_user uuid,p_channel text,p_limit integer)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE a public.ai_agents; ids uuid[]; job_id uuid;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 OR p_channel !~ '^whatsapp_(cloud|evolution)(:[a-zA-Z0-9-]{1,80})?$' THEN RAISE EXCEPTION 'invalid_training_input'; END IF;
  SELECT * INTO a FROM ai_agents WHERE id=p_agent AND account_id=p_account FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'agent_not_found'; END IF;
  SELECT array_agg(c.id ORDER BY c.last_message_at DESC NULLS LAST,c.id) INTO ids FROM (
    SELECT conv.id,conv.last_message_at FROM conversations conv
    WHERE conv.account_id=p_account
      AND coalesce(conv.whatsapp_channel_key,conv.channel,'whatsapp_cloud')=p_channel
      AND EXISTS(SELECT 1 FROM messages m WHERE m.conversation_id=conv.id AND m.content_type='text' AND m.sender_type='agent' AND nullif(btrim(m.content_text),'') IS NOT NULL)
      AND EXISTS(SELECT 1 FROM messages m WHERE m.conversation_id=conv.id AND m.content_type='text' AND m.sender_type='customer' AND nullif(btrim(m.content_text),'') IS NOT NULL)
    ORDER BY conv.last_message_at DESC NULLS LAST,conv.id LIMIT p_limit
  ) c;
  IF coalesce(cardinality(ids),0)=0 THEN RAISE EXCEPTION 'no_training_history'; END IF;
  INSERT INTO ai_autotraining_jobs(account_id,agent_id,created_by,channel_key,conversation_ids,total,source_settings,source_updated_at)
    VALUES(p_account,p_agent,p_user,p_channel,ids,cardinality(ids),coalesce(a.settings,'{}'),a.updated_at) RETURNING id INTO job_id;
  RETURN job_id;
END $$;

CREATE FUNCTION public.claim_ai_autotraining() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE j public.ai_autotraining_jobs;
BEGIN
  SELECT * INTO j FROM ai_autotraining_jobs WHERE status IN ('queued','running') AND available_at<=now() AND (lease_until IS NULL OR lease_until<now()) ORDER BY available_at,created_at FOR UPDATE SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE ai_autotraining_jobs SET status='running',lease_token=gen_random_uuid(),lease_until=now()+interval '5 minutes',attempts=attempts+1,updated_at=now() WHERE id=j.id RETURNING * INTO j;
  RETURN to_jsonb(j);
END $$;

CREATE FUNCTION public.ai_autotraining_messages(p_job uuid,p_lease uuid) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('messages',m.turns) ORDER BY x.position),'[]')
  FROM ai_autotraining_jobs j CROSS JOIN LATERAL unnest(j.conversation_ids) WITH ORDINALITY AS x(id,position)
  JOIN conversations c ON c.id=x.id AND c.account_id=j.account_id AND coalesce(c.whatsapp_channel_key,c.channel,'whatsapp_cloud')=j.channel_key
  CROSS JOIN LATERAL(SELECT jsonb_agg(jsonb_build_object('sender_type',t.sender_type,'text',left(t.content_text,600)) ORDER BY t.created_at DESC,t.id DESC) AS turns FROM (
    SELECT id,sender_type,content_text,created_at FROM messages WHERE conversation_id=c.id AND content_type='text' AND sender_type IN ('agent','customer') AND created_at<=j.created_at AND nullif(btrim(content_text),'') IS NOT NULL ORDER BY created_at DESC,id DESC LIMIT 24
  ) t) m
  WHERE j.id=p_job AND j.lease_token=p_lease AND j.status='running' AND x.position>j.processed AND x.position<=j.processed+20;
$$;

CREATE FUNCTION public.apply_ai_autotraining(p_account uuid,p_job uuid,p_settings jsonb) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE j public.ai_autotraining_jobs; a public.ai_agents;
BEGIN
  SELECT * INTO j FROM ai_autotraining_jobs WHERE id=p_job AND account_id=p_account FOR UPDATE;
  IF NOT FOUND OR j.status<>'ready' THEN RAISE EXCEPTION 'training_not_ready'; END IF;
  IF jsonb_typeof(p_settings)<>'object' OR p_settings='{}'::jsonb OR EXISTS(SELECT 1 FROM jsonb_each(p_settings) f WHERE f.key NOT IN ('persona','objective','tone','vocabulary','houseStyle','permittedTopics','initialGreeting','objectionResponses','qualificationQuestions','behaviorInstructions','prohibitedTopics','handoffRules') OR jsonb_typeof(f.value)<>'string' OR length(f.value#>>'{}')>8000) THEN RAISE EXCEPTION 'invalid_training_settings'; END IF;
  SELECT * INTO a FROM ai_agents WHERE id=j.agent_id AND account_id=p_account FOR UPDATE;
  IF NOT FOUND OR a.updated_at IS DISTINCT FROM j.source_updated_at THEN RAISE EXCEPTION 'agent_changed'; END IF;
  UPDATE ai_agents SET settings=coalesce(settings,'{}')||p_settings,updated_at=now() WHERE id=a.id;
  UPDATE ai_autotraining_jobs SET status='applied',applied_settings=p_settings,updated_at=now() WHERE id=j.id;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.start_ai_autotraining(uuid,uuid,uuid,text,integer),public.claim_ai_autotraining(),public.ai_autotraining_messages(uuid,uuid),public.apply_ai_autotraining(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.start_ai_autotraining(uuid,uuid,uuid,text,integer),public.claim_ai_autotraining(),public.ai_autotraining_messages(uuid,uuid),public.apply_ai_autotraining(uuid,uuid,jsonb) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
