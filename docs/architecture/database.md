# Following one customer through the database

Atlas Home is a fictional shop. Lina asks in French to speak with a person. Omar asks in Arabic about a blue mug. After seeding, Lina is waiting for an agent and Omar is talking to the AI. Open [the fixtures](../../supabase/seed.sql) to see how customer IDs connect those messages to the right conversation.

```mermaid
erDiagram
  AUTH_USERS ||--o| STAFF : authorizes
  STAFF o|--o{ CONVERSATIONS : handles
  CUSTOMERS ||--o{ CONVERSATIONS : starts
  CUSTOMERS ||--o{ ORDERS : places
  CONVERSATIONS ||--o{ MESSAGES : contains
  CONVERSATIONS ||--o{ CONVERSATION_EVENTS : records
```

## What Alice can see

1. Supabase Auth signs Alice in. Her user ID identifies her. A new account starts with zero staff permissions.
2. A trusted database administrator grants the first administrator role using the verified Auth user ID. That administrator can then call `set_staff_role` to add Alice as an agent. Passing a null role removes staff access after active assignments are released.
3. PostgreSQL applies row-level security (RLS) to each query. Alice sees Lina in the shared queue. Omar's AI conversation is outside her scope. An administrator sees both. Raw phone and order records stay inaccessible to dashboard sessions.
4. Alice claims Lina through `transition_conversation`. PostgreSQL locks the row, checks the caller and version, updates the owner and state, and writes a history entry in one transaction. If any step fails, the whole change rolls back.

| Action | State | Version | Who can see Lina's messages |
| --- | --- | --- | --- |
| Seed the example | WAITING_FOR_AGENT | 0 | All staff |
| Alice claims | HUMAN_ACTIVE | 1 | Alice and admins |
| Alice resumes AI | AI_ACTIVE | 2 | Admins |
| Admin pauses AI | WAITING_FOR_AGENT | 3 | All staff |
| Alice and Bob compete to claim | HUMAN_ACTIVE | 4 | Winning agent and admins |

The version protects against stale screens. A button clicked from version 1 cannot resume AI after a later handoff, even if the same agent owns the conversation again. The future delivery workflow must also check this version before sending an AI reply.

## Reproduce the experiment

Run `sh tests/database.sh` from the repository root. Read [the SQL checks](../../tests/database.sql) alongside [the migration](../../supabase/migrations/20261221201606_support.sql). The test seeds twice to catch duplicate records. The last part of [the test script](../../tests/database.sh) opens two separate database sessions to compete for Lina.

The harness exercises real local Supabase Auth and PostgreSQL. It simulates the API layer by setting the database role and signed-in user's ID inside each SQL session. Hosted API token validation, Realtime delivery, and WhatsApp messaging belong to later integration tests. The example users and roles exist only during the test.
