-- Only a previously authenticated and processed Meta message can initiate a lookup.
grant select on public.orders to service_role;

create function public.lookup_whatsapp_order(source_id uuid, phone_id text)
returns table(status text, tracking_code text)
language sql stable security invoker set search_path = '' as $$
  with verified as (
    select c.customer_id, u.whatsapp_id,
      upper(substring(m.body from '(?i)\mAT-[0-9]{4,10}\M')) as ref
    from public.messages m
    join public.conversations c on c.id = m.conversation_id
    join public.customers u on u.id = c.customer_id
    join public.whatsapp_inbox i on i.provider_id = m.provider_id
    where m.id = source_id and m.sender = 'customer'
      and c.state in ('NEW','AI_ACTIVE')
      and i.phone_id = lookup_whatsapp_order.phone_id
      and i.event_type = 'message' and i.processed_at is not null
      and i.payload->>'type' = 'text' and i.payload->>'from' = u.whatsapp_id
      and i.payload #>> '{text,body}' = m.body
      and regexp_count(m.body, '\mAT-[0-9]{4,10}\M', 1, 'i') = 1
      and i.received_at between now() - interval '24 hours' and now()
      and i.payload->>'timestamp' ~ '^[0-9]{10}$'
      and to_timestamp((i.payload->>'timestamp')::double precision)
          between now() - interval '23 hours 59 minutes' and now()
  )
  select o.status, case when o.status = 'shipped' and o.tracking_code ~ '^[A-Z0-9-]{1,40}$'
                        then o.tracking_code end
  from verified v join public.orders o
    on o.reference = v.ref and o.customer_id = v.customer_id
    and o.checkout_phone = v.whatsapp_id
  where o.status in ('processing','shipped','delivered','cancelled')
    -- Count distinct inbound messages, including misses, across all customer threads.
    and not exists (
      select 1 from public.conversations c
      join public.messages m on m.conversation_id = c.id
      where c.customer_id = v.customer_id and m.sender = 'customer'
        and m.created_at >= now() - interval '15 minutes'
        and m.body ~* '\mAT-[0-9]{4,10}\M'
      offset 5
    )
$$;
revoke all on function public.lookup_whatsapp_order(uuid,text) from public, anon, authenticated;
grant execute on function public.lookup_whatsapp_order(uuid,text) to service_role;
