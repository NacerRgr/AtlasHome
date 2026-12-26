# Atlas Home security review

## Scope

This review covers the local Docker Compose application, the Next.js dashboard, the WhatsApp callback and responder, and the repository's Supabase migrations. Tests used a disposable PostgreSQL instance for role and order access, test accounts for dashboard checks and simulated WhatsApp delivery. No customer message was sent. Hosted password settings, independent penetration testing, dependency advisory review and production deployment are outside this review.

## Decisions and evidence

| Area | Finding and change | How to verify |
|---|---|---|
| Staff sessions | Existing tabs could keep showing previous staff data. [Session checks](../../apps/dashboard/app/session.ts) sign out after 30 minutes idle and check the role every minute while visible and on returning to the tab. Failed verification locks the view. | Run the security browser test. The idle test uses an old activity timestamp in an isolated agent tab. |
| Dashboard API | Routes had inconsistent size checks. [Shared guards](../../apps/dashboard/app/api/guard.ts) count streamed bytes and accept JSON objects. Limits are 16 KiB for Team and Store and 32 KiB for replies. | Node tests cover multibyte text, invalid JSON, missing authorization, type checks and rate windows. |
| Quotas | Fixed one-minute windows per process. Up to 240 dashboard requests with a bearer header per instance, 90 admin calls per admin, 30 replies per verified user, 15 indexing attempts and 5 invitations per admin. Throttling returns HTTP 429 with Retry-After. | The rate tests use synthetic IDs and a test clock. These controls do not cover direct Supabase calls. |
| Public callback | The [webhook](../../apps/webhook/server.mjs) verifies Meta signatures before storage. Request intake now has a 10-second header timeout, 20-second request timeout, 64 connections and 12 concurrent POST handlers. The 3 MiB cap applies to declared and actual bytes. | Signed event and duplicate delivery tests use fake events in local containers. The public tunnel test uses an empty signed callback. |
| Roles and privacy | Existing row policies limit agents to queued and assigned chats. Order verification uses the sender and checkout number. The database tests confirmed staff separation, stale action checks and order access. | [Role tests](../../tests/database.sql) and [order tests](../../tests/orders.sql) run on a disposable database. Hosted grants and policies were not changed. |
| AI | [Model checks](../../apps/webhook/ai-safety.mjs) enforce allowed response choices. The responder skips recognized sensitive history and routes flagged incoming messages or unsupported model output to Waiting. Prices and order details use dedicated data paths. | Run the Node tests and test the local models with simulated delivery. |
| Secrets | Root .env is ignored and owner-only. Exact private values were checked against Git-visible files. The compiled dashboard static assets were checked for the running Supabase secret key and Meta access token. | Run the private-value test locally. The check cannot cover historical keys or encoded copies. |
| Browser | [Next.js response headers](../../apps/dashboard/next.config.ts) limit framing, base changes, form destinations, network destinations, camera, microphone, location access and referrer disclosure. API responses request no caching. | Browser tests check headers, login and navigation. The policy does not restrict scripts with nonces. |
| Docker | Dashboard, webhook and responder run as node with read-only root filesystems, temporary writable directories, no additional privileges, all capabilities dropped and a process cap. Published ports remain on loopback. | Inspect the three application containers. n8n retains its persistent volume and Cloudflare continues to forward only to the webhook service. |

## Before production

1. Configure [password policy](https://supabase.com/docs/guides/auth/password-security), MFA and [session controls](https://supabase.com/docs/guides/auth/sessions) in the intended environment. The invitation screen requests 12 characters. Its browser check and idle timer cannot enforce a server-wide password or token lifetime.
2. Minimize privileged server access and rotate all demo credentials. Supabase service keys can bypass [row-level security](https://supabase.com/docs/guides/database/postgres/row-level-security). Keep them in trusted server processes. Confirm hosted policies match the tested migrations.
3. Establish retention and deletion rules for messages, callback payloads, logs and backups. Flagged messages still reach the database and authorized humans. Text filters can miss sensitive content or flag harmless requests.
4. Review package and container updates, configure a permanent HTTPS origin and enforce shared traffic limits before scaling. Process-local counters reset on restart. The current WhatsApp setup remains restricted to the configured test recipient.

## Reproduce

Run from the repository root with the local test environment. The database suite creates and removes temporary Docker containers.

```sh
node tests/secrets.mjs
node --test tests/*.test.mjs
sh tests/database.sh --workflow
node apps/dashboard/tests/security.mjs
node apps/dashboard/tests/smoke.mjs --auth
node apps/dashboard/tests/health.mjs
node apps/dashboard/tests/store.mjs
node --env-file=.env tests/rag-smoke.mjs
```

Further guidance is available in the [OWASP REST security checklist](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html) and [Docker Engine security guide](https://docs.docker.com/engine/security/).
