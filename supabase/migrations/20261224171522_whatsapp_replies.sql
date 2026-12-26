create table public.whatsapp_replies (
  inbound_id uuid primary key references public.messages,
  body text not null check (length(btrim(body)) between 1 and 4096),
  reserved_at timestamptz not null default now(),
  outbound_id uuid unique references public.messages
);
alter table public.whatsapp_replies enable row level security;
revoke all on public.whatsapp_replies from public, anon, authenticated;
grant select, insert, update on public.whatsapp_replies to service_role;
grant insert on public.conversation_events to service_role;

-- Reserve once before contacting Meta. An uncertain result requires reconciliation.
create function public.reserve_whatsapp_reply(
  source_id uuid, expected_version bigint, phone_id text, reply text
) returns text language plpgsql security invoker set search_path = '' as $$
declare
  thread public.conversations%rowtype;
  recipient text;
begin
  select c.* into strict thread from public.conversations c
    join public.messages m on m.conversation_id = c.id
    where m.id = source_id for update of c;
  if thread.state not in ('NEW','AI_ACTIVE') or thread.version is distinct from expected_version then
    raise exception 'Conversation paused or changed';
  end if;
  select customer.whatsapp_id into strict recipient
    from public.customers customer
    join public.messages m on m.conversation_id = thread.id
    join public.whatsapp_inbox i on i.provider_id = m.provider_id
    where customer.id = thread.customer_id and m.id = source_id and m.sender = 'customer'
      and i.event_type = 'message' and i.phone_id = reserve_whatsapp_reply.phone_id
      and i.payload->>'from' = customer.whatsapp_id and i.processed_at is not null
      and to_timestamp((i.payload->>'timestamp')::double precision) between now() - interval '23 hours 59 minutes' and now()
      and not exists (select from public.messages newer where newer.conversation_id = thread.id
        and newer.id <> source_id and newer.created_at >= m.created_at)
      and not exists (select from public.whatsapp_inbox pending where pending.event_type = 'message'
        and pending.processed_at is null and pending.payload->>'from' = customer.whatsapp_id);
  insert into public.whatsapp_replies(inbound_id, body) values (source_id, reply);
  if thread.state = 'NEW' then
    update public.conversations set state = 'AI_ACTIVE', version = version + 1 where id = thread.id;
    insert into public.conversation_events(conversation_id, version, from_state, to_state)
      values (thread.id, thread.version + 1, 'NEW', 'AI_ACTIVE');
  end if;
  return recipient;
end $$;

create function public.record_whatsapp_reply(source_id uuid, meta_id text)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  draft public.whatsapp_replies%rowtype;
  saved uuid;
begin
  select * into strict draft from public.whatsapp_replies where inbound_id = source_id for update;
  if draft.outbound_id is not null then
    if exists (select from public.messages where id = draft.outbound_id and provider_id = meta_id) then return; end if;
    raise exception 'Reply already recorded';
  end if;
  if meta_id is null or meta_id not like 'wamid.%' then raise exception 'Invalid message ID'; end if;
  insert into public.messages(conversation_id, provider_id, sender, body, created_at)
    select conversation_id, meta_id, 'ai', draft.body, draft.reserved_at
    from public.messages where id = source_id returning id into saved;
  update public.whatsapp_replies set outbound_id = saved where inbound_id = source_id;
end $$;

revoke all on function public.reserve_whatsapp_reply(uuid,bigint,text,text),
  public.record_whatsapp_reply(uuid,text) from public, anon, authenticated;
grant execute on function public.reserve_whatsapp_reply(uuid,bigint,text,text),
  public.record_whatsapp_reply(uuid,text) to service_role;
