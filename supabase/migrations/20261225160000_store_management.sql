-- Existing staff can read the catalog. Only server routes can write store data.
grant select,insert,update on public.products to service_role;
alter table public.products add column active boolean not null default true,
  add column revision integer not null default 1;
alter table public.policy_chunks add column active boolean not null default true,
  add column revision integer not null default 1,
  add column question text not null default '',
  drop constraint policy_chunks_topic_check,
  add constraint policy_chunks_topic_check check(topic in ('DELIVERY','RETURNS','FAQ'));

-- Recover the exact prompts used to embed the original six translations.
update public.policy_chunks set question='Delivery times, shipping fees and postage. How many days will my parcel take? What does delivery cost?' where source_id='AH-01' and lang='en';
update public.policy_chunks set question='Délais de livraison et frais de port. Combien coûte l’envoi et quand arrive le colis ?' where source_id='AH-01' and lang='fr';
update public.policy_chunks set question='مدة الشحن ورسوم التوصيل. متى يصل الطرد وكم سعر الشحن؟' where source_id='AH-01' and lang='ar';
update public.policy_chunks set question='Return policy. Can I send my purchase back? How many days do I have to return an item?' where source_id='AH-02' and lang='en';
update public.policy_chunks set question='Conditions et délai de retour. Est-ce possible de renvoyer un produit ?' where source_id='AH-02' and lang='fr';
update public.policy_chunks set question='سياسة الإرجاع. ما هي شروط ومدة إرجاع السلعة؟' where source_id='AH-02' and lang='ar';

create or replace function public.search_policies(query_vector extensions.vector, language_code text, model_name text)
returns table(source_id text, topic text, facts text[], similarity double precision)
language sql stable security invoker set search_path = '' as $$
  select p.source_id,p.topic,p.facts,1 - (p.embedding operator(extensions.<=>) query_vector)
  from public.policy_chunks p
  where p.active and p.lang=language_code and p.model=model_name
  order by p.embedding operator(extensions.<=>) query_vector, p.source_id
  limit 2
$$;

create function public.store_revision() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op='UPDATE' then new.revision := old.revision + 1; end if;
  -- The local model receives the entire active catalog in its context.
  if tg_table_name='products' and new.active and (tg_op='INSERT' or not old.active) then
    perform pg_advisory_xact_lock(826419);
    if (select count(*) from public.products where active) >= 25 then
      raise exception 'Active catalog full' using errcode='P0025';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.store_revision() from public,anon,authenticated;
create trigger product_revision before insert or update on public.products
  for each row execute function public.store_revision();
create trigger policy_revision before update on public.policy_chunks
  for each row execute function public.store_revision();
