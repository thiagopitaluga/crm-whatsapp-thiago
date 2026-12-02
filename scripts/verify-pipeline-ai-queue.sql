-- Run within a transaction and roll back. Never invoke a provider or move cards.
DO $$
DECLARE v_pipeline uuid; v_account uuid; before_hash text; after_hash text; progress jsonb; first_claim jsonb; second_claim jsonb; expected integer;
BEGIN
  SELECT id,account_id INTO v_pipeline,v_account FROM public.pipelines WHERE account_id='2e859ae0-abfb-4d61-9d31-968b6bfad2e4' ORDER BY created_at LIMIT 1;
  IF v_pipeline IS NULL THEN RAISE EXCEPTION 'Validation pipeline unavailable'; END IF;
  SELECT md5(string_agg(to_jsonb(d)::text,'' ORDER BY id)) INTO before_hash FROM public.deals d WHERE account_id=v_account;
  SELECT count(*) INTO expected FROM public.deals WHERE pipeline_id=v_pipeline AND account_id=v_account;
  IF has_function_privilege('authenticated','public.set_pipeline_ai_analysis(uuid,uuid,boolean,uuid)','EXECUTE') THEN RAISE EXCEPTION 'Unsafe direct mutation privilege'; END IF;
  IF has_table_privilege('authenticated','public.ai_pipeline_analysis_items','UPDATE') THEN RAISE EXCEPTION 'Unsafe queue write privilege'; END IF;
  PERFORM public.set_pipeline_ai_analysis(v_account,v_pipeline,true,NULL);
  progress:=public.pipeline_ai_analysis_progress(v_pipeline);
  IF (progress->>'total')::integer<>expected OR NOT(progress->>'enabled')::boolean THEN RAISE EXCEPTION 'Scope/count mismatch'; END IF;
  first_claim:=public.claim_pipeline_ai_analysis();
  second_claim:=public.claim_pipeline_ai_analysis();
  IF first_claim IS NOT NULL AND second_claim IS NOT NULL AND first_claim->>'conversation_id'=second_claim->>'conversation_id' THEN RAISE EXCEPTION 'Duplicate conversation lease'; END IF;
  PERFORM public.set_pipeline_ai_analysis(v_account,v_pipeline,false,NULL);
  IF public.claim_pipeline_ai_analysis() IS NOT NULL THEN RAISE EXCEPTION 'Paused queue can still claim work'; END IF;
  SELECT md5(string_agg(to_jsonb(d)::text,'' ORDER BY id)) INTO after_hash FROM public.deals d WHERE account_id=v_account;
  IF before_hash IS DISTINCT FROM after_hash THEN RAISE EXCEPTION 'Deal data changed'; END IF;
END $$;
