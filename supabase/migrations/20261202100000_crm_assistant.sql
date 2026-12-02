BEGIN;
CREATE TABLE public.ai_assistant_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK(length(title) BETWEEN 1 AND 100),
  focus_contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  busy_until timestamptz,
  busy_token uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_assistant_threads_owner ON public.ai_assistant_threads(account_id,user_id,updated_at DESC);
CREATE TABLE public.ai_assistant_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  position bigint GENERATED ALWAYS AS IDENTITY,
  thread_id uuid NOT NULL REFERENCES public.ai_assistant_threads(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  role text NOT NULL CHECK(role IN ('user','assistant')),
  content text NOT NULL CHECK(length(content) BETWEEN 1 AND 16000),
  sources jsonb NOT NULL DEFAULT '[]',
  metadata jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(thread_id,request_id,role)
);
CREATE INDEX ai_assistant_messages_order ON public.ai_assistant_messages(thread_id,position DESC);
ALTER TABLE public.ai_assistant_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_assistant_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_assistant_threads,public.ai_assistant_messages FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.ai_assistant_threads,public.ai_assistant_messages TO authenticated;
GRANT ALL ON public.ai_assistant_threads,public.ai_assistant_messages TO service_role;
GRANT USAGE,SELECT ON SEQUENCE public.ai_assistant_messages_position_seq TO service_role;
CREATE POLICY assistant_threads_read ON public.ai_assistant_threads FOR SELECT TO authenticated USING(
  user_id=auth.uid() AND public.is_account_member(account_id,'agent') AND (
    public.is_account_member(account_id,'admin') OR EXISTS(SELECT 1 FROM public.accounts a WHERE a.id=ai_assistant_threads.account_id AND coalesce(a.agents_can_view_inbox_messages,true))
  )
);
CREATE POLICY assistant_messages_read ON public.ai_assistant_messages FOR SELECT TO authenticated USING(
  user_id=auth.uid() AND EXISTS(SELECT 1 FROM public.ai_assistant_threads t WHERE t.id=thread_id AND t.account_id=ai_assistant_messages.account_id AND t.user_id=ai_assistant_messages.user_id)
);

CREATE FUNCTION public.reserve_assistant_turn(p_account uuid,p_user uuid,p_thread uuid,p_request uuid,p_question text,p_focus uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE t public.ai_assistant_threads; token uuid; completed public.ai_assistant_messages;
BEGIN
  IF length(btrim(p_question)) NOT BETWEEN 1 AND 3000 THEN RAISE EXCEPTION 'invalid_question'; END IF;
  IF p_focus IS NOT NULL AND NOT EXISTS(SELECT 1 FROM contacts WHERE id=p_focus AND account_id=p_account) THEN RAISE EXCEPTION 'focus_not_found'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(p_account::text||p_user::text||'assistant'));
  SELECT * INTO t FROM ai_assistant_threads WHERE id=p_thread FOR UPDATE;
  IF FOUND AND (t.account_id<>p_account OR t.user_id<>p_user) THEN RAISE EXCEPTION 'thread_not_found'; END IF;
  IF NOT FOUND THEN
    IF (SELECT count(*) FROM ai_assistant_threads WHERE account_id=p_account AND user_id=p_user)>=100 THEN RAISE EXCEPTION 'thread_limit'; END IF;
    INSERT INTO ai_assistant_threads(id,account_id,user_id,title) VALUES(p_thread,p_account,p_user,left(btrim(p_question),100)) RETURNING * INTO t;
  END IF;
  IF EXISTS(SELECT 1 FROM ai_assistant_messages WHERE thread_id=t.id AND request_id=p_request AND role='user' AND content<>btrim(p_question)) THEN RAISE EXCEPTION 'request_conflict'; END IF;
  SELECT * INTO completed FROM ai_assistant_messages WHERE thread_id=t.id AND request_id=p_request AND role='assistant';
  IF FOUND THEN RETURN jsonb_build_object('completed',true,'message',to_jsonb(completed)); END IF;
  IF t.busy_until>now() THEN RAISE EXCEPTION 'assistant_busy'; END IF;
  IF EXISTS(SELECT 1 FROM ai_assistant_messages WHERE thread_id=t.id AND request_id=p_request AND role='user' AND content<>btrim(p_question)) THEN RAISE EXCEPTION 'request_conflict'; END IF;
  INSERT INTO ai_assistant_messages(thread_id,account_id,user_id,request_id,role,content) VALUES(t.id,p_account,p_user,p_request,'user',btrim(p_question)) ON CONFLICT DO NOTHING;
  token:=gen_random_uuid();
  UPDATE ai_assistant_threads SET busy_token=token,busy_until=now()+interval '4 minutes',focus_contact_id=p_focus,updated_at=clock_timestamp() WHERE id=t.id;
  RETURN jsonb_build_object('completed',false,'token',token);
END $$;

CREATE FUNCTION public.finish_assistant_turn(p_account uuid,p_user uuid,p_thread uuid,p_request uuid,p_token uuid,p_answer text,p_sources jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE t public.ai_assistant_threads;
BEGIN
  SELECT * INTO t FROM ai_assistant_threads WHERE id=p_thread AND account_id=p_account AND user_id=p_user AND busy_token=p_token FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF length(btrim(p_answer)) NOT BETWEEN 1 AND 16000 OR jsonb_typeof(p_sources)<>'array' OR jsonb_array_length(p_sources)>8 THEN RAISE EXCEPTION 'invalid_answer'; END IF;
  INSERT INTO ai_assistant_messages(thread_id,account_id,user_id,request_id,role,content,sources) VALUES(t.id,p_account,p_user,p_request,'assistant',p_answer,p_sources) ON CONFLICT DO NOTHING;
  UPDATE ai_assistant_threads SET busy_token=NULL,busy_until=NULL,updated_at=clock_timestamp() WHERE id=t.id;
  RETURN true;
END $$;

CREATE FUNCTION public.crm_assistant_snapshot(p_account uuid,p_pipeline uuid DEFAULT NULL,p_days integer DEFAULT 7) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
WITH base AS MATERIALIZED (
  SELECT d.* FROM deals d WHERE d.account_id=p_account AND coalesce(d.status,'open')<>'archived' AND (p_pipeline IS NULL OR d.pipeline_id=p_pipeline)
), wa AS MATERIALIZED (
  SELECT c.id,c.contact_id,c.last_message_at,c.status,m.sender_type,m.content_type,left(m.content_text,260) AS preview
  FROM conversations c
  LEFT JOIN LATERAL(SELECT sender_type,content_type,content_text FROM messages WHERE conversation_id=c.id ORDER BY created_at DESC,id DESC LIMIT 1)m ON true
  WHERE c.account_id=p_account AND (p_pipeline IS NULL OR EXISTS(SELECT 1 FROM base d WHERE d.contact_id=c.contact_id))
), ig AS MATERIALIZED (
  SELECT c.id,c.contact_id,c.last_message_at,c.status,m.direction,left(m.body,260) AS preview
  FROM instagram_conversations c
  LEFT JOIN LATERAL(SELECT direction,body FROM instagram_messages WHERE conversation_id=c.id AND account_id=p_account ORDER BY created_at DESC,id DESC LIMIT 1)m ON true
  WHERE c.account_id=p_account AND (p_pipeline IS NULL OR EXISTS(SELECT 1 FROM base d WHERE d.contact_id=c.contact_id))
), enriched AS MATERIALIZED (
  SELECT d.id,d.contact_id,d.title,d.value,coalesce(d.currency,(SELECT default_currency FROM accounts WHERE id=p_account),'BRL') AS currency,d.pipeline_id,d.stage_id,d.assigned_to,d.created_at,
    left(coalesce(c.name,c.phone,d.title),100) AS contact_name,p.name AS pipeline,s.name AS stage,
    coalesce(a.corrected_score,a.score) AS score,coalesce(a.corrected_temperature,a.temperature) AS temperature,
    left(a.summary,650) AS summary,left(a.reasoning,350) AS reasoning,left(a.next_step,300) AS next_step,a.analyzed_at,
    conv.id AS conversation_id,conv.last_message_at,
    greatest(0,floor(extract(epoch FROM(now()-coalesce(ev.entered_at,d.created_at)))/86400))::int AS days_in_stage,
    ev.entered_at IS NULL AS stage_entry_estimated,
    EXISTS(SELECT 1 FROM wa w WHERE w.contact_id=d.contact_id AND w.status<>'closed' AND w.sender_type='customer') AS needs_reply
  FROM base d
  LEFT JOIN contacts c ON c.id=d.contact_id AND c.account_id=p_account
  LEFT JOIN pipelines p ON p.id=d.pipeline_id AND p.account_id=p_account
  LEFT JOIN pipeline_stages s ON s.id=d.stage_id AND s.pipeline_id=d.pipeline_id
  LEFT JOIN LATERAL(SELECT id,last_message_at FROM conversations WHERE account_id=p_account AND contact_id=d.contact_id ORDER BY last_message_at DESC NULLS LAST LIMIT 1)conv ON true
  LEFT JOIN LATERAL(SELECT * FROM ai_conversation_analyses WHERE account_id=p_account AND contact_id=d.contact_id ORDER BY analyzed_at DESC LIMIT 1)a ON true
  LEFT JOIN LATERAL(SELECT max(occurred_at) AS entered_at FROM deal_stage_events WHERE account_id=p_account AND deal_id=d.id AND to_stage_id=d.stage_id)ev ON true
  WHERE coalesce(d.status,'open')='open'
), waiting AS MATERIALIZED (
  SELECT w.id,w.contact_id,coalesce(c.name,c.phone,'Contato') AS contact_name,'whatsapp' AS channel,w.last_message_at,w.preview,w.content_type AS message_type FROM wa w LEFT JOIN contacts c ON c.id=w.contact_id AND c.account_id=p_account WHERE w.status<>'closed' AND w.sender_type='customer'
  UNION ALL
  SELECT i.id,i.contact_id,coalesce(c.name,c.phone,'Contato'),'instagram',i.last_message_at,i.preview,'text' FROM ig i LEFT JOIN contacts c ON c.id=i.contact_id AND c.account_id=p_account WHERE i.status<>'closed' AND i.direction='inbound'
), pending_tasks AS MATERIALIZED (
  SELECT t.id,t.title,t.contact_id,t.deal_id,t.due_at,coalesce(c.name,c.phone,'Sem contato') AS contact_name
  FROM tasks t LEFT JOIN contacts c ON c.id=t.contact_id AND c.account_id=p_account
  WHERE t.account_id=p_account AND t.status='open' AND (p_pipeline IS NULL OR EXISTS(SELECT 1 FROM base d WHERE d.id=t.deal_id OR d.contact_id=t.contact_id))
)
SELECT jsonb_build_object(
  'generated_at',now(),'days',greatest(1,least(coalesce(p_days,7),90)),
  'pipelines',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY name),'[]') FROM pipelines WHERE account_id=p_account),
  'summary',jsonb_build_object(
    'open_deals',(SELECT count(*) FROM enriched),'hot_leads',(SELECT count(DISTINCT contact_id) FROM enriched WHERE score>=70),
    'needs_reply',(SELECT count(*) FROM waiting),'overdue_tasks',(SELECT count(*) FROM pending_tasks WHERE due_at<now()),
    'stalled_deals',(SELECT count(*) FROM enriched WHERE days_in_stage>=7),
    'new_deals',(SELECT count(*) FROM base WHERE created_at>=now()-make_interval(days=>greatest(1,least(coalesce(p_days,7),90))))
  ),
  'open_value_by_currency',(SELECT coalesce(jsonb_agg(v),'[]') FROM(SELECT currency,sum(value) AS total FROM enriched GROUP BY currency)v),
  'opportunities',(SELECT coalesce(jsonb_agg(x),'[]') FROM(SELECT * FROM enriched ORDER BY score DESC NULLS LAST,needs_reply DESC,value DESC,id LIMIT 20)x),
  'stalled',(SELECT coalesce(jsonb_agg(x),'[]') FROM(SELECT * FROM enriched WHERE days_in_stage>=7 ORDER BY days_in_stage DESC,id LIMIT 10)x),
  'waiting',(SELECT coalesce(jsonb_agg(x),'[]') FROM(SELECT * FROM waiting ORDER BY last_message_at DESC NULLS LAST,id LIMIT 15)x),
  'tasks',(SELECT coalesce(jsonb_agg(x),'[]') FROM(SELECT * FROM pending_tasks ORDER BY due_at,id LIMIT 15)x),
  'upcoming_tasks',(SELECT coalesce(jsonb_agg(x),'[]') FROM(SELECT * FROM pending_tasks WHERE due_at>=now()-interval '1 day' AND due_at<=now()+interval '7 days' ORDER BY due_at,id LIMIT 10)x),
  'recent_moves',(SELECT coalesce(jsonb_agg(x),'[]') FROM(SELECT left(deal_title,100) AS lead,from_stage_name,to_stage_name,occurred_at FROM deal_stage_events WHERE account_id=p_account AND (p_pipeline IS NULL OR pipeline_id=p_pipeline) AND occurred_at>=now()-make_interval(days=>greatest(1,least(coalesce(p_days,7),90))) ORDER BY occurred_at DESC LIMIT 8)x)
);
$$;
REVOKE ALL ON FUNCTION public.reserve_assistant_turn(uuid,uuid,uuid,uuid,text,uuid),public.finish_assistant_turn(uuid,uuid,uuid,uuid,uuid,text,jsonb),public.crm_assistant_snapshot(uuid,uuid,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_assistant_turn(uuid,uuid,uuid,uuid,text,uuid),public.finish_assistant_turn(uuid,uuid,uuid,uuid,uuid,text,jsonb),public.crm_assistant_snapshot(uuid,uuid,integer) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
