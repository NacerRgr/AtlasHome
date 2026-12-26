begin;
select id as admin from auth.users where email='admin@example.com' \gset
select id as agent from auth.users where email='alice@example.com' \gset
set local request.jwt.claim.sub = :'agent';
set local role authenticated;
do $$ begin
  assert not has_function_privilege('anon','public.support_analytics(integer)','execute');
  begin
    perform public.support_analytics();
    raise exception 'Agent access permitted';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set local request.jwt.claim.sub = :'admin';
insert into public.customers(whatsapp_id,display_name) values ('12025550177','Test') returning id as customer \gset
insert into public.conversations(customer_id,state) values (:'customer','RESOLVED') returning id as thread \gset
insert into public.messages(conversation_id,provider_id,sender,body,created_at) values
(:'thread','demo-other','customer','Demo',now()-interval '10 minutes'),
(:'thread','wamid.old','agent','Older',now()-interval '9 days'),
(:'thread','wamid.a','customer','Hi',now()-interval '5 minutes'),
(:'thread','wamid.b','customer','Hi again',now()-interval '4 minutes'),
(:'thread','wamid.c','ai','Hello',now()-interval '3 minutes'),
(:'thread','wamid.d','agent','Follow-up',now()-interval '2 minutes'),
(:'thread','wamid.e','customer','Unanswered',now()-interval '1 minute');
set local role authenticated;
do $$ declare report jsonb := public.support_analytics(7);
begin
  assert report->>'received'='3' and report->>'seconds'='120', report::text;
  assert report->>'total'='1' and report->>'resolved'='1' and report->>'waiting'='0';
  assert report->>'agent'='1' and report->>'ai'='1';
  assert jsonb_array_length(report->'daily')=7;
  assert (select sum((d->>'received')::int) from jsonb_array_elements(report->'daily') d)=3;
  assert public.support_analytics(30)->>'agent'='2';
end $$;
rollback;
\echo 'Analytics time ranges, response time, counts and admin access passed.'
