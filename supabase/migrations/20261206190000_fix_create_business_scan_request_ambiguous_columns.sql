-- Fix: re-scanning an existing website URL failed with 42702 (ambiguous column reference)
-- because workspace_id/business_id are OUT columns of the function and the UPDATE used them unqualified.
CREATE OR REPLACE FUNCTION public.create_business_scan_request(p_business_id uuid, p_scanned_url text)
 RETURNS TABLE(scan_history_id uuid, source_id uuid, source_scan_id uuid, workspace_id uuid, business_id uuid, scanned_url text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user_id uuid := (select auth.uid());
  v_workspace_id uuid;
  v_url text := pg_catalog.btrim(p_scanned_url);
  v_source_id uuid;
  v_scan_history_id uuid;
  v_source_scan_id uuid;
begin
  if v_user_id is null then raise exception 'business scan authentication required' using errcode='42501'; end if;
  if v_url is null or v_url='' then raise exception 'business scan URL required'; end if;

  select bp.workspace_id into v_workspace_id
  from public.business_profiles bp
  where bp.id=p_business_id;

  if v_workspace_id is null
     or not public.has_workspace_role(v_workspace_id,array['owner','admin','member']::text[]) then
    raise exception 'business scan authority denied' using errcode='42501';
  end if;

  select ss.id into v_source_id
  from public.scan_sources ss
  where ss.workspace_id=v_workspace_id
    and ss.business_id=p_business_id
    and pg_catalog.lower(pg_catalog.btrim(ss.url_or_identifier))=pg_catalog.lower(v_url)
  order by ss.created_at
  limit 1;

  if v_source_id is null then
    insert into public.scan_sources(
      user_id,workspace_id,business_id,platform,source_type,url_or_identifier,label,is_active,scan_status
    ) values (
      v_user_id,v_workspace_id,p_business_id,'web','website',v_url,v_url,true,'pending'
    ) returning id into v_source_id;
  else
    update public.scan_sources as upd
    set scan_status='pending',business_id=p_business_id,updated_at=pg_catalog.now()
    where upd.id=v_source_id and upd.workspace_id=v_workspace_id and upd.business_id=p_business_id;
  end if;

  insert into public.business_scan_history(
    business_id,workspace_id,triggered_by,scanned_url,status,scan_phase,error_message
  ) values (
    p_business_id,v_workspace_id,v_user_id,v_url,'pending','queued',null
  ) returning id into v_scan_history_id;

  insert into public.source_scans(
    source_id,business_id,user_id,workspace_id,status,scan_phase,items_found,insights_found,pages_scanned,error_message
  ) values (
    v_source_id,p_business_id,v_user_id,v_workspace_id,'pending','queued',0,0,0,null
  ) returning id into v_source_scan_id;

  return query select v_scan_history_id,v_source_id,v_source_scan_id,v_workspace_id,p_business_id,v_url;
end
$function$;
