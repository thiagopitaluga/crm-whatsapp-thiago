CREATE TABLE IF NOT EXISTS public.google_service_connections (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  service text NOT NULL CHECK (service IN ('analytics', 'business_profile')),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  access_token_encrypted text NOT NULL,
  refresh_token_encrypted text NOT NULL,
  token_expires_at timestamptz,
  selected_resource text,
  selected_label text,
  scopes text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, service)
);

ALTER TABLE public.google_service_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.google_service_connections FROM anon, authenticated;
GRANT ALL ON public.google_service_connections TO service_role;
NOTIFY pgrst, 'reload schema';
