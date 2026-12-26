#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

# Both containers share one network namespace. Only Auth gets a random host port.
db=$(docker run -d --rm -p 127.0.0.1::9999 -e POSTGRES_PASSWORD="$(openssl rand -hex 24)" \
  pgvector/pgvector:pg17 -c listen_addresses=127.0.0.1 -c wal_level=logical)
auth=''
rest=''
cleanup() {
  if [ -n "$rest" ]; then docker rm -f "$rest" >/dev/null; fi
  if [ -n "$auth" ]; then docker rm -f "$auth" >/dev/null; fi
  docker rm -f "$db" >/dev/null
}
trap cleanup EXIT
trap 'exit 1' INT TERM
sql() {
  docker exec -i "$db" psql -X -q -U postgres -v ON_ERROR_STOP=1 "$@"
}
for attempt in $(seq 1 60); do
  if docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep 1
done
# Stand in for the database roles and request context provided by Supabase.
sql <<'SQL'
create role anon;
create role authenticated;
create role service_role bypassrls;
create role supabase_auth_admin login;
create schema auth authorization supabase_auth_admin;
create schema extensions;
create publication supabase_realtime;
grant usage on schema auth to authenticated;
SQL
url=http://$(docker port "$db" 9999/tcp)
auth=$(docker run -d --network "container:$db" \
  -e GOTRUE_API_HOST=0.0.0.0 -e GOTRUE_API_PORT=9999 -e API_EXTERNAL_URL="$url" \
  -e GOTRUE_SITE_URL="$url" -e GOTRUE_DB_DRIVER=postgres \
  -e GOTRUE_DB_DATABASE_URL='postgres://supabase_auth_admin@127.0.0.1/postgres?sslmode=disable&search_path=auth' \
  -e GOTRUE_JWT_SECRET="$(openssl rand -hex 32)" -e GOTRUE_MAILER_AUTOCONFIRM=true \
  -e GOTRUE_EXTERNAL_EMAIL_ENABLED=true supabase/gotrue:v2.200.0)
for attempt in $(seq 1 30); do
  if curl -fs "$url/health" >/dev/null; then break; fi
  if [ "$(docker inspect -f '{{.State.Running}}' "$auth")" = false ]; then
    docker logs --tail 5 "$auth"
    exit 1
  fi
  sleep 1
done
for migration in supabase/migrations/*.sql; do sql < "$migration"; done
sql <<'SQL'
do $$ begin
  assert (select array_agg(tablename::text order by tablename) from pg_publication_tables
    where pubname='supabase_realtime' and schemaname='public') = array['conversations','messages'];
end $$;
SQL
sql < supabase/seed.sql
sql < supabase/seed.sql
for person in admin alice bob outsider; do
  payload=$(printf '{"email":"%s@example.com","password":"%s"}' "$person" "$(openssl rand -hex 16)")
  curl -fsS -H 'Content-Type: application/json' -d "$payload" "$url/signup" >/dev/null
  result=$(curl -fsS -H 'Content-Type: application/json' -d "$payload" "$url/token?grant_type=password")
  printf '%s' "$result" | node -e '
    const session = JSON.parse(require("fs").readFileSync(0))
    if (!session.access_token || !session.user.id) process.exit(1)'
done
echo 'Four local Supabase Auth sign-ins passed.'
sql -o /dev/null < tests/database.sql

claim() {
  sql -v email="$1@example.com" <<'SQL'
select id as actor from auth.users where email = :'email' \gset
begin;
set local role authenticated;
set local request.jwt.claim.sub = :'actor';
do $$
begin
  perform public.transition_conversation('20000000-0000-4000-8000-000000000001', 3, 'HUMAN_ACTIVE');
  perform pg_sleep(0.5);
exception when insufficient_privilege then
  -- The other session already owns the conversation.
  return;
end $$;
commit;
SQL
}
claim alice &
first=$!
claim bob
wait "$first"
sql <<'SQL'
do $$ begin
  assert (select count(*) from public.conversation_events) = 4;
  assert exists (
    select from public.conversations c
    join public.conversation_events e on e.conversation_id = c.id and e.version = c.version
    where c.version = 4 and c.state = 'HUMAN_ACTIVE' and c.assignee = e.actor_id
  );
end $$;
SQL
echo 'Concurrent claims produced one owner and one claim event.'
sql < tests/inbound.sql
sql < tests/orders.sql
sql < tests/handoff.sql
sql < tests/search.sql
sql < tests/analytics.sql
sql -o /dev/null < tests/lifecycle.sql

if [ "${1:-}" = "--workflow" ]; then
  # Stand in for the hosted API gateway inside this disposable network only.
  sql <<'SQL'
create role test_gateway login noinherit;
grant service_role to test_gateway;
SQL
  rest=$(docker run -d --network "container:$db" \
    -e PGRST_SERVER_HOST=127.0.0.1 -e PGRST_DB_ANON_ROLE=service_role \
    -e PGRST_DB_URI=postgres://test_gateway@127.0.0.1/postgres \
    postgrest/postgrest:v14.18)
  docker run --rm --network "container:$db" --entrypoint node \
    -e N8N_DIAGNOSTICS_ENABLED=false -e N8N_VERSION_NOTIFICATIONS_ENABLED=false \
    -v "$PWD/tests/workflow.mjs:/tmp/workflow.mjs:ro" \
    -v "$PWD/apps/webhook/node_modules:/tmp/node_modules:ro" \
    -v "$PWD/apps/webhook/controllers:/tmp/controllers:ro" \
    -v "$PWD/apps/webhook/retry.mjs:/tmp/retry.mjs:ro" \
    -v "$PWD/apps/webhook/server.mjs:/tmp/server.mjs:ro" \
    -v "$PWD/n8n/workflows/whatsapp-text.json:/tmp/intake.json:ro" \
    docker.n8n.io/n8nio/n8n:2.50.17 /tmp/workflow.mjs
  sql <<'SQL'
do $$ begin
  assert (select count(*) from public.messages where provider_id = 'workflow-test' and body = 'Bonjour') = 1;
  assert exists (select from public.whatsapp_inbox where provider_id = 'workflow-test' and processed_at is not null);
end $$;
SQL
  echo 'Two signed deliveries produced one processed message through n8n.'
fi
sql < tests/store.sql
sql < tests/recovery.sql
