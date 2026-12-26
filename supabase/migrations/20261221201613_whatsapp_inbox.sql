begin;
create table public.whatsapp_inbox (
  id bigint generated always as identity primary key,
  phone_id text not null,
  provider_id text not null,
  event_type text not null check (event_type in ('message', 'status')),
  delivery_status text not null default '',
  payload jsonb not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (phone_id, provider_id, event_type, delivery_status),
  check ((event_type = 'status') = (delivery_status <> ''))
);
create index pending_whatsapp_events on public.whatsapp_inbox(id) where processed_at is null;
alter table public.whatsapp_inbox enable row level security;
revoke all on public.whatsapp_inbox from public, anon, authenticated;

-- One transaction per signed callback, even when it contains multiple messages.
create function public.accept_whatsapp_events(events jsonb)
returns void language sql security invoker set search_path = '' as $$
  insert into public.whatsapp_inbox(phone_id, provider_id, event_type, delivery_status, payload)
  select phone_id, payload->>'id', event_type,
    case when event_type = 'status' then payload->>'status' else '' end, payload
  from jsonb_to_recordset(events) as event(phone_id text, event_type text, payload jsonb)
  on conflict (phone_id, provider_id, event_type, delivery_status) do nothing
$$;
revoke all on function public.accept_whatsapp_events(jsonb) from public, anon, authenticated;
grant select, insert on public.whatsapp_inbox to service_role;
grant execute on function public.accept_whatsapp_events(jsonb) to service_role;
commit;
