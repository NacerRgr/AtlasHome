-- Atlas Home demo store. Reserved fictional numbers, prices in Moroccan dirhams.
begin;
insert into public.products (sku, name, price_mad, quantity) values
  ('MUG-BLUE', 'Blue ceramic mug', 95, 12),
  ('MUG-SAND', 'Sand ceramic mug', 95, 0),
  ('TRAY-OAK', 'Oak serving tray', 249, 4)
on conflict (sku) do nothing;

insert into public.customers (id, whatsapp_id, display_name) values
  ('10000000-0000-4000-8000-000000000001', '12025550101', 'Lina'),
  ('10000000-0000-4000-8000-000000000002', '12025550102', 'Omar')
on conflict (id) do nothing;

insert into public.orders (reference, customer_id, checkout_phone, status, tracking_code) values
  ('AT-1042', '10000000-0000-4000-8000-000000000001', '12025550101', 'shipped', 'DEMO-42'),
  ('AT-1043', '10000000-0000-4000-8000-000000000002', '12025550102', 'processing', null)
on conflict (reference) do nothing;

insert into public.conversations (id, customer_id, state) values
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'WAITING_FOR_AGENT'),
  ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002', 'AI_ACTIVE')
on conflict (id) do nothing;

insert into public.messages (conversation_id, provider_id, sender, body) values
  ('20000000-0000-4000-8000-000000000001', 'demo-1', 'customer', 'Bonjour, puis-je parler à un conseiller ?'),
  ('20000000-0000-4000-8000-000000000002', 'demo-2', 'customer', 'هل الكوب الأزرق متوفر؟')
on conflict (provider_id) do nothing;
commit;
