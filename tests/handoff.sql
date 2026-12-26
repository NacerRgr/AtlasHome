begin;
select id as actor from auth.users where email='alice@example.com' \gset
set local request.jwt.claim.sub = :'actor';
set local role service_role;
do $$
declare
  thread uuid;
  source uuid;
  first_send uuid := gen_random_uuid();
  second_send uuid := gen_random_uuid();
  actor uuid := current_setting('request.jwt.claim.sub')::uuid;
  phone text := '12025550109';
  sample jsonb := jsonb_build_object('phone_id','123','event_type','message','payload',jsonb_build_object(
    'id','wamid.handoff','from',phone,'type','text','timestamp',floor(extract(epoch from now())),
    'text',jsonb_build_object('body','Can I speak to a human?')));
begin
  assert not has_function_privilege('authenticated','public.reserve_agent_reply(uuid,bigint,text,text,uuid,uuid)','execute');
  assert not has_function_privilege('anon','public.reserve_handoff_notice(uuid,bigint,text,text)','execute');
  perform public.accept_whatsapp_events(jsonb_build_array(sample));
  perform public.process_whatsapp_text();
  select id,conversation_id into strict source,thread from public.messages where provider_id='wamid.handoff';
  assert exists(select from public.conversations where id=thread and state='WAITING_FOR_AGENT' and version=1 and handoff_source=source);
  assert public.reserve_handoff_notice(source,1,'123','Queued')=phone;
  perform public.record_whatsapp_reply(source,'wamid.notice');
  begin
    perform public.reserve_handoff_notice(source,1,'123','Again');
    raise exception 'Duplicate notice permitted';
  exception when unique_violation then null; end;
  begin
    perform public.reserve_whatsapp_reply(source,0,'123','Stale AI');
    raise exception 'AI not paused';
  exception when raise_exception then
    if sqlerrm <> 'Conversation paused or changed' then raise; end if;
  end;

  set local role authenticated;
  assert public.transition_conversation(thread,1,'HUMAN_ACTIVE')=2;
  set local role service_role;
  begin
    perform public.reserve_agent_reply(source,2,'123','Wrong user',gen_random_uuid());
    raise exception 'Non-owner permitted';
  exception when no_data_found then null; end;
  assert public.reserve_agent_reply(source,2,'123','Hello from Alice',actor)=phone;
  perform public.record_agent_reply(source,'wamid.agent');
  perform public.record_agent_reply(source,'wamid.agent');
  assert (select count(*)=1 from public.messages where conversation_id=thread and sender='agent');
  assert public.reserve_agent_reply(source,2,'123','Follow-up',actor,first_send)=phone;
  begin
    perform public.reserve_agent_reply(source,2,'123','Duplicate',actor,first_send);
    raise exception 'Duplicate request accepted';
  exception when unique_violation then null; end;
  perform public.record_agent_reply(source,'wamid.first',first_send);
  perform public.record_agent_reply(source,'wamid.first',first_send);
  assert public.reserve_agent_reply(source,2,'123','Follow-up',actor,second_send)=phone;
  perform public.record_agent_reply(source,'wamid.second',second_send);
  assert (select count(*)=3 from public.messages where conversation_id=thread and sender='agent');
  assert (select count(distinct outbound_id)=3 from public.agent_replies where inbound_id=source);
  perform public.accept_whatsapp_events(jsonb_build_array(jsonb_set(sample,'{payload,id}','"wamid.backlog"')));
  perform public.process_whatsapp_text();
  select id into strict source from public.messages where provider_id='wamid.backlog';
  assert exists(select from public.conversations where id=thread and state='HUMAN_ACTIVE' and version=2);
  set local role authenticated;
  assert public.transition_conversation(thread,2,'AI_ACTIVE')=3;
  set local role service_role;
  begin
    insert into public.whatsapp_replies(inbound_id,body) values(source,'Old message');
    raise exception 'Old message permitted';
  exception when raise_exception then
    if sqlerrm <> 'Message predates AI resume' then raise; end if;
  end;
  -- Use a fresh timestamp because now() stays fixed in this test transaction.
  insert into public.whatsapp_inbox(phone_id,provider_id,event_type,payload,received_at)
    values('123','wamid.fresh','message', (sample->'payload') || '{"id":"wamid.fresh","text":{"body":"Bonjour"}}',clock_timestamp());
  perform public.process_whatsapp_text();
  select id into strict source from public.messages where provider_id='wamid.fresh';
  assert public.reserve_whatsapp_reply(source,3,'123','Welcome back')=phone;
  assert (select count(*)=3 from public.conversation_events where conversation_id=thread);
  insert into public.messages(conversation_id,provider_id,sender,body,created_at)
    values(thread,'wamid.no','customer','I do not want a human',clock_timestamp());
  assert exists(select from public.conversations where id=thread and state='AI_ACTIVE');
  insert into public.messages(conversation_id,provider_id,sender,body,created_at)
    values(thread,'wamid.fr','customer','Je veux parler à un conseiller',clock_timestamp());
  assert exists(select from public.conversations where id=thread and state='WAITING_FOR_AGENT');
  set local role authenticated;
  perform public.transition_conversation(thread,4,'AI_ACTIVE');
  set local role service_role;
  insert into public.messages(conversation_id,provider_id,sender,body,created_at)
    values(thread,'wamid.ar','customer','أريد التحدث مع موظف',clock_timestamp());
  assert exists(select from public.conversations where id=thread and state='WAITING_FOR_AGENT');
end $$;
rollback;
\echo 'Queue, notices, agent isolation, pause, backlog protection and multilingual requests passed.'
