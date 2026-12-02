BEGIN;
CREATE TABLE public.ai_conversation_analyses (
  conversation_id uuid PRIMARY KEY REFERENCES public.conversations(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  source_message_id uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  agent_id uuid REFERENCES public.ai_agents(id) ON DELETE SET NULL,
  temperature text CHECK (temperature IN ('cold','warm','hot')),
  quality text NOT NULL CHECK (quality IN ('low','medium','high','insufficient')),
  summary text NOT NULL CHECK (length(summary) BETWEEN 1 AND 1800),
  reasoning text NOT NULL CHECK (length(reasoning) BETWEEN 1 AND 700),
  next_step text NOT NULL CHECK (length(next_step) <= 700),
  analyzed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_conversation_analyses_contact ON public.ai_conversation_analyses(account_id,contact_id);
ALTER TABLE public.ai_conversation_analyses ENABLE ROW LEVEL SECURITY;
CREATE POLICY analysis_read ON public.ai_conversation_analyses FOR SELECT TO authenticated
  USING (public.is_account_member(account_id,'viewer'));
REVOKE ALL ON public.ai_conversation_analyses FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.ai_conversation_analyses TO authenticated;
GRANT ALL ON public.ai_conversation_analyses TO service_role;

CREATE TABLE public.ai_conversation_analysis_jobs (
  conversation_id uuid PRIMARY KEY REFERENCES public.conversations(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  source_message_id uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','done','failed','skipped')),
  run_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  error text
);
CREATE INDEX ai_analysis_jobs_due ON public.ai_conversation_analysis_jobs(run_at) WHERE status='pending';
ALTER TABLE public.ai_conversation_analysis_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_conversation_analysis_jobs FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.ai_conversation_analysis_jobs TO service_role;

CREATE FUNCTION public.queue_ai_conversation_analysis() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE tenant uuid; latest uuid;
BEGIN
  IF NEW.sender_type <> 'customer' THEN RETURN NEW; END IF;
  SELECT account_id INTO tenant FROM public.conversations WHERE id=NEW.conversation_id AND contact_id IS NOT NULL;
  IF tenant IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.ai_configs c WHERE c.account_id=tenant AND c.api_key<>'' AND (
      c.agent_settings->>'conversationAnalysisEnabled'='true' OR
      c.agent_settings->>'crmActionsEnabled'='true' OR
      (NOT (c.agent_settings ? 'crmActionsEnabled') AND c.is_active) OR
      EXISTS(SELECT 1 FROM public.ai_agents a WHERE a.account_id=tenant AND (
        a.settings->>'conversationAnalysisEnabled'='true' OR a.settings->>'crmActionsEnabled'='true' OR
        (NOT (a.settings ? 'crmActionsEnabled') AND a.is_active)))
    )
  ) THEN RETURN NEW; END IF;
  SELECT id INTO latest FROM public.messages WHERE conversation_id=NEW.conversation_id AND sender_type='customer'
    ORDER BY created_at DESC,id DESC LIMIT 1;
  INSERT INTO public.ai_conversation_analysis_jobs(conversation_id,account_id,source_message_id,run_at)
  VALUES(NEW.conversation_id,tenant,latest,now()+interval '15 seconds')
  ON CONFLICT(conversation_id) DO UPDATE SET source_message_id=EXCLUDED.source_message_id,
    status='pending',run_at=EXCLUDED.run_at,updated_at=now(),error=NULL;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.queue_ai_conversation_analysis() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER queue_ai_conversation_analysis AFTER INSERT ON public.messages FOR EACH ROW
  EXECUTE FUNCTION public.queue_ai_conversation_analysis();

-- Save summary and temperature atomically, rejecting responses to stale messages.
-- Expected temperatures preserve edits a person makes while the model is running.
CREATE FUNCTION public.save_ai_conversation_analysis(
  p_account_id uuid,p_conversation_id uuid,p_source_message_id uuid,p_agent_id uuid,
  p_temperature text,p_quality text,p_summary text,p_reasoning text,p_next_step text,
  p_expected_contact_temperature text,p_expected_deals jsonb
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE contact uuid; latest uuid;
BEGIN
  SELECT contact_id INTO contact FROM public.conversations
    WHERE id=p_conversation_id AND account_id=p_account_id FOR UPDATE;
  IF contact IS NULL THEN RETURN false; END IF;
  IF p_agent_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.ai_agents WHERE id=p_agent_id AND account_id=p_account_id) THEN RETURN false; END IF;
  SELECT id INTO latest FROM public.messages WHERE conversation_id=p_conversation_id AND sender_type='customer'
    ORDER BY created_at DESC,id DESC LIMIT 1;
  IF latest IS DISTINCT FROM p_source_message_id THEN RETURN false; END IF;
  INSERT INTO public.ai_conversation_analyses(conversation_id,account_id,contact_id,source_message_id,agent_id,temperature,quality,summary,reasoning,next_step)
  VALUES(p_conversation_id,p_account_id,contact,p_source_message_id,p_agent_id,p_temperature,p_quality,p_summary,p_reasoning,p_next_step)
  ON CONFLICT(conversation_id) DO UPDATE SET source_message_id=EXCLUDED.source_message_id,agent_id=EXCLUDED.agent_id,
    temperature=EXCLUDED.temperature,quality=EXCLUDED.quality,summary=EXCLUDED.summary,
    reasoning=EXCLUDED.reasoning,next_step=EXCLUDED.next_step,analyzed_at=now();
  IF p_temperature IS NOT NULL THEN
    UPDATE public.contacts SET temperature=p_temperature WHERE id=contact AND account_id=p_account_id
      AND temperature IS NOT DISTINCT FROM p_expected_contact_temperature;
    UPDATE public.deals d SET temperature=p_temperature FROM jsonb_array_elements(p_expected_deals) e
      WHERE d.id=(e->>'id')::uuid AND d.contact_id=contact AND d.account_id=p_account_id AND d.status='open'
      AND d.temperature IS NOT DISTINCT FROM (e->>'temperature');
  END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.save_ai_conversation_analysis(uuid,uuid,uuid,uuid,text,text,text,text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.save_ai_conversation_analysis(uuid,uuid,uuid,uuid,text,text,text,text,text,text,jsonb) TO service_role;
COMMIT;
