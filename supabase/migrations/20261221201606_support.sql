begin;
create extension if not exists vector with schema extensions;

create type public.staff_role as enum ('admin', 'agent');
create type public.conversation_state as enum (
  'NEW', 'AI_ACTIVE', 'WAITING_FOR_AGENT', 'HUMAN_ACTIVE', 'RESOLVED', 'CLOSED'
);

create table public.staff (
  user_id uuid primary key references auth.users(id),
  role public.staff_role not null
);

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  whatsapp_id text unique not null,
  display_name text not null
);

create table public.products (
  sku text primary key,
  name text not null,
  price_mad numeric(10,2) not null check (price_mad >= 0),
  quantity integer not null check (quantity >= 0)
);

create table public.orders (
  reference text primary key,
  customer_id uuid not null references public.customers,
  checkout_phone text not null,
  status text not null,
  tracking_code text
);

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers,
  state public.conversation_state not null default 'NEW',
  assignee uuid references public.staff,
  version bigint not null default 0,
  created_at timestamptz not null default now(),
  check ((state = 'HUMAN_ACTIVE') = (assignee is not null))
);
create unique index one_open_thread on public.conversations(customer_id) where state <> 'CLOSED';
create index assigned_threads on public.conversations(assignee);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations,
  provider_id text unique,
  sender text not null check (sender in ('customer', 'ai', 'agent')),
  body text not null check (length(btrim(body)) > 0),
  created_at timestamptz not null default now()
);
create index message_history on public.messages(conversation_id, created_at);

create table public.conversation_events (
  conversation_id uuid not null references public.conversations,
  version bigint not null,
  actor_id uuid references auth.users,
  from_state public.conversation_state not null,
  to_state public.conversation_state not null,
  created_at timestamptz not null default now(),
  primary key (conversation_id, version)
);

alter table public.staff enable row level security;
alter table public.customers enable row level security;
alter table public.products enable row level security;
alter table public.orders enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.conversation_events enable row level security;

-- Remove platform defaults. Keep raw customer and order data server-only.
revoke all on public.staff, public.customers, public.products, public.orders,
  public.conversations, public.messages, public.conversation_events from public, anon, authenticated;
grant select on public.staff, public.products, public.conversations,
  public.messages, public.conversation_events to authenticated;

create function public.current_staff_role() returns public.staff_role
language sql stable security definer set search_path = '' as $$
  select role from public.staff where user_id = auth.uid()
$$;

create policy staff_visibility on public.staff for select to authenticated
  using (user_id = (select auth.uid()) or (select public.current_staff_role()) = 'admin');
create policy product_visibility on public.products for select to authenticated
  using ((select public.current_staff_role()) is not null);
create policy conversation_visibility on public.conversations for select to authenticated
  using ((select public.current_staff_role()) = 'admin' or (
    (select public.current_staff_role()) = 'agent'
    and (state = 'WAITING_FOR_AGENT' or assignee = (select auth.uid()))
  ));
create policy message_visibility on public.messages for select to authenticated
  using (exists (select 1 from public.conversations c where c.id = conversation_id));
create policy event_visibility on public.conversation_events for select to authenticated
  using (exists (select 1 from public.conversations c where c.id = conversation_id));

-- Bootstrap the first admin through trusted SQL. Serialize later role changes.
create function public.set_staff_role(target uuid, new_role public.staff_role)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(826417);
  if public.current_staff_role() is distinct from 'admin' or target = auth.uid() then
    raise insufficient_privilege using message = 'Another administrator must manage this role';
  end if;
  if new_role is null then
    delete from public.staff where user_id = target;
  else
    insert into public.staff values (target, new_role)
      on conflict (user_id) do update set role = excluded.role;
  end if;
end
$$;

-- Staff actions only. Automation will get separate server-only operations.
create function public.transition_conversation(
  thread_id uuid, expected_version bigint, destination public.conversation_state
) returns bigint language plpgsql security definer set search_path = '' as $$
declare
  thread public.conversations%rowtype;
  actor uuid := auth.uid();
  staff_kind public.staff_role;
begin
  select role into staff_kind from public.staff where user_id = actor for share;
  if staff_kind is null then raise insufficient_privilege; end if;
  select * into thread from public.conversations where id = thread_id for update;
  if not found or (staff_kind = 'agent' and thread.state <> 'WAITING_FOR_AGENT'
      and thread.assignee is distinct from actor) then
    raise insufficient_privilege;
  end if;
  if thread.version is distinct from expected_version then
    raise exception 'Conversation changed. Refresh before retrying.';
  end if;
  if destination is null or not (
    (thread.state = 'WAITING_FOR_AGENT' and destination in ('HUMAN_ACTIVE', 'AI_ACTIVE'))
    or (thread.state = 'HUMAN_ACTIVE' and destination in ('WAITING_FOR_AGENT', 'AI_ACTIVE', 'RESOLVED'))
    or (thread.state in ('NEW','AI_ACTIVE') and destination = 'WAITING_FOR_AGENT')
    or (thread.state = 'RESOLVED' and destination = 'CLOSED')
  ) then
    raise exception 'Invalid staff transition';
  end if;
  update public.conversations set state = destination,
    assignee = case when destination = 'HUMAN_ACTIVE' then actor end,
    version = version + 1 where id = thread_id;
  insert into public.conversation_events(conversation_id, version, actor_id, from_state, to_state)
    values (thread_id, thread.version + 1, actor, thread.state, destination);
  return thread.version + 1;
end
$$;

revoke all on function public.current_staff_role(), public.set_staff_role(uuid, public.staff_role),
  public.transition_conversation(uuid, bigint, public.conversation_state) from public, anon;
grant execute on function public.current_staff_role(), public.set_staff_role(uuid, public.staff_role),
  public.transition_conversation(uuid, bigint, public.conversation_state) to authenticated;
commit;
