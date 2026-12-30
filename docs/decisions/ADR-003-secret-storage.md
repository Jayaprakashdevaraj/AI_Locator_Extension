# ADR-003: Secret storage

- Status: Accepted (Phase 0), extended in Phase 3
- Context: Architecture §13.3 says `chrome.storage.local` is not a secure secret vault.
- Decision:
  - The extension never stores provider API keys or tokens.
  - Non-secret settings live in the companion (`settings.json`); the settings schema rejects unknown fields, so a key cannot be stored there by mistake.
  - The companion auth token is stored in the per-user data directory (`%LOCALAPPDATA%\ai-locator-companion` on Windows).
  - Provider API keys use the OS credential store (Windows Credential Manager / macOS Keychain /
    Secret Service) via `@napi-rs/keyring`, service name `ai-locator-companion`, account = provider id.
  - **No file fallback** (decided in Phase 3): if the credential store is unavailable, saving or
    using a key fails with `503 LLM_KEYSTORE_UNAVAILABLE`.
  - Keys are write-only over HTTP (`PUT /llm/providers/:id/key`); no endpoint returns a key or any
    part of it. `llm-keys.meta.json` stores only the time a key was set.
  - Keys can also be set from a terminal (`npm run companion:key -- set claude`) with hidden
    input, never from command-line arguments.
  - A key is read from the store immediately before each provider call and not cached.
- Consequences: Same-user local processes remain in the threat boundary (documented residual risk).
