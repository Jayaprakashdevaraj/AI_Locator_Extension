# ADR-006: Unified LLM Gateway in the companion

- Status: Accepted (Phase 3)
- Context: Architecture §7.13, §12–§14. Three providers (OpenAI, Claude, Groq) must be usable
  interchangeably, with consent, budgets, retries and fallback, and without exposing API keys or
  sending page data anywhere the user did not approve.

## Decision

1. **Placement.** The gateway lives in the companion (`apps/companion/src/llm`), consistent with
   ADR-002/ADR-005. The extension never talks to a provider and never holds a key.
2. **Official SDKs, one adapter each** (`@anthropic-ai/sdk`, `openai`, `groq-sdk`, exact versions).
   Every adapter implements `listModels` + `generate`. SDK retries are disabled (`maxRetries: 0`);
   the gateway owns retries so it can respect budgets and `Retry-After`.
3. **Egress allow-list.** Each SDK client receives a `fetch` that reaches exactly one HTTPS host
   (`api.anthropic.com`, `api.openai.com`, `api.groq.com`) and refuses redirects. Environment
   overrides (`ANTHROPIC_BASE_URL`, `OPENAI_ORG_ID`, …) are neutralised by explicit options.
4. **Normalised errors.** Provider failures map to `LLM_*` codes with our own messages; provider
   messages are never forwarded (some echo part of the key). `Retry-After` is returned as a header.
5. **Structured output, verified locally.** A reduced JSON schema (types, enums, `required`,
   `additionalProperties: false`) is sent using each provider's strict structured-output mode. The
   reply is then parsed and validated against the full Zod schema (lengths, counts, patterns) and
   every element reference is checked against the inspection. Any failure → `GEN_INVALID_OUTPUT`;
   invalid output is never retried automatically and never partially used.
6. **Model catalogue.** `src/llm/catalog.ts` is versioned (`CATALOG_VERSION`) with prices verified
   on a date. Only catalogue models can be selected, because budgets need a known price. The live
   model list is shown alongside (`available`), never used to add unpriced models.
7. **Consent.** When `privacy.requireConsentBeforeAiTransmission` is on (default), a parse request
   must carry `consent.destinations` naming the exact provider + model. `POST /ai/preview` returns
   the payload, destinations, cost estimate and a ready-made `consentTemplate`; it sends nothing.
8. **Fallback.** Cross-provider fallback needs all of: `settings.llm.allowFallback`, the request's
   `allowFallback`, a configured secondary, and (with consent on) the secondary in the consent.
   It triggers only on provider outages (rate limit, timeout, 5xx, quota), never on refusals, bad
   output or configuration errors (missing key). If the secondary is not authorised the request
   stops with `LLM_FALLBACK_NOT_AUTHORIZED` and nothing else is sent.
   **Claude refusal fallback** (`claudeRefusalFallback`, default on, user-approved) uses
   Anthropic's server-side fallback (`fallbacks: "default"`): a declined request is re-run on
   another Claude model inside the same call. It never leaves Anthropic; the serving model is
   reported in `servedBy.model` and priced in the usage ledger.
9. **Budgets.** Before each provider call (including retries) the worst-case cost
   (estimated input + full output allowance) is checked against daily/monthly USD and daily request
   limits, counting in-flight reservations, so concurrent requests cannot jointly overspend.
   Actual token counts replace the estimate in the ledger. Token estimate: characters ÷ 4.
10. **Mock provider.** A deterministic offline provider, enabled only by
    `COMPANION_ENABLE_MOCK_PROVIDER=true`, exercises every path (errors, timeouts, bad output)
    without network or cost.

## Consequences

- Prices and model ids drift: the catalogue must be reviewed and `CATALOG_VERSION` bumped.
  OpenAI context windows were not published on the pricing page (recorded as `null`).
- Groq Llama models have no public per-token price ("contact sales") and are therefore excluded.
- Estimates are deliberately pessimistic (full output allowance), so a budget can block a request
  that would in fact have fitted.
