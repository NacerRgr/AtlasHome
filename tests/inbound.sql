begin;
set local role service_role;
do $$
declare
  assigned uuid;
  batch jsonb := '[
    {"phone_id":"123","event_type":"message","payload":{"id":"a","from":"12025550101","type":"text","text":{"body":"Bonjour"}}},
    {"phone_id":"123","event_type":"message","payload":{"id":"b","from":"12025550103","type":"text","text":{"body":"مرحبا"}}},
    {"phone_id":"123","event_type":"message","payload":{"id":"c","from":"12025550103","type":"text","text":{"body":"Help"}}}
  ]';
begin
  assert not has_function_privilege('authenticated','public.process_whatsapp_text()', 'execute');
  assert not has_function_privilege('anon','public.process_whatsapp_text()', 'execute');
  select assignee into strict assigned from public.conversations where state = 'HUMAN_ACTIVE';
  perform public.accept_whatsapp_events(batch);
  assert public.process_whatsapp_text() = 3;
  perform public.accept_whatsapp_events(batch);
  assert public.process_whatsapp_text() = 0;
  assert (select count(distinct conversation_id) from public.messages where provider_id in ('b','c')) = 1;
  assert exists (select from public.messages m join public.conversations c on c.id = m.conversation_id
    where m.provider_id = 'a' and c.state = 'HUMAN_ACTIVE' and c.assignee = assigned);
  assert (select count(*) from public.whatsapp_inbox where event_type = 'status' and processed_at is null) = 2;
  update public.conversations set state = 'RESOLVED' where state = 'NEW';
  perform public.accept_whatsapp_events(jsonb_build_array(jsonb_set(batch->1,'{payload,id}','"d"')));
  assert public.process_whatsapp_text() = 1;
  assert exists (select from public.conversation_events where from_state = 'RESOLVED' and to_state = 'WAITING_FOR_AGENT');
  begin
    perform public.reserve_whatsapp_reply(id, 4, '123', 'Blocked') from public.messages where provider_id = 'a';
    raise exception 'Allowed during handoff';
  exception when raise_exception then
    if sqlerrm <> 'Conversation paused or changed' then raise; end if;
  end;
  assert not has_function_privilege('authenticated','public.reserve_whatsapp_reply(uuid,bigint,text,text)','execute');
end $$;
do $$
declare
  source uuid;
begin
  perform public.accept_whatsapp_events(jsonb_build_array(jsonb_build_object(
    'phone_id','123','event_type','message','payload',jsonb_build_object(
      'id','wamid.in','from','12025550104','type','text','timestamp',floor(extract(epoch from now())),
      'text',jsonb_build_object('body','Bonjour')))));
  perform public.process_whatsapp_text();
  select id into strict source from public.messages where provider_id = 'wamid.in';
  assert public.reserve_whatsapp_reply(source,0,'123','Bienvenue') = '12025550104';
  begin
    perform public.reserve_whatsapp_reply(source,1,'123','Encore');
    raise exception 'Duplicate accepted';
  exception when unique_violation then null;
  end;
  perform public.record_whatsapp_reply(source,'wamid.out');
  perform public.record_whatsapp_reply(source,'wamid.out');
  assert (select count(*) from public.messages where sender='ai' and body='Bienvenue') = 1;
end $$;
\echo 'Reply reservation, handoff and duplicate protection passed.'
rollback;
\echo 'Inbound text, duplicate replay, agent ownership and reopening passed.'
