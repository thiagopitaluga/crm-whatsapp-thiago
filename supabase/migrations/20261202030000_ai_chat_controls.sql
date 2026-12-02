BEGIN;
ALTER TABLE public.conversations ADD COLUMN ai_control_updated_at timestamptz;
CREATE TABLE public.ai_reply_claims(
 conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
 source_message_id uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
 account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
 status text NOT NULL DEFAULT 'processing' CHECK(status IN ('processing','sent','handoff','failed','cancelled')),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(conversation_id,source_message_id)
);
ALTER TABLE public.ai_reply_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_reply_claims FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.ai_reply_claims TO service_role;
COMMIT;
