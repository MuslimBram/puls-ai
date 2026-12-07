-- Plugin archives (.zip) can be uploaded to the workspace's LEAH storage for review.
update storage.buckets
set allowed_mime_types = (
  select array_agg(distinct m) from unnest(coalesce(allowed_mime_types, '{}'::text[]) || array['application/zip', 'application/x-zip-compressed']) as m
)
where id = 'leah-attachments';
