# Phase 3 manual test guide: AI Gateway and instruction engine

Collection: `docs/postman/phase-3.postman_collection.json` (39 requests, 80 assertions).

## 1. Setup (once)

1. In `apps/companion/.env` add `COMPANION_ENABLE_MOCK_PROVIDER=true` (keep your existing
   `COMPANION_ALLOWED_ORIGINS`).
2. `npm install` (new dependencies: provider SDKs and `@napi-rs/keyring`).
3. `npm run companion:start`. Settings saved in Phase 0–2 are upgraded automatically.
4. `npm run companion:postman` → import the printed file (Environments → Import) and select
   **AI Locator (local)** (top right). It holds the base URL and token for every collection.
5. Import the collection and run folders **0 → 7, then 9**, in order (Collection Runner, or one
   request at a time). Every request has tests; all should pass.
6. Folder **8** sends one real request to Claude Haiku 5.5. A typical run costs well under
   $0.01, and at most $0.004 at the worst-case estimate. Run it on purpose, after storing a key
   (step 4 of section 3).

Headers on every request: `Authorization: Bearer {{token}}`, plus `Content-Type: application/json`
when there is a body. Settings updates also need `If-Match: "<revision>"`; the collection's
pre-request scripts set it for you.

## 2. Endpoints

| Method  | Path                                               | Body                                                       | Success                                                                          | Typical errors                                                                                                                                                              |
| ------- | -------------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET     | `/api/v1/llm/providers`                            | —                                                          | 200 providers, key status (never the key), health, `keyStore`                    | —                                                                                                                                                                           |
| PUT     | `/api/v1/llm/providers/{openai\|claude\|groq}/key` | `{"apiKey":"sk-ant-…"}`                                    | 200 `{provider,keyConfigured,keyUpdatedAt}`                                      | 400 `LLM_INVALID_KEY_FORMAT`, 503 `LLM_KEYSTORE_UNAVAILABLE`                                                                                                                |
| DELETE  | `/api/v1/llm/providers/{id}/key`                   | —                                                          | 204                                                                              | —                                                                                                                                                                           |
| POST    | `/api/v1/llm/providers/{id}/test`                  | —                                                          | 200 `{ok,latencyMs,liveModelCount}` (lists models: no token cost)                | 409 `LLM_KEY_MISSING`, 424 `LLM_INVALID_KEY`                                                                                                                                |
| GET     | `/api/v1/llm/providers/{id}/models`                | —                                                          | 200 catalogue models with price, `available`, `selected`, `defaultFor`           | —                                                                                                                                                                           |
| GET/PUT | `/api/v1/settings`                                 | full settings                                              | 200                                                                              | 400 `LLM_MODEL_NOT_ALLOWED`, 404 `LLM_PROVIDER_DISABLED`, 412/428                                                                                                           |
| POST    | `/api/v1/ai/preview`                               | `{instruction, inspectionId, elementIds?, allowFallback?}` | 200 destinations, exact payload, estimate, `consentTemplate`. **Sends nothing.** | 422 `SECURITY_SECRET_DETECTED`, 409 `LLM_PROVIDER_NOT_CONFIGURED`                                                                                                           |
| POST    | `/api/v1/ai/instructions/parse`                    | preview body + `consent`                                   | 200 `{plan, servedBy, fallbackUsed, attempts, usage, warnings}`                  | 403 `LLM_CONSENT_REQUIRED` / `LLM_FALLBACK_NOT_AUTHORIZED`, 402 `LLM_BUDGET_EXCEEDED`, 429 `LLM_RATE_LIMITED` (+`Retry-After`), 502 `GEN_INVALID_OUTPUT`, 504 `LLM_TIMEOUT` |
| GET     | `/api/v1/llm/usage?period=day\|month\|all`         | —                                                          | 200 totals, by provider/model/feature, budget status                             | 400                                                                                                                                                                         |
| DELETE  | `/api/v1/llm/usage`                                | —                                                          | 204                                                                              | —                                                                                                                                                                           |

New settings fields (`settings.llm`):

```json
{
  "primaryProvider": "claude",
  "secondaryProvider": "groq",
  "costPreference": "balanced",
  "models": { "openai": null, "claude": "claude-haiku-5-5", "groq": null, "mock": null },
  "allowFallback": false,
  "claudeRefusalFallback": true,
  "budget": { "dailyUsd": 5, "monthlyUsd": 50, "maxRequestsPerDay": 500, "warnAtPercent": 80 }
}
```

`null` model = catalogue default for the cost preference; `null` limit = no limit of that kind.

Parse body example:

```json
{
  "instruction": "Enter a username, then click Login",
  "inspectionId": "<from POST /inspections>",
  "elementIds": ["<optional; default: all elements of the inspection>"],
  "allowFallback": false,
  "consent": {
    "acknowledged": true,
    "destinations": [{ "provider": "claude", "model": "claude-haiku-5-5" }]
  }
}
```

## 3. What to check by hand (beyond the collection's tests)

1. **Keys never come back.** After 1.x requests, search the responses and the companion
   console: the key text never appears.
2. **Credential store.** Store a key with `npm run companion:key -- set claude`. Open Windows
   _Credential Manager → Windows Credentials_: there is an entry for `ai-locator-companion`.
   `npm run companion:key -- delete claude` removes it.
3. **No logging of content.** The companion console shows `instruction parsed` with provider,
   model, step count and cost, but never the instruction, page text or model reply.
4. **Real provider (folder 8).** Store a key, then run 8.2 → 8.5. Check `servedBy`, `usage.costUsd`
   and the Anthropic Console usage page for the same request.
5. **Mock disabled.** Set `COMPANION_ENABLE_MOCK_PROVIDER=false` and restart. `POST
/llm/providers/mock/test` → 404 `LLM_PROVIDER_DISABLED`; selecting mock in settings → 404.

## 4. Extension UI

Rebuild (`npm run build`) and reload the unpacked extension.

1. **Settings → LLM providers & API keys:** Load providers. Paste a key, then **Save**. The field
   clears and the badge says _key set_. **Test connection** shows latency and model count; a bad
   key shows `LLM_INVALID_KEY`.
2. **Settings → AI routing, privacy & budget:** choose a primary provider and model (prices are
   shown), optional secondary, fallback switch, Claude refusal-fallback switch, consent switch and
   budgets. Save shows a new revision. Choosing a secondary equal to the primary is not offered.
3. **Settings → AI usage & cost:** shows today, this month or all kept history, with warnings at
   the threshold you set.
4. **Code Generator → Instruction:** select elements on a test page (sync on), type an
   instruction and press **Preview**. Check the destination host, the cost and _Exact text that will
   be sent_, then press **Send**. The plan table lists actions against your selected elements, plus
   assumptions and questions. Changing the instruction hides the old preview, and **Send** is only
   available from a fresh preview.
