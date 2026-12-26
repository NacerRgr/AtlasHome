-- Only the two RLS-protected inbox tables. Skip installations without Realtime.
do $$
declare
  target text;
begin
  if exists (select from pg_publication where pubname='supabase_realtime') then
    foreach target in array array['messages','conversations'] loop
      if not exists (select from pg_publication_tables where pubname='supabase_realtime'
          and schemaname='public' and tablename=target) then
        execute format('alter publication supabase_realtime add table public.%I', target);
      end if;
    end loop;
  end if;
end $$;
