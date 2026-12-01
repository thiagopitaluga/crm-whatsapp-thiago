-- Google Ads OAuth credentials belong to the CRM account and are never
-- exposed to browser clients. The existing advertising tables hold metrics.
CREATE TABLE IF NOT EXISTS public.google_ads_connections (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  access_token_encrypted text NOT NULL,
  refresh_token_encrypted text NOT NULL,
  token_expires_at timestamptz,
  selected_customer_id text,
  login_customer_id text,
  status text NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'error')),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT google_ads_customer_id_format CHECK (
    selected_customer_id IS NULL OR selected_customer_id ~ '^[0-9]{10}$'
  ),
  CONSTRAINT google_ads_login_id_format CHECK (
    login_customer_id IS NULL OR login_customer_id ~ '^[0-9]{10}$'
  )
);

ALTER TABLE public.google_ads_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.google_ads_connections FROM anon, authenticated;
GRANT ALL ON public.google_ads_connections TO service_role;

NOTIFY pgrst, 'reload schema';
