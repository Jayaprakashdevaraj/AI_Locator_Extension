# ADR-004: Per-site permissions and element capture

- Status: Accepted (Phase 1)
- Context: `activeTab` is revoked on every navigation, which breaks inspection of real apps. A blanket `<all_urls>` host permission violates least privilege (architecture §13.2).
- Decision:
  - Declare `optional_host_permissions: ["http://*/*", "https://*/*"]`. When the user clicks **Inspect**, request access for **that site only** (`https://host/*`). Chrome shows its own consent prompt. Users can revoke at any time from Chrome's extension settings.
  - `activeTab` stays so the panel can learn the current site's origin after a toolbar click.
  - The content script is injected on demand (never declared in the manifest), top frame only. Nested frames are deferred to Phase 6.
  - Element extraction uses one shared, DOM-standard implementation (`@ai-locator/shared/dom/extract`) in both the content script and the companion (jsdom), so live and pasted HTML produce identical structures.
  - Redaction runs three times: in the page (before data leaves), in the side panel, and in the companion.
  - Inspection sessions live in companion memory only (TTL, caps). Nothing about inspected pages is written to disk.
  - The companion token is stored in `chrome.storage.session` (memory, trusted contexts only), so it is re-entered after a browser restart. This trades convenience for not persisting a credential.
- Consequences: The first inspection on each site shows a Chrome permission prompt. Pasted HTML cannot verify frame access, so it is always reported as `unknown`.
