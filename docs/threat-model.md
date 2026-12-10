# Threat Model (Phase 0 baseline)

Scope: browser extension (MV3) + local companion API on `127.0.0.1:47615`. Updated each phase.

## Trust boundaries

| Boundary                                | Untrusted side                             | Control                                                                                                                                                        |
| --------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web page ↔ content script               | Page DOM, page scripts                     | Isolated world; agent accepts messages only from `chrome.runtime.id`; replies validated by Zod in the service worker; no page text/form values read in Phase 0 |
| Content script ↔ service worker         | Content scripts (run inside hostile pages) | Service worker accepts commands only from the side panel URL of this extension; content-script senders (`sender.tab`) rejected                                 |
| Other extensions / websites ↔ extension | Everything external                        | No `onMessageExternal`, no `externally_connectable`, no `web_accessible_resources`                                                                             |
| Browser websites ↔ companion            | Any site the user visits                   | Host allow-list (DNS rebinding), Origin allow-list (`chrome-extension://<id>` only), bearer token, CORS limited to the extension                               |
| Local processes ↔ companion             | Other local users / malware                | Loopback bind only (not configurable); 256-bit token in per-user data dir (`0600` on POSIX, user-profile ACL on Windows)                                       |
| Companion ↔ clients                     | Request payloads                           | Auth before body parsing, 1 MB body limit, JSON only, strict Zod schemas (unknown keys rejected), rate limit                                                   |

## Threats and mitigations (STRIDE summary)

| Threat                                         | Mitigation                                                                                       | Status              |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------- |
| Website calls companion (CSRF / DNS rebinding) | Host + Origin allow-lists, token required, no cookies                                            | Implemented, tested |
| Token theft from logs                          | Token never logged; `authorization` redacted; printed only by explicit CLI command               | Implemented, tested |
| Token brute force                              | 256-bit entropy, constant-time compare, rate limit                                               | Implemented         |
| Malicious message to service worker            | Sender verification + Zod discriminated unions                                                   | Implemented, tested |
| Spoofed content-script reply                   | Reply schema validation, minimal fields                                                          | Implemented, tested |
| XSS in side panel                              | React text rendering only, no `dangerouslySetInnerHTML`, CSP `script-src 'self'`, no remote code | Implemented         |
| Info disclosure via errors                     | Uniform error envelope, no stack traces, parser errors generalised                               | Implemented, tested |
| Lost/torn settings writes                      | Atomic temp+rename, serialised writes, `If-Match` revision                                       | Implemented, tested |
| Secrets stored in settings                     | Schema rejects unknown keys (e.g. `apiKey`)                                                      | Implemented, tested |
| Vulnerable dependencies                        | Exact pinned versions, lockfile, `npm audit` gate in CI, `--ignore-scripts` in CI                | Implemented         |
| Prompt injection via DOM/repo                  | Treat as data, never instructions                                                                | Phase 3+            |
| ZIP path traversal / bombs                     | Size, path and type limits                                                                       | Phase 5             |
| Unauthorised provider fallback                 | Provider allow-list                                                                              | Phase 3             |

## Residual risks (accepted for Phase 0)

- A local process running as the same OS user can read the token file. This is inherent to any per-user local service; OS credential-store integration is planned with provider keys (Phase 3).
- `activeTab` is revoked on navigation; Phase 1 will introduce per-site optional host permissions requested at the moment of inspection.
- Companion is HTTP on loopback; traffic never leaves the machine, so TLS is not used.
