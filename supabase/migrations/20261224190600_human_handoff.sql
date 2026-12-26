-- Process requests during ingestion, even if a newer text is in the same batch.
alter table public.conversations
  add column handoff_source uuid,
  add column ai_resumed_at timestamptz;

create function public.reset_handoff() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.state <> 'WAITING_FOR_AGENT' then new.handoff_source := null; end if;
  if old.state in ('WAITING_FOR_AGENT','HUMAN_ACTIVE') and new.state = 'AI_ACTIVE' then
    new.ai_resumed_at := clock_timestamp();
  end if;
  return new;
end $$;
create trigger reset_handoff before update of state on public.conversations
  for each row execute function public.reset_handoff();

create function public.detect_handoff() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  thread public.conversations%rowtype;
  phrase text := lower(regexp_replace(btrim(new.body), '[[:space:]]+', ' ', 'g'));
begin
  if phrase ~ $negative$don't|do not|no need|ne veux pas|pas besoin|لا أريد|لا اريد$negative$
     or not (
       phrase ~ $short$^(please |un |une )?(agent|human|human agent|live agent|real person|conseiller|conseillère|humain|موظف|مستشار|إنسان)( please| svp| من فضلك)?[.!?؟ ]*$short$
       or phrase ~ $english$\m(speak|talk|chat|connect|transfer|switch|want|need|get|request|reach|contact)\M.{0,48}\m(agent|human|person|someone|representative)\M$english$
       or phrase ~ $french$\m(parler|discuter|contacter|joindre|voir|transférer|veux|voudrais|souhaite)\M.{0,48}\m(agent|conseiller|conseillère|humain|humaine|personne|quelqu'un|quelqu’un)\M$french$
       or phrase ~ $arabic$(أريد|اريد|أرغب|بغيت|التحدث|التواصل|حولني|تكلم|أتكلم|ممكن).{0,40}(موظف|مستشار|إنسان|انسان|شخص حقيقي|الدعم البشري)$arabic$
     )
  then return new; end if;

  select * into strict thread from public.conversations where id=new.conversation_id for update;
  if thread.state in ('NEW','AI_ACTIVE') and
     (thread.ai_resumed_at is null or new.created_at > thread.ai_resumed_at) then
    update public.conversations set state='WAITING_FOR_AGENT', version=version+1,
      handoff_source=new.id where id=thread.id;
    insert into public.conversation_events(conversation_id,version,from_state,to_state)
      values(thread.id,thread.version+1,thread.state,'WAITING_FOR_AGENT');
  end if;
  return new;
end $$;
create trigger detect_handoff after insert on public.messages
  for each row when (new.sender='customer' and new.provider_id like 'wamid.%')
  execute function public.detect_handoff();

-- A queue acknowledgement is the only automated reply allowed while waiting.
create function public.reserve_handoff_notice(
  source_id uuid, expected_version bigint, phone_id text, reply text
) returns text language plpgsql security invoker set search_path = '' as $$
declare recipient text;
begin
  select u.whatsapp_id into strict recipient
    from public.conversations c join public.customers u on u.id=c.customer_id
    join public.messages m on m.conversation_id=c.id and m.id=c.handoff_source
    join public.whatsapp_inbox i on i.provider_id=m.provider_id
    where c.state='WAITING_FOR_AGENT' and c.version=expected_version and m.id=source_id
      and m.sender='customer' and i.event_type='message' and i.processed_at is not null
      and i.phone_id=reserve_handoff_notice.phone_id and i.payload->>'from'=u.whatsapp_id
      and to_timestamp((i.payload->>'timestamp')::double precision) between now()-interval '23 hours 59 minutes' and now()
    for update of c;
  insert into public.whatsapp_replies(inbound_id,body) values(source_id,reply);
  return recipient;
end $$;

-- Reply once to each customer turn. Keep a pending reservation on uncertain delivery.
create table public.agent_replies (
  inbound_id uuid primary key references public.messages,
  actor_id uuid not null references auth.users,
  body text not null check(length(btrim(body)) between 1 and 4096),
  reserved_at timestamptz not null default clock_timestamp(),
  outbound_id uuid unique references public.messages
);
alter table public.agent_replies enable row level security;
revoke all on public.agent_replies from public, anon, authenticated;
grant select,insert,update on public.agent_replies to service_role;
grant select on public.staff to service_role;

create function public.reserve_agent_reply(
  source_id uuid, expected_version bigint, phone_id text, reply text, agent_id uuid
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
  insert into public.agent_replies(inbound_id,actor_id,body) values(source_id,agent_id,reply);
  return recipient;
end $$;

create function public.record_agent_reply(source_id uuid, meta_id text)
returns void language plpgsql security invoker set search_path = '' as $$
declare draft public.agent_replies%rowtype; saved uuid;
begin
  select * into strict draft from public.agent_replies where inbound_id=source_id for update;
  if draft.outbound_id is not null then
    if exists(select from public.messages where id=draft.outbound_id and provider_id=meta_id) then return; end if;
    raise exception 'Conflicting receipt';
  end if;
  if meta_id is null or meta_id not like 'wamid.%' then raise exception 'Invalid receipt'; end if;
  insert into public.messages(conversation_id,provider_id,sender,body,created_at)
    select conversation_id,meta_id,'agent',draft.body,draft.reserved_at
    from public.messages where id=source_id returning id into saved;
  update public.agent_replies set outbound_id=saved where inbound_id=source_id;
end $$;

create function public.reject_paused_backlog() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if exists(select from public.messages m join public.conversations c on c.id=m.conversation_id
      where m.id=new.inbound_id and m.created_at<=c.ai_resumed_at) then
    raise exception 'Message predates AI resume';
  end if;
  return new;
end $$;
create trigger reject_paused_backlog before insert on public.whatsapp_replies
  for each row execute function public.reject_paused_backlog();

revoke all on function public.reset_handoff(),public.detect_handoff(),public.reject_paused_backlog(),
  public.reserve_handoff_notice(uuid,bigint,text,text),public.reserve_agent_reply(uuid,bigint,text,text,uuid),
  public.record_agent_reply(uuid,text) from public,anon,authenticated;
grant execute on function public.reserve_handoff_notice(uuid,bigint,text,text),
  public.reserve_agent_reply(uuid,bigint,text,text,uuid),public.record_agent_reply(uuid,text) to service_role;
