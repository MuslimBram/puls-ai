-- Publishing keeps the professional fields too: badge, buttons, footer, and per-section eyebrow and bullets.
-- Same bounds as the client (webStudioSpec.ts). Anything else is still dropped.
create or replace function public.leah_studio_web_spec(p jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'title', case when jsonb_typeof(p->'title') = 'string' then left(p->>'title',100) else '' end,
    'summary', case when jsonb_typeof(p->'summary') = 'string' then left(p->>'summary',600) else '' end,
    'accent', case when p->>'accent' ~ '^#[0-9a-fA-F]{6}$' then p->>'accent' else '#4f46e5' end,
    'badge', case when jsonb_typeof(p->'badge') = 'string' then left(p->>'badge',70) else '' end,
    'primaryCta', case when jsonb_typeof(p->'primaryCta') = 'string' then left(p->>'primaryCta',50) else '' end,
    'secondaryCta', case when jsonb_typeof(p->'secondaryCta') = 'string' then left(p->>'secondaryCta',50) else '' end,
    'footer', case when jsonb_typeof(p->'footer') = 'string' then left(p->>'footer',180) else '' end,
    'sections', (select coalesce(jsonb_agg(jsonb_build_object(
      'eyebrow', case when jsonb_typeof(v->'eyebrow') = 'string' then left(v->>'eyebrow',60) else '' end,
      'heading', case when jsonb_typeof(v->'heading') = 'string' then left(v->>'heading',100) else '' end,
      'body', case when jsonb_typeof(v->'body') = 'string' then left(v->>'body',1400) else '' end,
      'bullets', (select coalesce(jsonb_agg(left(b #>> '{}',140) order by bpos),'[]'::jsonb)
        from jsonb_array_elements(case when jsonb_typeof(v->'bullets') = 'array' then v->'bullets' else '[]'::jsonb end)
        with ordinality as bl(b,bpos) where bpos <= 5 and jsonb_typeof(b) = 'string')
    ) order by pos),'[]'::jsonb) from jsonb_array_elements(case when jsonb_typeof(p->'sections') = 'array' then p->'sections' else '[]'::jsonb end)
      with ordinality as s(v,pos) where pos <= 8 and jsonb_typeof(v) = 'object'),
    'items', (select coalesce(jsonb_agg(left(v #>> '{}',120) order by pos),'[]'::jsonb)
      from jsonb_array_elements(case when jsonb_typeof(p->'items') = 'array' then p->'items' else '[]'::jsonb end)
      with ordinality as i(v,pos) where pos <= 12 and jsonb_typeof(v) = 'string')
  );
$$;
revoke all on function public.leah_studio_web_spec(jsonb) from public, anon, authenticated;
