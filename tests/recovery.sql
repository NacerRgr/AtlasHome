begin;
select id as actor from auth.users where email='alice@example.com' \gset
set local request.jwt.claim.sub = :'actor';
set local role service_role;
do $$
declare
  sample jsonb := '{"phone_id":"123","event_type":"message","payload":{"id":"wamid.recovery","from":"12025550180","type":"text","text":{"body":"Bonjour"}}}';
  source uuid;
  thread uuid;
begin
  assert not has_function_privilege('authenticated','public.queue_ai_failure(uuid,bigint)','execute');
  assert not has_function_privilege('anon','public.queue_ai_failure(uuid,bigint)','execute');
  perform public.accept_whatsapp_events(jsonb_build_array(sample));
  perform public.process_whatsapp_text();
  select id,conversation_id into strict source,thread from public.messages where provider_id='wamid.recovery';
  assert not public.queue_ai_failure(source,1);
  -- now() is fixed inside this transaction. Model a later callback explicitly.
  insert into public.whatsapp_inbox(phone_id,provider_id,event_type,payload,received_at)
    values('123','wamid.newer','message',jsonb_set(sample->'payload','{id}','"wamid.newer"'),clock_timestamp());
  assert not public.queue_ai_failure(source,0);
  perform public.process_whatsapp_text();
  assert not public.queue_ai_failure(source,0);
  select id into strict source from public.messages where provider_id='wamid.newer';
  assert public.queue_ai_failure(source,0);
  assert not public.queue_ai_failure(source,0);
  assert exists(select from public.conversations where id=thread and state='WAITING_FOR_AGENT' and handoff_source is null);
  assert (select count(*)=1 from public.conversation_events where conversation_id=thread);
  set local role authenticated;
  perform public.transition_conversation(thread,1,'HUMAN_ACTIVE');
  set local role service_role;
  assert not public.queue_ai_failure(source,2);
  assert not exists(select from public.whatsapp_replies where inbound_id=source);
end $$;
rollback;
\echo 'AI failure handoff, replay, permissions, stale message and takeover checks passed.'
