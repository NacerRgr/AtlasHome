grant select, insert on public.customers, public.messages, public.conversation_events to service_role;
grant select, insert, update on public.conversations to service_role;
grant update (processed_at) on public.whatsapp_inbox to service_role;

create function public.process_whatsapp_text() returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  item public.whatsapp_inbox%rowtype;
  customer uuid;
  thread public.conversations%rowtype;
  handled integer := 0;
begin
  -- One short batch at a time keeps overlapping n8n runs in inbox order.
  if not pg_try_advisory_xact_lock(826418) then return 0; end if;
  for item in
    select * from public.whatsapp_inbox
    where processed_at is null and event_type = 'message'
      and payload->>'type' = 'text'
      and jsonb_typeof(payload->'text'->'body') = 'string'
      and btrim(payload #>> '{text,body}') <> ''
      and coalesce(payload->>'from', '') <> ''
    order by id limit 50 for update
  loop
    insert into public.customers(whatsapp_id, display_name)
      values (item.payload->>'from', 'WhatsApp customer')
      on conflict (whatsapp_id) do nothing;
    select id into strict customer from public.customers where whatsapp_id = item.payload->>'from';

    select * into thread from public.conversations
      where customer_id = customer and state <> 'CLOSED' for update;
    if not found then
      insert into public.conversations(customer_id) values (customer) returning * into thread;
    end if;

    insert into public.messages(conversation_id, provider_id, sender, body, created_at)
      values (thread.id, item.provider_id, 'customer', item.payload #>> '{text,body}', item.received_at);

    if thread.state = 'RESOLVED' then
      update public.conversations set state = 'WAITING_FOR_AGENT', version = version + 1
        where id = thread.id;
      insert into public.conversation_events(conversation_id, version, from_state, to_state)
        values (thread.id, thread.version + 1, 'RESOLVED', 'WAITING_FOR_AGENT');
    end if;
    update public.whatsapp_inbox set processed_at = clock_timestamp() where id = item.id;
    handled := handled + 1;
  end loop;
  return handled;
end
$$;
revoke all on function public.process_whatsapp_text() from public, anon, authenticated;
grant execute on function public.process_whatsapp_text() to service_role;
