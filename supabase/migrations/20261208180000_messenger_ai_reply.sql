-- Përgjigjet AI për Messenger: "facebook" shtohet te radha dhe te kontrolli i lejimit.
-- Trupat e funksioneve janë të njëjtë me ata në production; ndryshon vetëm lista e kanaleve.

CREATE OR REPLACE FUNCTION public.enqueue_ai_reply_job()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if NEW.direction is distinct from 'inbound' then
    return NEW;
  end if;
  if NEW.workspace_id is null then
    return NEW;
  end if;
  if coalesce(NEW.channel_type, '') not in
     ('whatsapp','telegram','email','website_chat','facebook') then
    return NEW;
  end if;
  -- An AI reply this system itself produced must never re-enter as work.
  if NEW.metadata ? 'ai_reply_job_id' then
    return NEW;
  end if;

  begin
    insert into public.ai_reply_jobs (
      inbox_message_id, workspace_id, user_id, channel_id, channel_type, thread_id
    ) values (
      NEW.id, NEW.workspace_id, NEW.user_id, NEW.channel_id, NEW.channel_type, NEW.thread_id
    )
    on conflict (inbox_message_id) do nothing;
  exception when others then
    -- Never block ingestion on queueing.
    raise warning '[enqueue_ai_reply_job] skipped for % : %', NEW.id, sqlerrm;
  end;

  return NEW;
end;
$function$;

CREATE OR REPLACE FUNCTION public.ai_reply_eligibility(_workspace_id uuid, _channel_id uuid, _thread_id uuid, _channel_type text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  _master   boolean;
  _override boolean;
  _ch       public.channels%rowtype;
  _ch_pref  boolean;
begin
  if _workspace_id is null then
    return jsonb_build_object('eligible', false, 'reason', 'workspace_missing');
  end if;

  if _channel_type is null or _channel_type not in
     ('whatsapp','telegram','email','website_chat','facebook') then
    return jsonb_build_object('eligible', false, 'reason', 'channel_type_unsupported');
  end if;

  select auto_reply_enabled into _master
  from public.ai_agent_configs
  where workspace_id = _workspace_id
  limit 1;

  if _master is null then
    return jsonb_build_object('eligible', false, 'reason', 'agent_config_missing');
  end if;
  if _master is not true then
    return jsonb_build_object('eligible', false, 'reason', 'workspace_auto_reply_disabled');
  end if;

  if _thread_id is not null then
    select ai_auto_reply_override into _override
    from public.conversation_threads
    where id = _thread_id and workspace_id = _workspace_id;

    if _override is false then
      return jsonb_build_object('eligible', false, 'reason', 'thread_auto_reply_disabled');
    end if;
  end if;

  if _channel_id is null and _channel_type <> 'website_chat' then
    return jsonb_build_object('eligible', false, 'reason', 'channel_missing');
  end if;

  if _channel_id is not null then
    select * into _ch from public.channels
    where id = _channel_id and workspace_id = _workspace_id;

    if not found then
      return jsonb_build_object('eligible', false, 'reason', 'channel_not_in_workspace');
    end if;
    if _ch.is_enabled is not true then
      return jsonb_build_object('eligible', false, 'reason', 'channel_disabled');
    end if;

    begin
      _ch_pref := (_ch.settings ->> 'ai_auto_reply_enabled')::boolean;
    exception when others then
      _ch_pref := null;
    end;

    if _ch_pref is false then
      return jsonb_build_object('eligible', false, 'reason', 'channel_auto_reply_disabled');
    end if;
  end if;

  return jsonb_build_object('eligible', true, 'reason', 'ok');
end;
$function$;
