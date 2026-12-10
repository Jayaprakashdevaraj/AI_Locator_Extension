# ADR-001: Manifest V3, Chromium-first, Side Panel UI

- Status: Accepted (Phase 0)
- Context: Architecture §3.1 decisions 1–2. Chrome/Edge/Brave share the Chromium extension platform.
- Decision: Build a Manifest V3 extension targeting Chrome ≥ 116 (`chrome.sidePanel` APIs). Primary UI is the Side Panel with **Code Generator** and **Settings** tabs. Browser APIs are only touched in thin entry files (`service-worker.ts`, `content-agent.ts`); logic is injected with dependencies so it is unit-testable and portable.
- Permissions: `sidePanel`, `activeTab`, `scripting`, host permission for the companion only. No `<all_urls>`, no `tabs`, no `storage` until a phase needs it.
- Consequences: Edge support is expected but must be verified in Phase 6 before it is claimed. Content script is injected on demand (not declared), so pages are untouched until the user acts.
