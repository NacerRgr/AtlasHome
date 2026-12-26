create table public.policy_chunks (
  source_id text not null check(source_id ~ '^AH-[0-9]{2}$'),
  lang text not null check(lang in ('en','fr','ar')),
  topic text not null check(topic in ('DELIVERY','RETURNS')),
  facts text[] not null check(cardinality(facts) between 1 and 2),
  model text not null,
  embedding extensions.vector(1024) not null,
  primary key (source_id,lang)
);
alter table public.policy_chunks enable row level security;
revoke all on public.policy_chunks from public, anon, authenticated;
grant select,insert,update on public.policy_chunks to service_role;

-- Exact cosine search is sufficient for six chunks.
create function public.search_policies(query_vector extensions.vector, language_code text, model_name text)
returns table(source_id text, topic text, facts text[], similarity double precision)
language sql stable security invoker set search_path = '' as $$
  select p.source_id,p.topic,p.facts,1 - (p.embedding operator(extensions.<=>) query_vector)
  from public.policy_chunks p
  where p.lang=language_code and p.model=model_name
  order by p.embedding operator(extensions.<=>) query_vector, p.source_id
  limit 2
$$;
revoke all on function public.search_policies(extensions.vector,text,text) from public,anon,authenticated;
grant execute on function public.search_policies(extensions.vector,text,text) to service_role;
