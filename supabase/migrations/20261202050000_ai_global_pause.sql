ALTER TABLE public.ai_configs
  ADD COLUMN automation_paused boolean NOT NULL DEFAULT false;
