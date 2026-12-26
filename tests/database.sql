-- Run only against the disposable database created by database.sh.
select id as admin from auth.users where email = 'admin@example.com' \gset
select id as alice from auth.users where email = 'alice@example.com' \gset
select id as bob from auth.users where email = 'bob@example.com' \gset
select id as outsider from auth.users where email = 'outsider@example.com' \gset
\set thread '20000000-0000-4000-8000-000000000001'
insert into public.staff values (:'admin', 'admin');

create function pg_temp.expect_denied(statement text) returns void language plpgsql as $$
begin
  execute statement;
  raise exception 'Unexpected access: %', statement;
exception when insufficient_privilege then return;
end
$$;

set role anon;
select pg_temp.expect_denied('select public.accept_whatsapp_events(''[]'')');
select pg_temp.expect_denied('select * from public.messages');
set role authenticated;
select pg_temp.expect_denied('select * from public.whatsapp_inbox');
select pg_temp.expect_denied('select public.accept_whatsapp_events(''[]'')');
set request.jwt.claim.sub = :'outsider';
do $$ begin
  assert (select count(*) from public.messages) = 0;
  assert (select count(*) from public.conversations) = 0;
  assert (select count(*) from public.products) = 0;
end $$;
select pg_temp.expect_denied('insert into public.staff values (auth.uid(), ''admin'')');

set request.jwt.claim.sub = :'admin';
select public.set_staff_role(:'alice', 'agent');
select public.set_staff_role(:'bob', 'agent');
do $$ begin
  assert (select count(*) from public.messages) = 2;
  assert (select count(*) from public.products) = 3;
end $$;

set request.jwt.claim.sub = :'alice';
select pg_temp.expect_denied('select public.set_staff_role(auth.uid(), ''admin'')');
select pg_temp.expect_denied('select * from public.orders');
select pg_temp.expect_denied('update public.conversations set state = ''CLOSED''');
do $$ begin
  assert (select count(*) from public.messages) = 1;
  assert (select count(*) from public.staff) = 1;
end $$;
select public.transition_conversation(:'thread', 0, 'HUMAN_ACTIVE');
set request.jwt.claim.sub = :'bob';
do $$ begin
  assert (select count(*) from public.messages) = 0;
  assert (select count(*) from public.conversation_events) = 0;
end $$;
select pg_temp.expect_denied(format(
  'select public.transition_conversation(%L, 1, ''AI_ACTIVE'')', :'thread'));
set request.jwt.claim.sub = :'alice';
do $$
declare thread uuid := (select id from public.conversations);
begin
  begin
    perform public.transition_conversation(thread, 0, 'AI_ACTIVE');
    raise exception 'Accepted stale version';
  exception when raise_exception then
    if sqlerrm <> 'Conversation changed. Refresh before retrying.' then raise; end if;
  end;
  begin
    perform public.transition_conversation(thread, 1, 'CLOSED');
    raise exception 'Accepted invalid state';
  exception when raise_exception then
    if sqlerrm <> 'Invalid staff transition' then raise; end if;
  end;
end $$;
select public.transition_conversation(:'thread', 1, 'AI_ACTIVE');
set request.jwt.claim.sub = :'admin';
select public.transition_conversation(:'thread', 2, 'WAITING_FOR_AGENT');
\echo 'Role restrictions, handoff, resume and stale actions passed.'
reset role;
set role service_role;
do $$
declare batch jsonb := '[
  {"phone_id":"123","event_type":"message","payload":{"id":"m1","from":"12025550101"}},
  {"phone_id":"123","event_type":"status","payload":{"id":"m2","status":"sent"}},
  {"phone_id":"123","event_type":"status","payload":{"id":"m2","status":"delivered"}}
]';
begin
  perform public.accept_whatsapp_events(batch);
  perform public.accept_whatsapp_events(batch);
  assert (select count(*) from public.whatsapp_inbox) = 3;
end $$;
\echo 'WhatsApp replay and delivery receipts passed.'
