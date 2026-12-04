-- Disconnecting a profile revokes CRM access while preserving its conversation history.
ALTER TABLE public.instagram_channels
  ADD COLUMN IF NOT EXISTS is_connected boolean NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS instagram_channels_connected_account_idx
  ON public.instagram_channels(account_id, created_at)
  WHERE is_connected = true;

NOTIFY pgrst, 'reload schema';
