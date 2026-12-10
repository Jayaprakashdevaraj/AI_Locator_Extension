# ADR-002: Local companion REST API

- Status: Accepted (Phase 0)
- Context: Architecture §6.1 and §13.3 note that an extension cannot safely hold high-value secrets, read local folders or run builds. The project owner also requires every phase to be manually verifiable with Postman.
- Decision: Engines (locator, LLM gateway, project analysis, generation, validation) live in a local Node.js (Fastify) service, `apps/companion`. The extension handles browser-only work (picking, live DOM checks) and calls the companion.
- Security constraints (non-negotiable):
  - Bind `127.0.0.1` only; host is not configurable.
  - Bearer token (32 random bytes) in the per-user data directory; constant-time comparison.
  - Host-header and Origin allow-lists; CORS only for configured `chrome-extension://` origins.
  - Auth before body parsing; 1 MB body limit; JSON only; strict Zod schemas.
  - Uniform error envelope (architecture §15 codes); no stack traces; secrets redacted from logs.
- Consequences: Users must run the companion for AI/project features. Contracts are shared through `@ai-locator/shared` and versioned (`CONTRACT_VERSION`).
