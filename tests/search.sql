begin;
do $$ begin
  assert not has_table_privilege('authenticated','public.policy_chunks','select');
  assert not has_function_privilege('anon','public.search_policies(extensions.vector,text,text)','execute');
  assert not has_function_privilege('authenticated','public.search_policies(extensions.vector,text,text)','execute');
end $$;
grant usage on schema extensions to service_role;
set local role service_role;
do $$
declare
  a extensions.vector := array_fill(1::real,array[1024])::extensions.vector;
  b extensions.vector := array_fill(-1::real,array[1024])::extensions.vector;
begin
  insert into public.policy_chunks values
    ('AH-01','en','DELIVERY',array['delivery'],'fixture',a),
    ('AH-02','en','RETURNS',array['returns'],'fixture',b);
  assert (select topic='RETURNS' and similarity>0.99 from public.search_policies(b,'en','fixture') limit 1);
  assert not exists(select from public.search_policies(a,'fr','fixture'));
  assert not exists(select from public.search_policies(a,'en','wrong'));
end $$;
rollback;
\echo 'Private pgvector search, ordering, model and language filters passed.'
