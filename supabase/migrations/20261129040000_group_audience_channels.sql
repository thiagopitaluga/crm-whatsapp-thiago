BEGIN;
ALTER TABLE public.group_audiences ADD COLUMN IF NOT EXISTS sender_channel_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_channels_id_account_unique ON public.whatsapp_channels(id,account_id);
ALTER TABLE public.group_audiences ADD CONSTRAINT group_audiences_sender_account_fkey
  FOREIGN KEY(sender_channel_id,account_id) REFERENCES public.whatsapp_channels(id,account_id) ON DELETE CASCADE;
COMMIT;
