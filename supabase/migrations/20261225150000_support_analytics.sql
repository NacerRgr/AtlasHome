-- Only aggregate verified WhatsApp traffic. Keep staff RLS in force.
create function public.support_analytics(days integer default 7)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  today date := (now() at time zone 'Africa/Casablanca')::date;
  result jsonb;
begin
  if public.current_staff_role() is distinct from 'admin' then
    raise insufficient_privilege using message = 'Admin access required';
  end if;
  if days is null or days not in (7,30) then raise exception 'Choose 7 or 30 days'; end if;

  with traffic as (
    select id, conversation_id, sender, created_at,
      (created_at at time zone 'Africa/Casablanca')::date as day
    from public.messages where provider_id like 'wamid.%' and created_at <= now()
  ), threads as (
    select state from public.conversations c
    where exists (select from traffic t where t.conversation_id=c.id)
  ), turns as (
    -- Find the first reply to each run of customer messages, including across midnight.
    select *, lag(sender) over timeline as previous,
      min(created_at) filter(where sender <> 'customer') over
        (timeline rows between current row and unbounded following) as replied
    from traffic
    window timeline as (partition by conversation_id order by created_at,id)
  ), recent as (
    select * from turns where day between today-days+1 and today
  ), daily as (
    select today-i as day, count(r.id) filter(where sender='customer') as received,
      count(r.id) filter(where sender<>'customer') as replies
    from generate_series(0,days-1) i left join recent r on r.day=today-i group by today-i
  )
  select jsonb_build_object(
    'total', (select count(*) from threads),
    'waiting', (select count(*) from threads where state='WAITING_FOR_AGENT'),
    'resolved', (select count(*) from threads where state='RESOLVED'),
    'received', count(*) filter(where sender='customer'),
    'ai', count(*) filter(where sender='ai'),
    'agent', count(*) filter(where sender='agent'),
    'seconds', round(avg(extract(epoch from replied-created_at))
      filter(where sender='customer' and previous is distinct from 'customer')),
    'daily', (select jsonb_agg(daily order by day) from daily)
  ) into result from recent;
  return result;
end $$;
revoke all on function public.support_analytics(integer) from public, anon;
grant execute on function public.support_analytics(integer) to authenticated;
