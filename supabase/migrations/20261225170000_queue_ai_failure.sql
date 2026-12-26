-- A stale model result must never undo a takeover, a resume or a newer message.
create function public.queue_ai_failure(source_id uuid, expected_version bigint)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  thread public.conversations%rowtype;
begin
  select c.* into thread from public.conversations c
    join public.messages m on m.conversation_id=c.id
    where m.id=source_id and m.sender='customer' and m.provider_id like 'wamid.%'
      and c.state in ('NEW','AI_ACTIVE') and c.version=expected_version
      and (c.ai_resumed_at is null or m.created_at>c.ai_resumed_at)
    for update of c;
  if not found then return false; end if;
  if exists(select from public.whatsapp_replies where inbound_id=source_id)
    or exists(select from public.messages n join public.messages m on m.id=source_id
      where n.conversation_id=thread.id and (n.created_at,n.id)>(m.created_at,m.id))
    or exists(select from public.whatsapp_inbox i join public.customers u on u.id=thread.customer_id
      where i.event_type='message' and i.processed_at is null and i.payload->>'from'=u.whatsapp_id)
    then return false;
  end if;
  -- No handoff_source: outage recovery must not initiate an outbound notice.
  update public.conversations set state='WAITING_FOR_AGENT',version=version+1,handoff_source=null
    where id=thread.id;
  insert into public.conversation_events(conversation_id,version,from_state,to_state)
    values(thread.id,thread.version+1,thread.state,'WAITING_FOR_AGENT');
  return true;
end $$;
revoke all on function public.queue_ai_failure(uuid,bigint) from public,anon,authenticated;
grant execute on function public.queue_ai_failure(uuid,bigint) to service_role;
