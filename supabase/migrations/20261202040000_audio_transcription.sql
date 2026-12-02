BEGIN;
ALTER TABLE public.messages
 ADD COLUMN audio_transcription text CHECK(length(audio_transcription)<=60000),
 ADD COLUMN audio_transcription_status text CHECK(audio_transcription_status IN ('processing','done','failed')),
 ADD COLUMN audio_transcription_at timestamptz,
 ADD COLUMN audio_transcription_model text;
COMMIT;
