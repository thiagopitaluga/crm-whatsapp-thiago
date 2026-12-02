-- Run inside a transaction and ROLLBACK after validation.
DO $$
DECLARE tenant uuid:='2e859ae0-abfb-4d61-9d31-968b6bfad2e4'; original jsonb; updated jsonb; result jsonb;
BEGIN
 SELECT to_jsonb(c) INTO original FROM public.ai_configs c WHERE account_id=tenant;
 IF original IS NULL THEN RAISE EXCEPTION 'Validation config unavailable'; END IF;
 IF has_function_privilege('authenticated','public.set_account_ai_scope(uuid,text,boolean)','EXECUTE') THEN RAISE EXCEPTION 'Unsafe direct scope write access'; END IF;
 result:=public.set_account_ai_scope(tenant,'both',false);
 IF (result->>'chat_enabled')::boolean OR (result->>'crm_enabled')::boolean THEN RAISE EXCEPTION 'Both-scope pause failed'; END IF;
 result:=public.set_account_ai_scope(tenant,'crm',true);
 IF (result->>'chat_enabled')::boolean OR NOT(result->>'crm_enabled')::boolean THEN RAISE EXCEPTION 'CRM scope isolation failed'; END IF;
 result:=public.set_account_ai_scope(tenant,'chat',true);
 result:=public.set_account_ai_scope(tenant,'crm',false);
 IF NOT(result->>'chat_enabled')::boolean OR (result->>'crm_enabled')::boolean THEN RAISE EXCEPTION 'Chat scope isolation failed'; END IF;
 SELECT to_jsonb(c) INTO updated FROM public.ai_configs c WHERE account_id=tenant;
 IF (original-'automation_paused'-'chat_paused'-'crm_paused'-'updated_at') IS DISTINCT FROM (updated-'automation_paused'-'chat_paused'-'crm_paused'-'updated_at') THEN RAISE EXCEPTION 'Unrelated AI settings were modified'; END IF;
END $$;
