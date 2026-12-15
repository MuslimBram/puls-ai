-- Published snapshots alone are hosted here. The owning workspace's private
-- Studio draft remains in its normal private project store.
create table public.leah_studio_publications (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  project_id uuid not null references public.leah_studio_projects(id) on delete cascade,
  slug text not null default replace(gen_random_uuid()::text, '-', '') unique,
  kind text not null check (kind in ('website', 'webapp')),
  spec jsonb,
  version integer not null default 1,
  published_at timestamptz,
  primary key (workspace_id, project_id),
  check ((published_at is null) = (spec is null))
);
alter table public.leah_studio_publications enable row level security;
revoke all on table public.leah_studio_publications from public, anon, authenticated;

-- Rebuild the public payload from an allowlist. Never copy an opaque draft.
create function public.leah_studio_web_spec(p jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'title', case when jsonb_typeof(p->'title') = 'string' then left(p->>'title',100) else '' end,
    'summary', case when jsonb_typeof(p->'summary') = 'string' then left(p->>'summary',600) else '' end,
    'accent', case when p->>'accent' ~ '^#[0-9a-fA-F]{6}$' then p->>'accent' else '#4f46e5' end,
    'sections', (select coalesce(jsonb_agg(jsonb_build_object(
      'heading', case when jsonb_typeof(v->'heading') = 'string' then left(v->>'heading',100) else '' end,
      'body', case when jsonb_typeof(v->'body') = 'string' then left(v->>'body',1400) else '' end
    ) order by pos),'[]'::jsonb) from jsonb_array_elements(case when jsonb_typeof(p->'sections') = 'array' then p->'sections' else '[]'::jsonb end)
      with ordinality as s(v,pos) where pos <= 8 and jsonb_typeof(v) = 'object'),
    'items', (select coalesce(jsonb_agg(left(v #>> '{}',120) order by pos),'[]'::jsonb)
      from jsonb_array_elements(case when jsonb_typeof(p->'items') = 'array' then p->'items' else '[]'::jsonb end)
      with ordinality as i(v,pos) where pos <= 12 and jsonb_typeof(v) = 'string')
  );
$$;
revoke all on function public.leah_studio_web_spec(jsonb) from public, anon, authenticated;

create function public.leah_studio_manage_publication(
  p_workspace uuid, p_project uuid, p_action text, p_kind text default null, p_spec jsonb default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s jsonb;
  project_kind text;
  row_value public.leah_studio_publications%rowtype;
begin
  if auth.uid() is null or not coalesce(public.has_workspace_role(p_workspace, array['owner','admin']::text[]), false) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select pr.kind into project_kind from public.leah_studio_projects as pr
    where pr.id = p_project and pr.workspace_id = p_workspace and pr.user_id = auth.uid();
  if project_kind is null or project_kind not in ('website','webapp') then
    raise exception 'Not authorized for this project' using errcode = '42501';
  end if;
  if p_action = 'publish' then
    if p_kind is null or p_kind <> project_kind or p_spec is null
       or jsonb_typeof(p_spec) <> 'object' or octet_length(p_spec::text) > 100000 then
      raise exception 'Invalid publication' using errcode = '22023';
    end if;
    s := public.leah_studio_web_spec(p_spec);
    if btrim(s->>'title') = '' then raise exception 'Title required' using errcode = '22023'; end if;
    insert into public.leah_studio_publications as pub(workspace_id, project_id, kind, spec, published_at)
      values (p_workspace, p_project, p_kind, s, statement_timestamp())
      on conflict (workspace_id, project_id) do update
      set kind = excluded.kind, spec = excluded.spec, published_at = excluded.published_at, version = pub.version + 1
      returning * into row_value;
  elsif p_action = 'unpublish' then
    update public.leah_studio_publications
      set spec = null, published_at = null
      where workspace_id = p_workspace and project_id = p_project
      returning * into row_value;
  elsif p_action = 'status' then
    select * into row_value from public.leah_studio_publications where workspace_id = p_workspace and project_id = p_project;
  else
    raise exception 'Invalid action' using errcode = '22023';
  end if;
  if row_value.published_at is null then return jsonb_build_object('published', false); end if;
  return jsonb_build_object('published', true, 'slug', row_value.slug, 'version', row_value.version);
end;
$$;
revoke all on function public.leah_studio_manage_publication(uuid,uuid,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.leah_studio_manage_publication(uuid,uuid,text,text,jsonb) to authenticated;

create function public.leah_studio_public_read(p_slug text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('kind',kind,'spec',spec,'version',version)
    from public.leah_studio_publications where p_slug ~ '^[a-f0-9]{32}$' and slug = p_slug and published_at is not null;
$$;
revoke all on function public.leah_studio_public_read(text) from public, anon, authenticated;
grant execute on function public.leah_studio_public_read(text) to anon, authenticated;
