# WhatsApp AI Customer Support Agent

A portfolio project for a fictional e-commerce store. Docker Compose runs the dashboard, webhook, Cloudflare tunnel, n8n and responder. Ollama runs natively on macOS. The [technical architecture](docs/architecture/technical-architecture.md), [Mermaid diagrams](docs/diagrams/system.md), and [implementation roadmap](docs/architecture/roadmap.md) describe the remaining milestones and their acceptance tests.

## Express backend

Start with the route, then follow the handler.

| Request | Code | Purpose |
|---|---|---|
| GET /webhooks/whatsapp | [Webhook routes](apps/webhook/server.mjs) | Verify Meta's subscription challenge |
| POST /webhooks/whatsapp | [WhatsApp controller](apps/webhook/controllers/whatsapp.mjs) | Verify the raw signed body, save events and notify n8n |
| GET /healthz | [Responder routes](apps/webhook/routes/responder.mjs) | Read worker status without triggering it |
| POST /process | [Responder routes](apps/webhook/routes/responder.mjs) | Call [processLatest](apps/webhook/auto.mjs) and coalesce concurrent notifications |

Express handles routing. Node's HTTP server preserves the listener interface and callback timeouts. Avoid global JSON middleware before signature verification. Docker installs the pinned backend dependencies in both images. After editing the backend run `docker compose up -d --build --no-deps webhook responder` to refresh both containers.

For native Node tests and the disposable n8n workflow test, install the backend dependencies first from the repository root.

```sh
npm ci --prefix apps/webhook --ignore-scripts
node --test tests/*.test.mjs
node tests/http-contract.mjs
sh tests/database.sh --workflow
```

The HTTP checks use fictional local events and intentionally simulate write and processing failures. They send no messages.

## Local setup

The development machine is an Apple M5 MacBook Air with 16 GB of RAM. Use Node.js 24.23.0, Git, Docker Desktop with Compose, and Homebrew. Start Docker Desktop and install [Ollama](https://formulae.brew.sh/formula/ollama) if needed. Compose supplies Cloudflared.

```sh
docker desktop start
docker info --format '{{.ServerVersion}}'
brew install ollama
ollama --version
```

Generate the local credential encryption key once from the repository root. Keep the same key as long as you keep the n8n volume. Git ignores `.env` and the model cache.

```sh
if [ ! -e .env ]; then
  (set -C; umask 077; key=$(openssl rand -hex 32) &&
    printf 'N8N_ENCRYPTION_KEY=%s\n' "$key" > .env)
fi
```

From the repository root, start Ollama in one terminal and leave it running. The model cache lives under the project and inference runs on macOS. [Ollama on macOS](https://docs.ollama.com/macos)

```sh
mkdir -p .local/ollama
OLLAMA_MODELS="$PWD/.local/ollama" OLLAMA_HOST=127.0.0.1:11434 \
  OLLAMA_NO_CLOUD=1 OLLAMA_NUM_PARALLEL=1 OLLAMA_MAX_LOADED_MODELS=1 \
  ollama serve
```

Fill in each remaining setting from `.env.example` privately in `.env` before starting. The dashboard build requires the Supabase URL and publishable key. Never substitute a private API key. In another terminal, pull both models and start the stack. The Quick Tunnel exposes only the callback listener. [Qwen3 4B](https://ollama.com/library/qwen3:4b) · [Docker Desktop networking](https://docs.docker.com/desktop/features/networking/)

```sh
ollama pull qwen3:4b
ollama pull qwen3-embedding:0.6b
docker compose up -d --build --wait --wait-timeout 120
sh tests/local-smoke.sh
```

On later starts, run `docker compose up -d` with Docker Desktop and native Ollama running. Run `docker compose ps` to see status. Rebuild after source or public dashboard configuration changes. After rotating the WhatsApp token, run `docker compose up -d dashboard responder` to reload the runtime environment. Avoid printing the resolved Compose config because it contains secrets.

**Temporary callback address.** The `tunnel-sync` container checks Cloudflare every 30 seconds. On startup and after an address change, it verifies the public callback with empty requests, syncs the existing Meta test subscription and checks that all subscribed fields were preserved. It requires `META_APP_ID`, `META_APP_SECRET` and `WHATSAPP_VERIFY_TOKEN`. Register the initial URL in Meta once. The synchronizer refuses to replace a permanent domain. Check its status with `docker compose logs --tail 20 tunnel-sync` or run `node --env-file=.env scripts/tunnel.mjs --sync` for a manual check.

Open [the local n8n editor](http://localhost:5678) to create the n8n owner account when workflow work begins. This account is separate from the dashboard accounts. Use `docker compose down` to stop n8n while preserving its named volume and press Ctrl+C in the Ollama terminal to stop inference.

The local tests use free tools, disposable containers, and fictional fixtures.

## Milestone 1 · Data and staff access

Run `sh tests/database.sh` with Docker Desktop running. This starts disposable PostgreSQL and Supabase Auth containers, signs in four fictional users, checks permissions and concurrent claims, then removes the containers. See the [database walkthrough](docs/architecture/database.md) for a worked example.

## Milestone 2 · WhatsApp intake

Run `sh tests/database.sh --workflow` for the local integration test. It sends a signed fictional “Bonjour” twice to the webhook, runs the manual trigger in a disposable copy of n8n, and checks for one saved message. The test uses local PostgREST with a test-only database role. Hosted API credentials and live Meta delivery require separate checks.

1. Run `node --test tests/webhook.test.mjs` to simulate Meta's verification challenge, a signed Arabic message, a tampered request, and a database outage. The expected outage prints a write failure and returns HTTP 503 so Meta can retry.
2. Run `sh tests/database.sh` to test the SQL separately. Replaying a batch twice leaves one message and two distinct delivery receipts. Only the server can call the inbox function.
3. The Paris project `whatsapp-ai-support` contains the migrations and the demo seed. Run `node --env-file=.env tests/cloud.mjs` to check hosted Auth and anonymous access restrictions using the publishable key. For live intake, add `SUPABASE_SECRET_KEY`, `META_APP_SECRET`, and `WHATSAPP_PHONE_NUMBER_ID` to the ignored `.env`. Use the existing `WHATSAPP_VERIFY_TOKEN` during Meta callback registration.
4. Compose starts the webhook on port 8787 and points Cloudflared to `http://webhook:8787`. Register the full callback path `/webhooks/whatsapp` in Meta.

The callback saves signed notifications to `whatsapp_inbox`. The [n8n workflow](n8n/workflows/whatsapp-text.json) calls `process_whatsapp_text` to move up to 50 pending texts into conversation history per run. It preserves human assignments and returns resolved conversations to the staff queue. Receipts and other message types stay pending for later processing.

Open the imported **Atlas Home | WhatsApp text intake** workflow in n8n. In **Process incoming texts**, select a Header Auth credential with header name `apikey` and the project's server secret as its value. Keep secrets in the credential store. Run manually first and check the processed count. Publishing enables the one-minute schedule.

### Preview a local AI reply

Start Ollama as above. Open **Atlas Home | Brouillon IA** in n8n and click **Execute workflow**. The [manual workflow](n8n/workflows/ai-draft.json) uses the Atlas Home Supabase API header credential to read the latest WhatsApp customer text in a NEW or AI_ACTIVE conversation. It passes only the message body to local Qwen3. Read `brouillon` in the last node. An incomplete generation yields an empty draft.

This preview has no send or database write step. Repeating it can generate another draft for the same message. It uses a single message without catalog or order context.

### Send one reviewed reply

The [sender](apps/webhook/reply.mjs) uses `WHATSAPP_ACCESS_TOKEN` in the private environment. Run `node --test tests/reply.test.mjs` for a simulated send. For an approved live reply, run `node --env-file=.env apps/webhook/reply.mjs <incoming-message-uuid> <conversation-version>` and supply the reviewed text on standard input. The database derives the recipient from the incoming message and reserves one reply. A reservation without an outbound ID requires manual reconciliation with Meta before any retry. Delivery receipts in `whatsapp_inbox` match the outbound message by `provider_id`.

### Automatic replies for one test number

Set `AUTO_REPLY_CUSTOMER_ID` to the verified customer's UUID, `AUTO_REPLY_RECIPIENT_HASH` to the lowercase SHA-256 hex digest of their WhatsApp ID (digits only, no newline), and `AUTO_REPLY_SINCE` to the UTC start time in the private `.env`. Start native Ollama, then run `docker compose up -d`. Import and publish [the test workflow](n8n/workflows/auto.json) in local n8n.

After saving a verified text, the callback sends an empty POST to `http://n8n:5678/webhook/atlas-whatsapp-text`. Keep this n8n endpoint local. Only port 8787 goes through the tunnel. A recovery trigger checks for missed work every 15 minutes.

The responder reads up to 10 earlier messages from the same conversation in Supabase. It sends Qwen3 the instructions, history in chronological order, then the current text. The history budget is 1,500 UTF-8 bytes minus the current text size. Older turns are dropped whole when space runs out. The current text is always included. Customer messages use the user role, and AI and human replies use the assistant role. This memory applies to automatic replies only.

The [catalog helper](apps/webhook/catalog.mjs) starts with three demo products. Each automatic turn reads up to 25 active products ordered by SKU from Supabase. Qwen3 sees names and SKUs and chooses a product, the whole list, an unknown item, or ordinary chat. For product selections Node.js formats current prices in MAD and availability in English, French or Arabic. Product names stay in the original catalog language. Selection depends on model interpretation. Larger stores will need filtered search.

### Policy search and cited answers

The [source file](apps/webhook/knowledge.json) contains fictional delivery (AH-01) and return (AH-02) policies in English, French and Arabic. Each translation pairs example questions with approved answer sentences. After applying all migrations including [store management](supabase/migrations/20261225160000_store_management.sql), run the first command below to add missing translations. Existing records, including archived translations and dashboard edits, are preserved. The second command tests real models and hosted search with fictional messages and simulated WhatsApp delivery.

```sh
node --env-file=.env scripts/index-policies.mjs
node --env-file=.env tests/rag-smoke.mjs
```

For a policy question, local Ollama embeds the current question into 1,024 numbers. Supabase ranks question examples by cosine similarity in the selected language. The [responder](apps/webhook/policies.mjs) requires agreement with the routed topic, similarity of at least 0.48 and a lead of at least 0.02. These are demo thresholds based on a small multilingual fixture set. Re-evaluate them when expanding the corpus. Qwen3 generates an extractive answer constrained to retrieved sentences. Node.js checks the answer against the source before attaching the ID. Missing or weak evidence yields a review message. It does not assign a staff member. The explicit human handoff remains separate.

Notifications received during generation cause another check once it finishes. The sender checks the recipient again before contacting Meta. Keep the Mac awake. If the temporary tunnel address changes, update the callback in Meta.

Unpublish the workflow to pause both triggers. Use `docker compose stop responder` to stop the worker. Check any outstanding reservations before resuming.

### Order tracking on the automatic reply path

Send a single reference such as `Where is my order AT-2048?` from the checkout WhatsApp account. The hosted demo order is linked privately to the authorized test sender. Local seeds use separate fictional numbers. Never commit a real checkout number.

The [order handler](apps/webhook/orders.mjs) recognizes supported phrases and AT references with 4–10 ASCII digits. It skips Ollama for these requests and excludes recognized order messages and 📦 replies from automatic chat history. A bare reference defaults to English. The standalone manual draft workflow is for non-sensitive examples only.

The [server-only lookup](supabase/migrations/20261224185200_verified_order.sql) reads the reference from the processed Meta message, checks sender, business number, customer, conversation and checkout number, then returns only an allowed status and a shipped tracking code. A rolling limit of five reference-bearing customer messages per 15 minutes includes misses. Over-limit, unknown and mismatched orders get the same reply. This checks access to the checkout WhatsApp account. A shared or reassigned number cannot establish individual identity. No carrier API is involved.

Run `node --test tests/*.test.mjs` and `sh tests/database.sh` for simulated delivery and disposable PostgreSQL tests. See [order verification](docs/diagrams/system.md#order-verification).

### Human handoff on the verified test number

Send `agent`, `Je veux parler à un conseiller` or `أريد التحدث مع موظف` from the test WhatsApp account. The [ingestion trigger](supabase/migrations/20261224190600_human_handoff.sql) matches explicit phrases, pauses automation and queues the conversation. The responder can send one fixed acknowledgement. Texts still arrive in Supabase while paused. An outbound request already sent to Meta cannot be recalled.

The [operator CLI](apps/webhook/agent.mjs) runs on the trusted Mac only. It needs the private server environment plus a Supabase Auth account listed in `public.staff`. Keep `AGENT_EMAIL` and `AGENT_PASSWORD` in the ignored root `.env`. Never distribute the server key to agents or browser code.

| Terminal command | Effect |
| --- | --- |
| `./agent status` | Read the last ten messages in a visible test conversation |
| `./agent claim` | Take ownership of a waiting conversation |
| `./agent reply` | Type one reply to the latest customer message and press Enter to send. Blank cancels. |
| `./agent release` | Put the chat back in the waiting queue with automation still paused |
| `./agent resume` | Let the AI handle new messages from now on |
| `./agent pause` | Manually queue an active chat as an administrator |

Agents can see waiting chats and their own assignments. After resume the chat disappears from the agent's view. The current CLI supports one human reply per customer turn within the messaging window. On ambiguous delivery, inspect `agent_replies` and Meta receipts before retrying. Queue status is available on demand. No staff alert is sent.

## Local dashboard

Compose already serves the dashboard on port 3000. For native development with hot reload, run these commands from the repository root with Node.js 24.

```sh
docker compose stop dashboard
npm ci --prefix apps/dashboard
npm run dev --prefix apps/dashboard
```

Open [Atlas Home Support](http://127.0.0.1:3000). Sign in with a Supabase Auth account listed in `public.staff`. For the configured local test account use the email and password stored privately in the root environment. Next.js passes only the project URL and publishable key to the browser. The session lives in the current tab. Remember email saves only the email address. Password help directs staff to an administrator.

The [inbox](apps/dashboard/app/inbox.tsx) lists up to 50 recently created non-closed conversations allowed by Supabase row-level security, with the latest 30 messages per chat. The [Realtime migration](supabase/migrations/20261224194800_inbox_realtime.sql) adds only messages and conversations to the publication. [The subscription](apps/dashboard/app/use-inbox.ts) refetches visible rows on changes and reconciles every 30 seconds in the foreground. Without a confirmed subscription the page shows Auto-refresh and checks every five seconds.

1. Select **Waiting**, open a chat, then choose **Take over**. The authenticated transition checks the current version and assigns the chat. The AI stays paused.
2. In **Mine**, press Enter or **Send** for each message. Shift+Enter inserts a line break. You can keep typing while earlier messages send in order. The [server endpoint](apps/dashboard/app/api/reply/route.ts) verifies the user and assigned test chat, then uses the existing sender to reserve each send using its own request UUID within the original WhatsApp window. It reads private settings from the root environment on the server. An ambiguous delivery must be reconciled in Meta before retrying.
3. Confirm **Resume AI** to remove the assignment. Only new messages are eligible for automatic replies. Agents lose access to the chat until another handoff. Administrators can pause a visible AI conversation before taking it over.

Run `node apps/dashboard/tests/smoke.mjs --auth` with the server running and Chrome installed to verify sign-in, refresh and sign-out. Omit `--auth` for layout checks only. Run `node apps/dashboard/tests/inbox.mjs` for simulated browser messaging and Realtime tests and `npm run build --prefix apps/dashboard` to validate the production build.

## Project layout

| Path | Purpose |
| --- | --- |
| `apps/dashboard/` | Next.js, TypeScript, Tailwind and daisyUI staff inbox |
| `apps/webhook/` | WhatsApp callback listener |
| `n8n/workflows/` | Importable n8n workflows |
| `supabase/migrations/`, `supabase/seed.sql` | Schema, access policies, and fictional fixtures |
| `docs/diagrams/`, `docs/architecture/` | Architecture and milestone plan |
| `tests/` | Infrastructure and database integration tests |

### Manage dashboard access

Sign in with the local ADMIN_EMAIL and ADMIN_PASSWORD from the ignored root .env, then open **Team**. Keep the existing AGENT_EMAIL login for agent tests. On a fresh project create the first Auth user privately and insert their UUID with role admin into public.staff through trusted SQL.

- Invite agent asks Supabase Auth to send an invitation. For local testing allow http://127.0.0.1:3000/ in [Auth redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls) and open the email on the Mac running Docker. [Default email delivery](https://supabase.com/docs/guides/auth/auth-smtp) is limited to project organization members.
- Disabled removes staff access through set_staff_role. The Auth identity stays available for reactivation. Release assigned chats first. You cannot edit your own access.
- The server checks the caller's role before using Auth admin functions. The browser never receives the Supabase secret key.

```mermaid
flowchart LR
  Team --> API["POST /api/team"]
  API --> Role{"Admin?"}
  Role -->|No| Deny["Access denied"]
  Role -->|Yes| Auth["Supabase Auth invitations and emails"]
  Role -->|Yes| RPC["set_staff_role"] --> Staff["staff"] --> RLS["Inbox permissions"]
```

From the project root, run `node apps/dashboard/tests/team.mjs` with the dashboard running. This integration test creates and removes a disposable Supabase user without sending email.

### Analytics

Sign in as an admin and choose **Analytics**. The [view](apps/dashboard/app/analytics.tsx) refreshes every 30 seconds while visible. [PostgreSQL](supabase/migrations/20261225150000_support_analytics.sql) checks the staff role and returns aggregates only. The report uses WhatsApp message IDs and excludes seed messages.

- The last 7 or 30 calendar days include today in Africa/Casablanca. Select a chart day for received and outbound counts.
- Automated replies include handoff acknowledgements. Response time runs from the start of each customer message streak to the first recorded reply, using stored timestamps. Only answered streaks starting in the period count. This measures application timing, not delivery to the phone.
- Conversation counts cover all WhatsApp history. Waiting and resolved reflect current states.

Run `sh tests/database.sh` for fixture-based calculations and permission checks, then `node apps/dashboard/tests/analytics.mjs` for the Docker dashboard with configured test credentials.

### Inbox lifecycle

1. Open **Waiting**, select a chat and choose **Take over**. The assigned agent can reply while the AI stays paused.
2. Choose **Return to queue** for a teammate, **Resume AI** for future automation, or **Resolve** when the issue is solved. Confirming discards any unsent draft. None of these buttons sends a customer message.
3. An admin can open **Resolved** and choose **Close chat**. The **Closed** view is read-only. Each filter lists up to 50 conversations and displays the latest 30 messages per chat.

The [inbox](apps/dashboard/app/inbox.tsx) calls [transition_conversation](supabase/migrations/20261221201606_support.sql). Postgres checks permissions and the version, updates the assignment, and records the event. [Incoming text processing](supabase/migrations/20261224125004_process_whatsapp_text.sql) returns resolved threads to Waiting and starts a fresh thread after closure. See the [state diagram](docs/diagrams/system.md#conversation-lifecycle).

Run `sh tests/database.sh` for isolated PostgreSQL tests and `node apps/dashboard/tests/lifecycle.mjs` for dashboard tests with real staff sign-in and simulated conversation changes.

### Store management

Sign in as an admin at [the local dashboard](http://127.0.0.1:3000/) and choose **Store**.

1. **Products** accepts a unique SKU, product name, MAD price and stock count. The local model receives at most 25 active products per request. Zero stock keeps a product visible as sold out. Archiving hides it from future catalog queries. Restore it using the Archived filter.
2. **Knowledge base** stores an example question and one or two approved answers per language. Choose Delivery, Returns, or General FAQ. Add each translation separately with the same AH code. Use clear, distinct examples. Keep customer-specific information out of articles.
3. **Save and index** embeds the question locally and saves it alongside the answers. If Ollama is unavailable, the previous version remains intact. A revision check prevents overwriting concurrent edits. Product updates and archiving work without Ollama.

The [form](apps/dashboard/app/store.tsx) submits to the [server route](apps/dashboard/app/api/store/route.ts). Only authenticated administrators pass the role check. The responder reads current data for the next request. No model training or restart is required.

Run `node apps/dashboard/tests/store.mjs` to check permissions and responsive forms without writes. The optional `--fixtures` flag writes test rows CHECK-4CF701 and AH-99 in a disposable project. Run `node --env-file=.env tests/rag-smoke.mjs --store` against those fixtures before discarding that project.

### Recovery and safe retries

[The shared retry helper](apps/webhook/retry.mjs) allows up to three attempts within each operation's time budget. Temporary network failures, timeouts and HTTP 408, 429, 500, 502, 503 or 504 trigger waits of 500 ms then 1 second. A longer Retry-After takes precedence when it fits. Authentication failures and invalid input stop immediately.

- The webhook retries the same deduplicated batch. If saving fails it returns 503. If notifying n8n fails after saving, the existing scheduled run can pick up missed work.
- The responder retries safe reads and inference. On failed or unusable AI generation it calls [queue_ai_failure](supabase/migrations/20261225170000_queue_ai_failure.sql). A current, unreserved chat moves to Waiting without sending an automatic notice. A database outage can delay this until recovery.
- Reservations and the WhatsApp send itself get one attempt. Repeating a receipt write uses the same message ID. If WhatsApp accepted the reply and saving the receipt still fails, the dashboard warns the agent and stops the queue. Inspect Meta and the matching reservation in agent_replies or whatsapp_replies before any manual resend. An expired token still requires replacement.
- Run `node --test tests/*.test.mjs`, `sh tests/database.sh --workflow` and `node apps/dashboard/tests/followups.mjs` to exercise simulated failures, local database replay and the browser warning.

### Service health

Sign in as an admin, open **Health**, and choose **Refresh** for an immediate snapshot. The [page](apps/dashboard/app/health.tsx) checks once a minute while visible and again on return. It does not store history or send alerts in the background.

The [API](apps/dashboard/app/api/health/route.ts) verifies Supabase Auth and the admin role before running [six read-only probes](apps/dashboard/app/api/health/checks.ts) concurrently. A failed authorization check hides previous results. Timings are measured from the dashboard server.

| Service | What Ready means |
|---|---|
| Supabase | Token verified and database role query succeeded |
| WhatsApp | Meta returned the configured phone number ID using the dashboard token |
| Webhook | The local callback refused an unverified GET with HTTP 403 |
| Cloudflare Tunnel | The connector reports ready |
| n8n | The workflow engine reports ready |
| Responder | The internal health endpoint answered without triggering processing |
| Ollama | The server lists both configured models |

These checks do not verify public callback registration, execution of a workflow, a generated answer or actual delivery. The responder and tunnel checks require the Docker dashboard. Run `node --test tests/health.test.mjs` for simulated failures and `node apps/dashboard/tests/health.mjs` for role checks and browser recovery.

### Security checks

See the [local security review](docs/architecture/security-review.md) for dashboard limits, session behavior, AI safeguards, Docker settings, test commands and remaining production decisions. Idle dashboard tabs sign out after 30 minutes. Save work before leaving the dashboard.
