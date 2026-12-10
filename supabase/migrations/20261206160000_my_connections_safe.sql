-- Client-safe view of the caller's integration connections (no config/credentials columns).
create or replace function public.my_connections_safe()
returns table(id uuid, provider text, category text, connection_type text, status text, display_name text,
              last_tested_at timestamptz, last_error text, is_enabled boolean, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select c.id, c.provider, c.category, c.connection_type, c.status, c.display_name, c.last_tested_at, c.last_error, c.is_enabled, c.created_at
  from public.unified_connections c where c.user_id = auth.uid();
$$;
revoke all on function public.my_connections_safe() from public, anon;
grant execute on function public.my_connections_safe() to authenticated;
