begin;
grant usage on schema extensions to service_role;
do $$ begin
  assert not has_table_privilege('authenticated','public.products','update');
  assert not has_table_privilege('authenticated','public.policy_chunks','insert');
  assert not has_table_privilege('anon','public.products','insert');
end $$;
set local role service_role;
do $$
declare v extensions.vector := array_fill(1::real,array[1024])::extensions.vector;
begin
  insert into public.products(sku,name,price_mad,quantity) values('TEST','Test cup',11,0);
  update public.products set price_mad=15, quantity=2 where sku='TEST' and revision=1;
  update public.products set price_mad=99 where sku='TEST' and revision=1;
  assert not found;
  assert exists(select from public.products where sku='TEST' and revision=2 and quantity=2 and price_mad=15);
  insert into public.products(sku,name,price_mad,quantity)
    select 'TEST-'||i,'Cup',1,1 from generate_series(1,21) i;
  begin
    insert into public.products(sku,name,price_mad,quantity) values('FULL','Test',1,1);
    raise exception 'Catalog overflow';
  exception when sqlstate 'P0025' then null; end;
  update public.products set active=false where sku='TEST';
  assert not exists(select from public.products where sku='TEST' and active);
  update public.products set active=true where sku='TEST';
  insert into public.policy_chunks(source_id,lang,topic,facts,model,embedding,question)
    values('AH-99','en','FAQ',array['Open daily'],'test',v,'Hours?');
  update public.policy_chunks set active=false where source_id='AH-99';
  assert not exists(select from public.search_policies(v,'en','test'));
  update public.policy_chunks set active=true,facts=array['Open weekdays'] where source_id='AH-99' and revision=2;
  assert (select facts[1]='Open weekdays' from public.search_policies(v,'en','test'));
end $$;
rollback;
\echo 'Store permissions, concurrent edits, archive, restore, limits and FAQ search passed.'
