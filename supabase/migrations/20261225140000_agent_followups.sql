-- Keep old receipts and the CLI compatible. Dashboard sends have their own UUID.
alter table public.agent_replies add column request_id uuid;
update public.agent_replies set request_id=inbound_id;
alter table public.agent_replies drop constraint agent_replies_pkey,
  add primary key (request_id);
create index agent_replies_inbound on public.agent_replies(inbound_id);

drop function public.reserve_agent_reply(uuid,bigint,text,text,uuid);
drop function public.record_agent_reply(uuid,text);

create function public.reserve_agent_reply(
  source_id uuid, expected_version bigint, phone_id text, reply text, agent_id uuid, request_id uuid default null
) returns text language plpgsql security invoker set search_path = '' as $$
declare recipient text;
begin
  select u.whatsapp_id into strict recipient
    from public.conversations c join public.customers u on u.id=c.customer_id
    join public.staff s on s.user_id=c.assignee
    join public.messages m on m.conversation_id=c.id
    join public.whatsapp_inbox i on i.provider_id=m.provider_id
    where c.state='HUMAN_ACTIVE' and c.version=expected_version and c.assignee=agent_id
      and m.id=source_id and m.sender='customer' and i.event_type='message' and i.processed_at is not null
      and i.phone_id=reserve_agent_reply.phone_id and i.payload->>'from'=u.whatsapp_id
      and to_timestamp((i.payload->>'timestamp')::double precision) between now()-interval '23 hours 59 minutes' and now()
      and not exists (select from public.messages n where n.conversation_id=c.id
        and n.sender='customer' and n.id<>m.id and n.created_at>=m.created_at)
      and not exists (select from public.whatsapp_inbox p where p.event_type='message'
        and p.processed_at is null and p.payload->>'from'=u.whatsapp_id)
    for update of c;
  insert into public.agent_replies(request_id,inbound_id,actor_id,body)
    values(coalesce(request_id,source_id),source_id,agent_id,reply);
  return recipient;
end $$;

create function public.record_agent_reply(source_id uuid, meta_id text, request_id uuid default null)
returns void language plpgsql security invoker set search_path = '' as $$
declare draft public.agent_replies%rowtype; saved uuid;
begin
  select * into strict draft from public.agent_replies r
    where r.request_id=coalesce(record_agent_reply.request_id,source_id) and r.inbound_id=source_id for update;
  if draft.outbound_id is not null then
    if exists(select from public.messages where id=draft.outbound_id and provider_id=meta_id) then return; end if;
    raise exception 'Conflicting receipt';
  end if;
  if meta_id is null or meta_id not like 'wamid.%' then raise exception 'Invalid receipt'; end if;
  insert into public.messages(conversation_id,provider_id,sender,body,created_at)
    select conversation_id,meta_id,'agent',draft.body,draft.reserved_at
    from public.messages where id=source_id returning id into saved;
  update public.agent_replies set outbound_id=saved where agent_replies.request_id=draft.request_id;
end $$;

revoke all on function public.reserve_agent_reply(uuid,bigint,text,text,uuid,uuid),
  public.record_agent_reply(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.reserve_agent_reply(uuid,bigint,text,text,uuid,uuid),
  public.record_agent_reply(uuid,text,uuid) to service_role;
