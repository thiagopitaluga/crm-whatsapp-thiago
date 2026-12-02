BEGIN;
CREATE TABLE public.ai_test_links (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
 agent_id uuid NOT NULL REFERENCES public.ai_agents(id) ON DELETE CASCADE,created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 token_hash text NOT NULL UNIQUE,expires_at timestamptz NOT NULL,max_responses integer NOT NULL DEFAULT 30 CHECK(max_responses BETWEEN 1 AND 500),
 responses_used integer NOT NULL DEFAULT 0 CHECK(responses_used>=0 AND responses_used<=max_responses),revoked_at timestamptz,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_test_links_account ON public.ai_test_links(account_id,agent_id,created_at DESC);
CREATE TABLE public.ai_test_turns (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),link_id uuid NOT NULL REFERENCES public.ai_test_links(id) ON DELETE CASCADE,
 session_id uuid NOT NULL,request_id uuid NOT NULL,question text NOT NULL CHECK(length(question) BETWEEN 1 AND 2000),reply text,handoff boolean NOT NULL DEFAULT false,
 lease_token uuid NOT NULL DEFAULT gen_random_uuid(),lease_until timestamptz NOT NULL DEFAULT now()+interval '4 minutes',created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(link_id,request_id)
);
CREATE INDEX ai_test_turns_session ON public.ai_test_turns(link_id,session_id,created_at DESC);
ALTER TABLE public.ai_test_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_test_turns ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_test_links,public.ai_test_turns FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.ai_test_links,public.ai_test_turns TO service_role;

CREATE FUNCTION public.reserve_agent_test(p_hash text,p_session uuid,p_request uuid,p_question text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE l ai_test_links;t ai_test_turns;released integer;
BEGIN
 IF length(btrim(p_question)) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'invalid_question'; END IF;
 SELECT * INTO l FROM ai_test_links WHERE token_hash=p_hash FOR UPDATE;
 IF NOT FOUND OR l.revoked_at IS NOT NULL OR l.expires_at<=now() THEN RAISE EXCEPTION 'link_unavailable'; END IF;
 DELETE FROM ai_test_turns WHERE link_id=l.id AND reply IS NULL AND lease_until<=now();GET DIAGNOSTICS released=ROW_COUNT;
 IF released>0 THEN UPDATE ai_test_links SET responses_used=responses_used-released WHERE id=l.id RETURNING * INTO l; END IF;
 SELECT * INTO t FROM ai_test_turns WHERE link_id=l.id AND request_id=p_request;
 IF FOUND THEN
   IF t.session_id<>p_session OR t.question<>btrim(p_question) THEN RAISE EXCEPTION 'request_conflict'; END IF;
   IF t.reply IS NOT NULL THEN RETURN jsonb_build_object('completed',true,'reply',t.reply,'handoff',t.handoff,'remaining',l.max_responses-l.responses_used); END IF;
   RAISE EXCEPTION 'test_busy';
 END IF;
 IF l.responses_used>=l.max_responses THEN RAISE EXCEPTION 'response_limit'; END IF;
 IF EXISTS(SELECT 1 FROM ai_test_turns WHERE link_id=l.id AND session_id=p_session AND reply IS NULL) THEN RAISE EXCEPTION 'test_busy'; END IF;
 INSERT INTO ai_test_turns(link_id,session_id,request_id,question) VALUES(l.id,p_session,p_request,btrim(p_question)) RETURNING * INTO t;
 UPDATE ai_test_links SET responses_used=responses_used+1 WHERE id=l.id;
 RETURN jsonb_build_object('completed',false,'turn_id',t.id,'token',t.lease_token,'account_id',l.account_id,'agent_id',l.agent_id,'link_id',l.id);
END $$;
CREATE FUNCTION public.finish_agent_test(p_turn uuid,p_token uuid,p_reply text,p_handoff boolean,p_success boolean DEFAULT true) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE t ai_test_turns;l ai_test_links;
BEGIN
 SELECT * INTO t FROM ai_test_turns WHERE id=p_turn AND lease_token=p_token;
 IF NOT FOUND THEN RETURN -1; END IF;
 SELECT * INTO l FROM ai_test_links WHERE id=t.link_id FOR UPDATE;
 SELECT * INTO t FROM ai_test_turns WHERE id=p_turn AND lease_token=p_token FOR UPDATE;
 IF NOT FOUND OR t.reply IS NOT NULL THEN RETURN -1; END IF;
 IF NOT p_success OR l.revoked_at IS NOT NULL OR l.expires_at<=now() OR t.lease_until<=now() THEN
   DELETE FROM ai_test_turns WHERE id=t.id;UPDATE ai_test_links SET responses_used=responses_used-1 WHERE id=l.id;RETURN -1;
 END IF;
 IF p_reply IS NULL OR length(p_reply)>16000 THEN RAISE EXCEPTION 'invalid_reply'; END IF;
 UPDATE ai_test_turns SET reply=p_reply,handoff=p_handoff WHERE id=t.id;
 RETURN l.max_responses-l.responses_used;
END $$;
REVOKE ALL ON FUNCTION public.reserve_agent_test(text,uuid,uuid,text),public.finish_agent_test(uuid,uuid,text,boolean,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_agent_test(text,uuid,uuid,text),public.finish_agent_test(uuid,uuid,text,boolean,boolean) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
