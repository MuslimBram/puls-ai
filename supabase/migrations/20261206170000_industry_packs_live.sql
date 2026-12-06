-- Industry Packs: seed the catalog (6 packs), atomic install RPC, live widget metrics.
do $seed$
declare r record; st jsonb; bc jsonb; kb jsonb; i int; cols text[] := array['#6366f1','#0ea5e9','#10b981','#f59e0b','#ec4899','#64748b','#ef4444'];
begin
  for r in select * from (values
('restaurant','Restaurant Starter','Restaurants & cafes','Reservations, takeaway and events for restaurants and cafes.','UtensilsCrossed','#f97316','Reservations & orders',array['New request','Confirmed','Seated / Preparing','Served','Review requested','Lost'],'Hi {{name}}! Thanks for contacting us. Tell us the date, time and number of guests and we will confirm your table.','Hi {{name}}, would you still like a table with us? Reply with date, time and guests and we will arrange it.',array['weekend_offer','Weekend special: [dish] at [price]. Reply to reserve your table.','event_night','Join us on [date] for [event]. Limited seats - reply to book.','review_request','Thank you for visiting us! We would love your feedback: [review link]'],array['Opening hours','[Edit: opening hours per day]','Reservations','[Edit: how to reserve, group size limits, deposit policy]','Menu & allergens','[Edit: menu link, allergen information]','Delivery & takeaway','[Edit: delivery area, minimum order, fees, times]']),
('clinic','Clinic Starter','Healthcare & private practices','Appointment requests, reminders and patient follow-up for clinics.','Stethoscope','#0ea5e9','Patient journey',array['Inquiry','Appointment booked','Reminder sent','Visited','Follow-up due','Lost'],'Hello {{name}}, thank you for contacting our clinic. Which service do you need and which days suit you? We will propose an appointment.','Hello {{name}}, we have not heard back about your appointment request. Reply and we will find a time that suits you.',array['appointment_reminder','Reminder: you have an appointment on [date] at [time]. Reply to confirm or reschedule.','checkup_recall','It has been a while since your last visit. Book your check-up: [link/phone]','post_visit','Thank you for visiting. If you have questions about your treatment, reply to this message.'],array['Services','[Edit: list of services and doctors]','Opening hours','[Edit: hours per day, emergency contact]','Appointments & cancellations','[Edit: booking, cancellation and late policy]','Prices & insurance','[Edit: price list, accepted insurance]']),
('real-estate','Real Estate Starter','Property agencies','Buyer and tenant pipeline with viewing follow-up for property agencies.','Home','#10b981','Property deals',array['New inquiry','Qualified','Viewing scheduled','Offer made','Negotiation','Closed won','Closed lost'],'Hi {{name}}, thanks for your interest. Are you looking to buy or rent, which area and what budget? We will send matching properties.','Hi {{name}}, are you still looking for a property? We have new listings that may match - reply and we will share them.',array['new_listing','New listing: [type] in [area], [size], [price]. Reply for details or to book a viewing.','viewing_reminder','Reminder: viewing on [date] at [time], address [address].','market_update','Market update for [area]: [short note]. Interested in selling or buying? Reply to talk.'],array['Buying process','[Edit: steps, documents, fees]','Renting process','[Edit: deposit, contract length, requirements]','Commission & fees','[Edit: agency fees]','Areas we cover','[Edit: cities and neighbourhoods]']),
('beauty-salon','Beauty Salon Starter','Salons & spas','Bookings, reminders and rebooking for salons and spas.','Scissors','#ec4899','Salon bookings',array['New request','Booked','Reminder sent','Visited','Rebooking due','Lost'],'Hi {{name}}! Thanks for writing to us. Which service would you like and on which day? We will confirm a time.','Hi {{name}}, would you still like to book? Reply with your preferred day and we will reserve your slot.',array['booking_reminder','Reminder: your appointment is on [date] at [time]. Reply to confirm or change.','rebooking','It is time for your next visit! Book your [service]: reply with a day that suits you.','promo','This month: [offer] on [service]. Reply to reserve.'],array['Services & prices','[Edit: services with price and duration]','Opening hours','[Edit: hours per day]','Cancellation policy','[Edit: notice period, late fees]','Products','[Edit: brands and products sold]']),
('gym','Gym & Fitness Starter','Gyms & fitness studios','Trial visits, memberships and renewals for gyms and studios.','Dumbbell','#ef4444','Membership funnel',array['New inquiry','Trial booked','Trial done','Offer sent','Member','Renewal due','Lost'],'Hi {{name}}! Thanks for your interest. Would you like to book a free trial session? Tell us the day and time that suits you.','Hi {{name}}, still thinking about joining? Reply and we will hold a trial session for you.',array['trial_invite','Come and try us: free trial on [date]. Reply to reserve your spot.','renewal','Your membership ends on [date]. Renew now and get [offer]: reply to confirm.','class_update','New class schedule: [schedule]. Reply to book.'],array['Memberships & prices','[Edit: plans, prices, contract terms]','Class schedule','[Edit: classes, coaches, times]','Opening hours','[Edit: hours, holidays]','Rules & freezing','[Edit: freeze, cancel and guest policy]']),
('education','Education Starter','Schools & academies','Enrolment pipeline and parent communication for schools and academies.','GraduationCap','#6366f1','Enrolment',array['Inquiry','Info sent','Visit / trial class','Application','Enrolled','Lost'],'Hello {{name}}, thank you for your interest in our courses. Which course and level are you looking for? We will send details and next start dates.','Hello {{name}}, are you still interested in enrolling? Reply and we will answer any questions.',array['new_course','New course starting [date]: [course]. Limited places - reply to enrol.','open_day','Open day on [date] at [time]. Reply to reserve your place.','payment_reminder','Reminder: the next payment of [amount] is due on [date].'],array['Courses & levels','[Edit: courses, levels, duration]','Fees & payment','[Edit: tuition, installments, discounts]','Schedule & calendar','[Edit: start dates, class times]','Enrolment steps','[Edit: documents, deadlines]'])
  ) as t(slug,name,industry,descr,icon,color,pname,stages,welcome,follow,bcast,kbase)
  loop
    st := '[]'; bc := '[]'; kb := '[]';
    for i in 1..array_length(r.stages,1) loop st := st || jsonb_build_object('name',r.stages[i],'color',cols[((i-1)%7)+1]); end loop;
    for i in 1..array_length(r.bcast,1)/2 loop bc := bc || jsonb_build_object('name',r.bcast[2*i-1],'channel','whatsapp','body',r.bcast[2*i]); end loop;
    for i in 1..array_length(r.kbase,1)/2 loop kb := kb || jsonb_build_object('title',r.kbase[2*i-1],'content',r.kbase[2*i]); end loop;
    insert into public.industry_packs(slug,name,industry,description,icon,color,version,is_published,contents) values
      (r.slug,r.name,r.industry,r.descr,r.icon,r.color,'1.0.0',true, jsonb_build_object(
        'pipeline', jsonb_build_object('name',r.pname,'stages',st),
        'automations', jsonb_build_array(
          jsonb_build_object('name','New lead welcome','description','Greets every new lead instantly.','trigger_type','new_lead','trigger_config','{}'::jsonb,'actions',jsonb_build_array(
            jsonb_build_object('id','1','type','send_message','config',jsonb_build_object('message',r.welcome),'delay_minutes',0),
            jsonb_build_object('id','2','type','update_tags','config',jsonb_build_object('tags',jsonb_build_array('new-lead')),'delay_minutes',0))),
          jsonb_build_object('name','Follow-up after 24h without reply','description','Nudges leads that went quiet.','trigger_type','inactivity','trigger_config',jsonb_build_object('hours',24),'actions',jsonb_build_array(
            jsonb_build_object('id','1','type','send_message','config',jsonb_build_object('message',r.follow),'delay_minutes',1440),
            jsonb_build_object('id','2','type','notify_internal','config',jsonb_build_object('message','Lead {{name}} has not replied in 24h - follow-up sent'),'delay_minutes',0)))),
        'broadcasts', bc, 'knowledge', kb,
        'widgets', jsonb_build_array(
          jsonb_build_object('key','leads_7d','title','New leads (7 days)','metric','leads_7d'),
          jsonb_build_object('key','leads_total','title','Total leads','metric','leads_total'),
          jsonb_build_object('key','threads_7d','title','Conversations (7 days)','metric','threads_7d'),
          jsonb_build_object('key','threads_total','title','Total conversations','metric','threads_total'))))
    on conflict (slug) do update set name=excluded.name, industry=excluded.industry, description=excluded.description,
      icon=excluded.icon, color=excluded.color, version=excluded.version, contents=excluded.contents, is_published=true, updated_at=now();
  end loop;
end $seed$;

create or replace function public._can_manage_workspace(p_uid uuid, p_ws uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_uid is not null and (
    exists (select 1 from workspaces w where w.id = p_ws and w.owner_id = p_uid)
    or exists (select 1 from workspace_members m where m.workspace_id = p_ws and m.user_id = p_uid)
    or exists (select 1 from workspace_access_assignments a where a.workspace_id = p_ws and a.user_id = p_uid and a.is_active
               and (a.expires_at is null or a.expires_at > now()) and a.access_role in ('business_admin','manager'))
    or has_role(p_uid,'admin') or has_role(p_uid,'super_admin'));
$$;
revoke all on function public._can_manage_workspace(uuid,uuid) from public, anon, authenticated;

-- Atomic install: everything is created in one transaction or nothing is.
create or replace function public.install_industry_pack(p_slug text, p_workspace uuid, p_business uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); pk record; c jsonb; s jsonb; a jsonb; b jsonb; k jsonb; i int := 0;
  stage_ids uuid[] := '{}'; auto_ids uuid[] := '{}'; tpl_ids uuid[] := '{}'; src uuid; rid uuid; inst uuid; n int;
begin
  if uid is null or not _can_manage_workspace(uid, p_workspace) then raise exception 'Forbidden' using errcode='42501'; end if;
  select * into pk from industry_packs where slug = p_slug and is_published;
  if pk.id is null then raise exception 'Pack not found' using errcode='P0002'; end if;
  if exists (select 1 from workspace_industry_packs where workspace_id = p_workspace and pack_id = pk.id) then
    raise exception 'Pack already installed' using errcode='23505'; end if;
  c := coalesce(pk.contents,'{}'::jsonb);

  for s in select * from jsonb_array_elements(coalesce(c->'pipeline'->'stages','[]'::jsonb)) loop
    insert into pipeline_stages(workspace_id,user_id,name,color,sort_order,is_default)
      values (p_workspace, uid, s->>'name', coalesce(s->>'color','#6366f1'), i, i=0) returning id into rid;
    stage_ids := stage_ids || rid; i := i + 1;
  end loop;
  for a in select * from jsonb_array_elements(coalesce(c->'automations','[]'::jsonb)) loop
    insert into automation_workflows(user_id,workspace_id,name,description,trigger_type,trigger_config,actions,is_active)
      values (uid,p_workspace,a->>'name',coalesce(a->>'description','Installed from '||pk.name),a->>'trigger_type',coalesce(a->'trigger_config','{}'::jsonb),coalesce(a->'actions','[]'::jsonb),false) returning id into rid;
    auto_ids := auto_ids || rid;
  end loop;
  for b in select * from jsonb_array_elements(coalesce(c->'broadcasts','[]'::jsonb)) loop
    insert into whatsapp_templates(user_id,workspace_id,template_name,template_language,category,status,body_text)
      values (uid,p_workspace,pk.slug||'_'||(b->>'name'),'en','UTILITY','draft',b->>'body')
      on conflict (user_id,template_name,template_language) do nothing returning id into rid;
    if rid is not null then tpl_ids := tpl_ids || rid; end if; rid := null;
  end loop;
  if jsonb_array_length(coalesce(c->'knowledge','[]'::jsonb)) > 0 then
    insert into knowledge_sources(user_id,workspace_id,business_id,source_type,source_name,status,metadata)
      values (uid,p_workspace,p_business,'manual',pk.name||' Knowledge Base','ready',jsonb_build_object('from_industry_pack',pk.slug)) returning id into src;
    i := 0;
    for k in select * from jsonb_array_elements(c->'knowledge') loop
      insert into knowledge_chunks(source_id,user_id,workspace_id,business_id,chunk_index,content,page_title)
        values (src,uid,p_workspace,p_business,i,'# '||(k->>'title')||E'\n\n'||(k->>'content'),k->>'title');
      i := i + 1;
    end loop;
  end if;
  insert into workspace_industry_packs(workspace_id,pack_id,business_id,installed_by,status,install_log)
    values (p_workspace,pk.id,p_business,uid,'installed',jsonb_build_object('pipeline_stage_ids',to_jsonb(stage_ids),'automation_ids',to_jsonb(auto_ids),'template_ids',to_jsonb(tpl_ids),'knowledge_source_id',src,'widgets',coalesce(c->'widgets','[]'::jsonb)))
    returning id into inst;
  update industry_packs set install_count = coalesce(install_count,0)+1 where id = pk.id;
  return jsonb_build_object('ok',true,'install_id',inst,'summary',jsonb_build_object(
    'pipeline_stages',coalesce(array_length(stage_ids,1),0),'automations',coalesce(array_length(auto_ids,1),0),
    'broadcast_templates',coalesce(array_length(tpl_ids,1),0),'knowledge_entries',jsonb_array_length(coalesce(c->'knowledge','[]'::jsonb)),
    'widgets',jsonb_array_length(coalesce(c->'widgets','[]'::jsonb))));
end $$;
revoke all on function public.install_industry_pack(text,uuid,uuid) from public, anon;
grant execute on function public.install_industry_pack(text,uuid,uuid) to authenticated;

-- Live numbers behind the pack widgets.
create or replace function public.industry_pack_metrics(p_workspace uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not _can_manage_workspace(auth.uid(), p_workspace) then return null; end if;
  return jsonb_build_object(
    'leads_total',(select count(*) from leads where workspace_id=p_workspace),
    'leads_7d',(select count(*) from leads where workspace_id=p_workspace and created_at > now()-interval '7 days'),
    'threads_total',(select count(*) from conversation_threads where workspace_id=p_workspace),
    'threads_7d',(select count(*) from conversation_threads where workspace_id=p_workspace and created_at > now()-interval '7 days'));
end $$;
revoke all on function public.industry_pack_metrics(uuid) from public, anon;
grant execute on function public.industry_pack_metrics(uuid) to authenticated;
