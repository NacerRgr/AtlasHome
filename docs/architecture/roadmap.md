# Implementation roadmap

Complete and test each milestone before starting the next one. Use fictional store data and Meta test recipients. Provisioning or deploying external services and purchasing infrastructure require approval.

| Milestone | Build | Acceptance |
| --- | --- | --- |
| 0. Local infrastructure | Verify prerequisites, start Compose n8n and native Ollama, download Qwen3 4B, and verify cloudflared. | n8n is ready on loopback. A request from its container reaches Ollama and returns a model reply. The tunnel CLI reports its version. |
| 1. Data and staff access | Write Supabase migrations and seed a fictional store. Add Auth, agent/admin roles, RLS, and state transition functions. | A clean migration and seed pass. Unauthenticated users and agents outside the allowed scope cannot read protected records or change roles. Cross-role and concurrent transition tests pass. |
| 2. WhatsApp transport | Add the callback-only listener, short-lived test tunnel, n8n transport workflows, and durable inbox and outbox. | With approved Meta assets, a real test-number exchange records the inbound message and delivers the outbound reply. Invalid signatures, duplicate deliveries, status callbacks, and transient failures pass tests. |
| 3. Multilingual support | Add conversation memory, retrieval and citations, English/French/Arabic routing, catalog and stock lookups, and verified order tracking. | Fixtures in all three languages produce grounded responses. Unverified orders reveal no details, and low-confidence or unsupported cases hand off. |
| 4. Agent dashboard | Build the inbox, conversation view, role management, assignment, reply, and pause/resume actions. Use Supabase Realtime for authorized updates. | Two sessions see permitted updates. Concurrent claims yield one owner, and handoff tests cover an AI response already being generated. |
| 5. Analytics and portfolio demo | Add basic analytics and document the end-to-end demo with fictional records. | Analytics match fixture counts and timings. Demonstrate a WhatsApp exchange, verified order lookup, low-confidence escalation, human reply, and AI resume. |
