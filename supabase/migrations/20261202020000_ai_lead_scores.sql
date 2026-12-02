BEGIN;
ALTER TABLE public.ai_conversation_analyses
 ADD COLUMN score integer CHECK(score BETWEEN 0 AND 100),
 ADD COLUMN signals jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(signals)='array'),
 ADD COLUMN corrected_temperature text CHECK(corrected_temperature IN ('cold','warm','hot')),
 ADD COLUMN corrected_score integer CHECK(corrected_score BETWEEN 0 AND 100),
 ADD COLUMN correction_reason text,
 ADD COLUMN corrected_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
 ADD COLUMN corrected_at timestamptz;
CREATE TABLE public.ai_lead_score_corrections(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
 conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
 user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
 temperature text CHECK(temperature IN ('cold','warm','hot')),
 score integer CHECK(score BETWEEN 0 AND 100),
 reason text NOT NULL CHECK(length(reason) BETWEEN 1 AND 2000),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.ai_lead_score_corrections ENABLE ROW LEVEL SECURITY;
CREATE POLICY score_corrections_read ON public.ai_lead_score_corrections FOR SELECT TO authenticated
 USING(public.is_account_member(account_id,'viewer'));
REVOKE ALL ON public.ai_lead_score_corrections FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.ai_lead_score_corrections TO authenticated;
GRANT ALL ON public.ai_lead_score_corrections TO service_role;

CREATE FUNCTION public.save_ai_lead_score(
 p_account_id uuid,p_conversation_id uuid,p_source_message_id uuid,p_agent_id uuid,
 p_temperature text,p_quality text,p_summary text,p_reasoning text,p_next_step text,
 p_expected_contact_temperature text,p_expected_deals jsonb,p_score integer,p_signals jsonb
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE saved boolean; override_temperature text;
BEGIN
 IF p_score IS NOT NULL AND (p_score<0 OR p_score>100 OR p_temperature IS DISTINCT FROM (CASE WHEN p_score>=70 THEN 'hot' WHEN p_score>=35 THEN 'warm' ELSE 'cold' END)) THEN RAISE EXCEPTION 'Invalid lead score'; END IF;
 IF p_quality='insufficient' AND (p_score IS NOT NULL OR p_temperature IS NOT NULL) THEN RAISE EXCEPTION 'Insufficient evidence cannot set a score'; END IF;
 PERFORM 1 FROM public.conversations WHERE id=p_conversation_id AND account_id=p_account_id FOR UPDATE;
 SELECT corrected_temperature INTO override_temperature FROM public.ai_conversation_analyses
  WHERE conversation_id=p_conversation_id AND account_id=p_account_id FOR UPDATE;
 saved:=public.save_ai_conversation_analysis(p_account_id,p_conversation_id,p_source_message_id,p_agent_id,
  CASE WHEN override_temperature IS NULL THEN p_temperature ELSE NULL END,
  p_quality,p_summary,p_reasoning,p_next_step,p_expected_contact_temperature,p_expected_deals);
 IF NOT saved THEN RETURN false; END IF;
 UPDATE public.ai_conversation_analyses SET temperature=p_temperature,score=p_score,signals=coalesce(p_signals,'[]'::jsonb)
 WHERE conversation_id=p_conversation_id AND account_id=p_account_id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.save_ai_lead_score(uuid,uuid,uuid,uuid,text,text,text,text,text,text,jsonb,integer,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.save_ai_lead_score(uuid,uuid,uuid,uuid,text,text,text,text,text,text,jsonb,integer,jsonb) TO service_role;

CREATE FUNCTION public.correct_ai_lead_score(p_account_id uuid,p_conversation_id uuid,p_user_id uuid,
 p_temperature text,p_score integer,p_reason text,p_expected_at timestamptz,p_reset boolean DEFAULT false
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE analysis public.ai_conversation_analyses; contact uuid;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.account_memberships WHERE account_id=p_account_id AND user_id=p_user_id AND role IN ('agent','admin','owner'))
 AND NOT EXISTS(SELECT 1 FROM public.profiles WHERE account_id=p_account_id AND user_id=p_user_id AND account_role IN ('agent','admin','owner')) THEN RAISE EXCEPTION 'Not permitted'; END IF;
 SELECT contact_id INTO contact FROM public.conversations WHERE id=p_conversation_id AND account_id=p_account_id FOR UPDATE;
 IF contact IS NULL THEN RETURN false; END IF;
 SELECT * INTO analysis FROM public.ai_conversation_analyses WHERE conversation_id=p_conversation_id AND account_id=p_account_id FOR UPDATE;
 IF NOT FOUND OR analysis.analyzed_at IS DISTINCT FROM p_expected_at THEN RETURN false; END IF;
 IF p_reset THEN
  p_temperature:=analysis.temperature; p_score:=analysis.score; p_reason:='Restaurada a avaliação da IA';
 ELSE
  IF p_temperature NOT IN ('cold','warm','hot') OR p_temperature IS NULL OR p_score IS NULL OR p_score<0 OR p_score>100
   OR p_temperature IS DISTINCT FROM (CASE WHEN p_score>=70 THEN 'hot' WHEN p_score>=35 THEN 'warm' ELSE 'cold' END)
   OR length(trim(coalesce(p_reason,''))) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Invalid correction'; END IF;
 END IF;
 INSERT INTO public.ai_lead_score_corrections(account_id,conversation_id,user_id,temperature,score,reason)
 VALUES(p_account_id,p_conversation_id,p_user_id,p_temperature,p_score,p_reason);
 UPDATE public.ai_conversation_analyses SET corrected_temperature=CASE WHEN p_reset THEN NULL ELSE p_temperature END,
  corrected_score=CASE WHEN p_reset THEN NULL ELSE p_score END,correction_reason=CASE WHEN p_reset THEN NULL ELSE p_reason END,
  corrected_by=CASE WHEN p_reset THEN NULL ELSE p_user_id END,corrected_at=CASE WHEN p_reset THEN NULL ELSE now() END
 WHERE conversation_id=p_conversation_id AND account_id=p_account_id;
 IF p_temperature IS NOT NULL THEN
  UPDATE public.contacts SET temperature=p_temperature WHERE id=contact AND account_id=p_account_id;
  UPDATE public.deals SET temperature=p_temperature WHERE contact_id=contact AND account_id=p_account_id AND status='open';
 END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.correct_ai_lead_score(uuid,uuid,uuid,text,integer,text,timestamptz,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.correct_ai_lead_score(uuid,uuid,uuid,text,integer,text,timestamptz,boolean) TO service_role;
COMMIT;
