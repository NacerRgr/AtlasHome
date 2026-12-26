# System diagrams

## Local integration

```mermaid
flowchart LR
    Customer[WhatsApp customer] <--> Meta[Meta WhatsApp Cloud API]
    Staff[Support staff]

    subgraph Local[Developer Mac]
        subgraph Compose[Docker Compose]
            Tunnel[Cloudflared] --> Callback[Webhook · 8787]
            Dashboard[Next.js dashboard · 3000]
            N8n[n8n · 5678]
            Callback -->|Text saved| N8n
            N8n --> Responder[Private responder · 8080]
        end
        Ollama[Native Ollama and Qwen3]
        Responder --> Ollama
        Responder -->|Embed policy question| Embed[Local Qwen3 Embedding]
        Embed -->|Query vector| Responder
    end

    subgraph Cloud[Supabase Cloud Free]
        DB[Postgres and pgvector]
        Auth[Auth and Realtime]
    end

    Meta -->|Webhook over HTTPS| Tunnel
    Responder -->|Search by language and similarity| DB
    Callback -->|Accept verified messages| DB
    Responder <-->|Read texts and reserve replies| DB
    Responder -->|Send replies| Meta
    Staff --> Dashboard
    Dashboard <-->|Staff session and authorized updates| Auth
    Dashboard <-->|RLS-scoped reads and actions| DB
```

## Policy retrieval

```mermaid
sequenceDiagram
    participant R as Node.js responder
    participant O as Local Ollama
    participant D as Supabase pgvector
    R->>O: Classify topic and language
    R->>O: Embed the policy question
    O-->>R: 1024 numbers
    R->>D: Search by vector, language and model
    D-->>R: Ranked passages with scores and source IDs
    alt Confident match with the expected topic
        R->>O: Question and approved passage
        O-->>R: Extractive answer
        R->>R: Check wording and attach citation
    else Missing or ambiguous evidence
        R->>R: Use a review message
    end
```

## Order verification

```mermaid
sequenceDiagram
    participant W as WhatsApp webhook
    participant D as Supabase
    participant R as Node.js responder
    participant M as Meta Cloud API
    W->>D: Save signed message and sender
    W->>R: Trigger through n8n
    R->>D: Look up by message ID and business number ID
    D->>D: Check sender, reference, owner, checkout number and attempt limit
    alt Verified
        D-->>R: Status and optional tracking code
    else Unverified or limited
        D-->>R: Empty result
    end
    R->>D: Reserve reply and recheck conversation
    D-->>R: Verified recipient if still eligible
    R->>M: Send to authorized test sender
```

## Conversation lifecycle

```mermaid
stateDiagram-v2
    [*] --> NEW
    NEW --> AI_ACTIVE: Start AI handling
    NEW --> WAITING_FOR_AGENT: Direct escalation
    AI_ACTIVE --> WAITING_FOR_AGENT: Escalate and pause AI
    WAITING_FOR_AGENT --> HUMAN_ACTIVE: Agent claims conversation
    HUMAN_ACTIVE --> WAITING_FOR_AGENT: Release assignment
    WAITING_FOR_AGENT --> AI_ACTIVE: Staff resumes AI
    HUMAN_ACTIVE --> AI_ACTIVE: Staff resumes AI
    HUMAN_ACTIVE --> RESOLVED: Agent resolves
    RESOLVED --> WAITING_FOR_AGENT: Customer replies
    RESOLVED --> CLOSED: Staff closes
    CLOSED --> [*]
```

## Human handoff

```mermaid
sequenceDiagram
    participant C as Customer
    participant DB as Supabase
    participant R as Responder
    participant A as Agent dashboard or CLI
    C->>DB: Request a person via signed webhook and intake
    DB->>DB: Queue request and increment version
    R->>DB: Reserve one queue notice
    R->>C: Acknowledge through Meta
    DB-->>A: Realtime event triggers an authorized inbox refresh
    A->>DB: Sign in and claim waiting chat
    C->>DB: Further messages are saved
    A->>DB: Server verifies ownership and reserves reply
    A->>C: Send human reply through Meta
    A->>DB: Resume and record cutoff time
    R->>DB: Check state and cutoff for next text
```

### Analytics

```mermaid
flowchart LR
  A[Dashboard] -->|7 or 30 days| B{Admin role in Supabase?}
  B -->|No| C[Access denied]
  B -->|Yes| D[support_analytics]
  M[WhatsApp messages] --> D
  S[Conversation states] --> D
  D -->|Counts and timing| A
```

### Conversation lifecycle

```mermaid
stateDiagram-v2
  [*] --> NEW: First customer message
  NEW --> AI_ACTIVE: Automated reply
  NEW --> WAITING_FOR_AGENT: Human requested
  AI_ACTIVE --> WAITING_FOR_AGENT: Human requested or AI paused
  WAITING_FOR_AGENT --> HUMAN_ACTIVE: Take over
  HUMAN_ACTIVE --> WAITING_FOR_AGENT: Return to queue
  HUMAN_ACTIVE --> AI_ACTIVE: Resume AI
  HUMAN_ACTIVE --> RESOLVED: Resolve
  RESOLVED --> WAITING_FOR_AGENT: Customer writes back
  RESOLVED --> CLOSED: Admin closes chat
  CLOSED --> [*]
```

A closed thread stays archived. The next customer message creates a separate thread.

### Products and knowledge

```mermaid
flowchart LR
  UI[Store form] --> API[Next.js admin check]
  API -->|SKU, price, quantity| P[(products)]
  API -->|Example question| E[Local Qwen3 embedding]
  E -->|1024 numbers| API
  API -->|Vector and approved answers| K[(policy_chunks)]
  W[Customer message] --> R[Responder]
  R -->|Active catalog| P
  R -->|Policy question| E
  R -->|Nearest active examples by language| K
  P -->|Price and availability| R
  K -->|Approved facts| R
```

### Reply recovery

```mermaid
flowchart TD
  A[Saved customer message] --> B[Generate answer with bounded retries]
  B -->|Unusable or unavailable| C{Still current and unreserved?}
  C -->|Yes| D[Waiting for agent]
  C -->|No| E[Stop]
  B -->|Valid| F[Reserve once]
  F -->|Approved| G[Send to WhatsApp once]
  G -->|Timeout or uncertain| H[Manual delivery check]
  G -->|Accepted| I[Record same Meta ID with bounded retries]
  I -->|Success| J[Saved]
  I -->|Exhausted| K[Check receipt without resending]
```

### Service health

```mermaid
flowchart LR
  UI[Visible Health tab] -->|Refresh or 60 seconds| API[GET /api/health]
  API --> Auth{Supabase admin check}
  Auth -->|Denied or unavailable| Stop[Hide results]
  Auth -->|Passed| Checks[Parallel read-only checks]
  Checks --> Meta[WhatsApp phone ID]
  Checks --> Local[Webhook and tunnel]
  Checks --> Worker[n8n and responder]
  Checks --> Models[Ollama model list]
  Checks -->|Status and timing| UI
```
