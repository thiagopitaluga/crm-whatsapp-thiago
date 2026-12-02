-- Transactional integration checks: every change is rolled back.
BEGIN;
DO $$
DECLARE
  convo record; anchor uuid; result boolean; snapshot jsonb; before_stages text; after_stages text;
BEGIN
  SELECT c.id,c.account_id,c.contact_id INTO convo FROM public.conversations c
    WHERE c.contact_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.messages m WHERE m.conversation_id=c.id AND m.sender_type='customer') LIMIT 1;
  IF convo.id IS NULL THEN RAISE EXCEPTION 'A conversation with an inbound message is required'; END IF;
  SELECT id INTO anchor FROM public.messages WHERE conversation_id=convo.id AND sender_type='customer' ORDER BY created_at DESC,id DESC LIMIT 1;
  SELECT md5(coalesce(string_agg(id::text||pipeline_id::text||stage_id::text||status,',' ORDER BY id),'')) INTO before_stages FROM public.deals WHERE account_id=convo.account_id;

  IF has_function_privilege('authenticated','public.save_ai_conversation_analysis(uuid,uuid,uuid,uuid,text,text,text,text,text,text,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'Authenticated callers must not write AI analysis directly'; END IF;
  IF has_table_privilege('anon','public.ai_conversation_analyses','SELECT') THEN RAISE EXCEPTION 'Anonymous users must not read conversation analyses'; END IF;

  result := public.save_ai_conversation_analysis(gen_random_uuid(),convo.id,anchor,NULL,'hot','high','Test summary','Test reason','Test next step',NULL,'[]');
  IF result THEN RAISE EXCEPTION 'Cross-tenant save was accepted'; END IF;
  result := public.save_ai_conversation_analysis(convo.account_id,convo.id,gen_random_uuid(),NULL,'hot','high','Test summary','Test reason','Test next step',NULL,'[]');
  IF result THEN RAISE EXCEPTION 'Stale source message was accepted'; END IF;

  UPDATE public.contacts SET temperature='hot' WHERE id=convo.contact_id AND account_id=convo.account_id;
  UPDATE public.deals SET temperature='hot' WHERE contact_id=convo.contact_id AND account_id=convo.account_id AND status='open';
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'temperature','warm')),'[]'::jsonb) INTO snapshot FROM public.deals WHERE contact_id=convo.contact_id AND account_id=convo.account_id AND status='open';
  result := public.save_ai_conversation_analysis(convo.account_id,convo.id,anchor,NULL,'cold','low','Test summary','Test reason','Test next step','warm',snapshot);
  IF NOT result THEN RAISE EXCEPTION 'Valid summary was not stored'; END IF;
  IF (SELECT temperature FROM public.contacts WHERE id=convo.contact_id) IS DISTINCT FROM 'hot' THEN RAISE EXCEPTION 'A concurrent human contact edit was overwritten'; END IF;
  IF EXISTS(SELECT 1 FROM public.deals WHERE contact_id=convo.contact_id AND account_id=convo.account_id AND status='open' AND temperature<>'hot') THEN RAISE EXCEPTION 'A concurrent human deal edit was overwritten'; END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'temperature',temperature)),'[]'::jsonb) INTO snapshot FROM public.deals WHERE contact_id=convo.contact_id AND account_id=convo.account_id AND status='open';
  result := public.save_ai_conversation_analysis(convo.account_id,convo.id,anchor,NULL,NULL,'insufficient','Test summary','Test reason','','hot',snapshot);
  IF NOT result OR (SELECT temperature FROM public.contacts WHERE id=convo.contact_id) IS DISTINCT FROM 'hot' THEN RAISE EXCEPTION 'Insufficient evidence changed the temperature'; END IF;
  result := public.save_ai_conversation_analysis(convo.account_id,convo.id,anchor,NULL,'warm','medium','Test summary','Test reason','Test next step','hot',snapshot);
  IF NOT result OR (SELECT temperature FROM public.contacts WHERE id=convo.contact_id) IS DISTINCT FROM 'warm' THEN RAISE EXCEPTION 'Eligible contact temperature was not updated'; END IF;
  IF EXISTS(SELECT 1 FROM public.deals WHERE contact_id=convo.contact_id AND account_id=convo.account_id AND status='open' AND temperature<>'warm') THEN RAISE EXCEPTION 'Eligible deal temperature was not updated'; END IF;

  SELECT md5(coalesce(string_agg(id::text||pipeline_id::text||stage_id::text||status,',' ORDER BY id),'')) INTO after_stages FROM public.deals WHERE account_id=convo.account_id;
  IF before_stages IS DISTINCT FROM after_stages THEN RAISE EXCEPTION 'Analysis changed a stage, pipeline or deal status'; END IF;
END $$;
ROLLBACK;
