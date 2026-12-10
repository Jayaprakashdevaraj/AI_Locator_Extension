# ADR-003: Secret storage

- Status: Accepted (Phase 0), to be extended in Phase 3
- Context: Architecture §13.3 says `chrome.storage.local` is not a secure secret vault.
- Decision:
  - The extension never stores provider API keys or tokens.
  - Non-secret settings live in the companion (`settings.json`); the settings schema rejects unknown fields, so a key cannot be stored there by mistake.
  - The companion auth token is stored in the per-user data directory (`%LOCALAPPDATA%\ai-locator-companion` on Windows).
  - Provider API keys (Phase 3) will use the OS credential store (Windows Credential Manager / macOS Keychain / libsecret). An encrypted-file fallback must be explicitly chosen by the user.
- Consequences: Same-user local processes remain in the threat boundary (documented residual risk).
