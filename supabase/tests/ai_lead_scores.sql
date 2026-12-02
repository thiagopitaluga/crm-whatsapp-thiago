BEGIN;
DO $$
DECLARE convo record; anchor uuid; actor uuid; stamp timestamptz; saved boolean; snapshot jsonb; before_stages text; after_stages text;
BEGIN
 SELECT c.id,c.account_id,c.contact_id INTO convo FROM public.conversations c WHERE c.contact_id IS NOT NULL
  AND EXISTS(SELECT 1 FROM public.messages m WHERE m.conversation_id=c.id AND m.sender_type='customer')
  AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.account_id=c.account_id AND p.account_role IN ('owner','admin')) LIMIT 1;
 IF convo.id IS NULL THEN RAISE EXCEPTION 'Test requires an existing conversation'; END IF;
 SELECT id INTO anchor FROM public.messages WHERE conversation_id=convo.id AND sender_type='customer' ORDER BY created_at DESC,id DESC LIMIT 1;
 SELECT user_id INTO actor FROM public.profiles WHERE account_id=convo.account_id AND account_role IN ('owner','admin') LIMIT 1;
 SELECT md5(coalesce(string_agg(id::text||pipeline_id::text||stage_id::text||status,',' ORDER BY id),'')) INTO before_stages FROM public.deals WHERE account_id=convo.account_id;
 IF has_function_privilege('authenticated','public.correct_ai_lead_score(uuid,uuid,uuid,text,integer,text,timestamptz,boolean)','EXECUTE') THEN RAISE EXCEPTION 'Direct correction RPC exposed'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'temperature',temperature)),'[]'::jsonb) INTO snapshot FROM public.deals WHERE contact_id=convo.contact_id AND account_id=convo.account_id AND status='open';
 saved:=public.save_ai_lead_score(convo.account_id,convo.id,anchor,NULL,'hot','high','Summary','Reason','Next',
  (SELECT temperature FROM public.contacts WHERE id=convo.contact_id),snapshot,80,'[]');
 IF NOT saved OR (SELECT score FROM public.ai_conversation_analyses WHERE conversation_id=convo.id)<>80 THEN RAISE EXCEPTION 'Score was not saved'; END IF;
 SELECT analyzed_at INTO stamp FROM public.ai_conversation_analyses WHERE conversation_id=convo.id;
 saved:=public.correct_ai_lead_score(convo.account_id,convo.id,actor,'cold',20,'Explicit correction',stamp,false);
 IF NOT saved OR (SELECT temperature FROM public.contacts WHERE id=convo.contact_id)<>'cold' THEN RAISE EXCEPTION 'Correction was not applied'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'temperature',temperature)),'[]'::jsonb) INTO snapshot FROM public.deals WHERE contact_id=convo.contact_id AND account_id=convo.account_id AND status='open';
 saved:=public.save_ai_lead_score(convo.account_id,convo.id,anchor,NULL,'hot','high','Updated summary','Updated reason','Next','cold',snapshot,90,'[]');
 IF NOT saved OR (SELECT temperature FROM public.contacts WHERE id=convo.contact_id)<>'cold' THEN RAISE EXCEPTION 'AI overwrote human correction'; END IF;
 IF (SELECT corrected_score FROM public.ai_conversation_analyses WHERE conversation_id=convo.id)<>20 THEN RAISE EXCEPTION 'Corrected score was lost'; END IF;
 SELECT analyzed_at INTO stamp FROM public.ai_conversation_analyses WHERE conversation_id=convo.id;
 saved:=public.correct_ai_lead_score(convo.account_id,convo.id,actor,NULL,NULL,'',stamp,true);
 IF NOT saved OR (SELECT temperature FROM public.contacts WHERE id=convo.contact_id)<>'hot' OR (SELECT corrected_score FROM public.ai_conversation_analyses WHERE conversation_id=convo.id) IS NOT NULL THEN RAISE EXCEPTION 'Restore AI evaluation failed'; END IF;
 saved:=public.correct_ai_lead_score(convo.account_id,convo.id,actor,'cold',10,'Stale correction',stamp-interval '1 day',false);
 IF saved THEN RAISE EXCEPTION 'Stale correction accepted'; END IF;
 BEGIN
  PERFORM public.save_ai_lead_score(convo.account_id,convo.id,anchor,NULL,'warm','medium','Summary','Reason','Next','hot',snapshot,90,'[]');
  RAISE EXCEPTION 'Mismatched temperature and score accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'Invalid lead score' THEN RAISE; END IF; END;
 SELECT md5(coalesce(string_agg(id::text||pipeline_id::text||stage_id::text||status,',' ORDER BY id),'')) INTO after_stages FROM public.deals WHERE account_id=convo.account_id;
 IF before_stages IS DISTINCT FROM after_stages THEN RAISE EXCEPTION 'Lead scoring moved or changed a deal'; END IF;
END $$;
ROLLBACK;
