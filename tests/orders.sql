begin;
do $$
declare
  source uuid;
  owner_id uuid;
  n integer;
begin
  assert not has_function_privilege('authenticated','public.lookup_whatsapp_order(uuid,text)','execute');
  assert not has_function_privilege('anon','public.lookup_whatsapp_order(uuid,text)','execute');
  assert has_function_privilege('service_role','public.lookup_whatsapp_order(uuid,text)','execute');
  select customer_id into owner_id from public.orders where reference = 'AT-1043';
  for n in 1..6 loop
    perform public.accept_whatsapp_events(jsonb_build_array(jsonb_build_object(
      'phone_id','123','event_type','message','payload',jsonb_build_object(
        'id','wamid.testorder'||n,'from','12025550102','type','text',
        'timestamp',floor(extract(epoch from now())),
        'text',jsonb_build_object('body',case n
          when 2 then 'AT-1042 my phone is 12025550101'
          when 3 then 'AT-9999'
          when 4 then 'AT-1042 AT-1043'
          else 'Suivi at-1043' end)))));
    perform public.process_whatsapp_text();
    select id into strict source from public.messages where provider_id = 'wamid.testorder'||n;
    set local role service_role;
    if n in (1,5) then
      assert (select status='processing' and tracking_code is null from public.lookup_whatsapp_order(source,'123'));
    else
      assert not exists(select from public.lookup_whatsapp_order(source,'123'));
    end if;
    assert not exists(select from public.lookup_whatsapp_order(source,'999'));
    reset role;
    if n=1 then
      update public.orders set checkout_phone='12025550101' where reference='AT-1043';
      assert not exists(select from public.lookup_whatsapp_order(source,'123'));
      update public.orders set checkout_phone='12025550102',status='shipped',tracking_code='DEMO-42' where reference='AT-1043';
      assert (select tracking_code='DEMO-42' from public.lookup_whatsapp_order(source,'123'));
      update public.orders set customer_id=(select customer_id from public.orders where reference='AT-1042') where reference='AT-1043';
      assert not exists(select from public.lookup_whatsapp_order(source,'123'));
      update public.orders set customer_id=owner_id,status='processing' where reference='AT-1043';
      update public.whatsapp_inbox set payload=jsonb_set(payload,'{from}','"12025550101"') where provider_id='wamid.testorder1';
      assert not exists(select from public.lookup_whatsapp_order(source,'123'));
    end if;
  end loop;
end $$;
rollback;
\echo 'Order ownership, checkout phone, inbox sender, tracking, attempts and grants passed.'
