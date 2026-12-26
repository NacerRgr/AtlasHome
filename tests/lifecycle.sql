begin;
select id as alice from auth.users where email='alice@example.com' \gset
select id as bob from auth.users where email='bob@example.com' \gset
select id as admin from auth.users where email='admin@example.com' \gset
insert into public.customers(whatsapp_id,display_name) values ('12025550183','Lifecycle') returning id as customer \gset
insert into public.conversations(customer_id,state) values (:'customer','WAITING_FOR_AGENT') returning id as thread \gset
set local test.thread = :'thread';
set local role authenticated;
set local request.jwt.claim.sub = :'alice';
select public.transition_conversation(:'thread',0,'HUMAN_ACTIVE');
select public.transition_conversation(:'thread',1,'WAITING_FOR_AGENT');
do $$ begin
  assert exists(select from public.conversations where id=current_setting('test.thread')::uuid
    and state='WAITING_FOR_AGENT' and assignee is null);
end $$;
set local request.jwt.claim.sub = :'bob';
select public.transition_conversation(:'thread',2,'HUMAN_ACTIVE');
select public.transition_conversation(:'thread',3,'RESOLVED');
do $$ begin
  assert not exists(select from public.conversations where id=current_setting('test.thread')::uuid);
  begin
    perform public.transition_conversation(current_setting('test.thread')::uuid,4,'CLOSED');
    raise exception 'Agent archived chat';
  exception when insufficient_privilege then null; end;
end $$;

set local role service_role;
select public.accept_whatsapp_events('[{"event_type":"message","phone_id":"123","payload":{"id":"wamid.reopen","from":"12025550183","type":"text","text":{"body":"Still need help"}}}]');
select public.process_whatsapp_text();
do $$ begin
  assert exists(select from public.conversations where id=current_setting('test.thread')::uuid
    and state='WAITING_FOR_AGENT' and version=5 and assignee is null);
end $$;

set local role authenticated;
set local request.jwt.claim.sub = :'admin';
select public.transition_conversation(:'thread',5,'HUMAN_ACTIVE');
select public.transition_conversation(:'thread',6,'RESOLVED');
select public.transition_conversation(:'thread',7,'CLOSED');
set local role service_role;
select public.accept_whatsapp_events('[{"event_type":"message","phone_id":"123","payload":{"id":"wamid.afterclose","from":"12025550183","type":"text","text":{"body":"Another order"}}}]');
select public.process_whatsapp_text();
do $$ declare original uuid := current_setting('test.thread')::uuid;
begin
  assert exists(select from public.messages m join public.conversations c on c.id=m.conversation_id
    where m.provider_id='wamid.reopen' and c.id=original and c.state='CLOSED');
  assert exists(select from public.messages m join public.conversations c on c.id=m.conversation_id
    where m.provider_id='wamid.afterclose' and c.id<>original and c.state='NEW');
  assert (select count(*)=8 from public.conversation_events where conversation_id=original);
end $$;
rollback;
\echo 'Queue return, reassignment, resolution, reopen, admin closure and fresh conversation passed.'
