-- Gemini speech is saved as WAV.
update storage.buckets
set allowed_mime_types = (
  select array_agg(distinct m) from unnest(coalesce(allowed_mime_types, '{}'::text[]) || array['audio/wav']) as m
)
where id = 'leah-attachments';
