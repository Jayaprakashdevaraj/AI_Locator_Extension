import type { CatalogModel, CostPreference, LlmProviderId } from '@ai-locator/shared';

/**
 * Versioned model catalogue (architecture §14.3: "maintain through provider APIs or a versioned
 * configuration"). Only models listed here can be selected, because budget enforcement needs a
 * known price. Prices are USD per million tokens, standard tier, short context.
 *
 * Bump CATALOG_VERSION whenever a model or price changes. Verify against:
 *  - https://platform.claude.com/docs/en/about-claude/pricing
 *  - https://developers.openai.com/api/docs/pricing
 *  - https://console.groq.com/docs/models
 */
export const CATALOG_VERSION = '2026-12-26.1';
export const PRICES_VERIFIED_AT = '2026-12-26';

export interface ProviderCatalog {
  displayName: string;
  /** null for the offline mock. */
  endpointHost: string | null;
  defaults: Record<CostPreference, string>;
  models: readonly CatalogModel[];
}

const strict = 'json-schema-strict' as const;

export const CATALOG: Readonly<Record<LlmProviderId, ProviderCatalog>> = Object.freeze({
  claude: {
    displayName: 'Claude (Anthropic)',
    endpointHost: 'api.anthropic.com',
    defaults: {
      'low-cost': 'claude-haiku-5-5',
      balanced: 'claude-sonnet-5-5',
      quality: 'claude-opus-5-5',
    },
    models: [
      {
        id: 'claude-opus-5-5',
        displayName: 'Claude Opus 5.5',
        tier: 'quality',
        pricing: { inputUsdPerMTok: 4, outputUsdPerMTok: 20 },
        contextWindow: 1_000_000,
        maxOutputTokens: 128_000,
        structuredOutput: strict,
        notes: null,
      },
      {
        id: 'claude-sonnet-5-5',
        displayName: 'Claude Sonnet 5.5',
        tier: 'balanced',
        pricing: { inputUsdPerMTok: 2, outputUsdPerMTok: 10 },
        contextWindow: 1_000_000,
        maxOutputTokens: 128_000,
        structuredOutput: strict,
        notes: null,
      },
      {
        id: 'claude-haiku-5-5',
        displayName: 'Claude Haiku 5.5',
        tier: 'low-cost',
        pricing: { inputUsdPerMTok: 0.1, outputUsdPerMTok: 0.5 },
        contextWindow: 1_000_000,
        maxOutputTokens: 128_000,
        structuredOutput: strict,
        notes: 'Price shown is for prompts up to 100K tokens (requests here are far smaller).',
      },
    ],
  },
  openai: {
    displayName: 'OpenAI',
    endpointHost: 'api.openai.com',
    defaults: { 'low-cost': 'gpt-6-luna', balanced: 'gpt-6.1-terra', quality: 'gpt-6.3-astra' },
    models: [
      {
        id: 'gpt-6.3-astra',
        displayName: 'GPT-6.3 Astra',
        tier: 'quality',
        pricing: { inputUsdPerMTok: 8, outputUsdPerMTok: 40 },
        contextWindow: null,
        maxOutputTokens: null,
        structuredOutput: strict,
        notes:
          'Context window not published on the pricing page; confirm with the connection test.',
      },
      {
        id: 'gpt-6.1-terra',
        displayName: 'GPT-6.1 Terra',
        tier: 'balanced',
        pricing: { inputUsdPerMTok: 1, outputUsdPerMTok: 5 },
        contextWindow: null,
        maxOutputTokens: null,
        structuredOutput: strict,
        notes: null,
      },
      {
        id: 'gpt-6-luna',
        displayName: 'GPT-6 Luna',
        tier: 'low-cost',
        pricing: { inputUsdPerMTok: 0.1, outputUsdPerMTok: 0.5 },
        contextWindow: null,
        maxOutputTokens: null,
        structuredOutput: strict,
        notes: null,
      },
    ],
  },
  groq: {
    displayName: 'Groq',
    endpointHost: 'api.groq.com',
    defaults: {
      'low-cost': 'openai/gpt-oss-20b',
      balanced: 'openai/gpt-oss-120b',
      quality: 'openai/gpt-oss-120b',
    },
    models: [
      {
        id: 'openai/gpt-oss-120b',
        displayName: 'GPT-OSS 120B (Groq)',
        tier: 'quality',
        pricing: { inputUsdPerMTok: 0.33, outputUsdPerMTok: 0.71 },
        contextWindow: 131_072,
        maxOutputTokens: 65_536,
        structuredOutput: strict,
        notes: null,
      },
      {
        id: 'openai/gpt-oss-20b',
        displayName: 'GPT-OSS 20B (Groq)',
        tier: 'low-cost',
        pricing: { inputUsdPerMTok: 0.17, outputUsdPerMTok: 0.36 },
        contextWindow: 131_072,
        maxOutputTokens: 65_536,
        structuredOutput: strict,
        notes: null,
      },
    ],
  },
  mock: {
    displayName: 'Mock (offline test provider)',
    endpointHost: null,
    defaults: { 'low-cost': 'mock-ok', balanced: 'mock-ok', quality: 'mock-ok' },
    // Non-zero prices so budget limits can be exercised; nothing is ever billed.
    models: (
      [
        ['mock-ok', 'Always returns a valid plan'],
        ['mock-rate-limit', 'Always fails with HTTP 429 (Retry-After: 1)'],
        ['mock-unavailable', 'Always fails with HTTP 503'],
        ['mock-timeout', 'Never answers (hits the request timeout)'],
        ['mock-auth-fail', 'Fails with HTTP 401 (invalid key)'],
        ['mock-invalid-json', 'Returns text that is not JSON'],
        ['mock-wrong-schema', 'Returns JSON that does not match the plan schema'],
        ['mock-unknown-element', 'Returns a plan referencing an element that does not exist'],
        ['mock-refusal', 'Declines the request'],
        ['mock-truncated', 'Stops at the output-token limit'],
      ] as const
    ).map(([id, notes]) => ({
      id,
      displayName: id,
      tier: 'balanced' as const,
      pricing: { inputUsdPerMTok: 1, outputUsdPerMTok: 5 },
      contextWindow: 100_000,
      maxOutputTokens: 8000,
      structuredOutput: strict,
      notes,
    })),
  },
});

export function findModel(provider: LlmProviderId, modelId: string): CatalogModel | undefined {
  return CATALOG[provider].models.find((m) => m.id === modelId);
}

/** The configured model, or the catalogue default for the cost preference. */
export function resolveModelId(
  provider: LlmProviderId,
  configured: string | null,
  costPreference: CostPreference,
): string {
  return configured ?? CATALOG[provider].defaults[costPreference];
}

/** Worst-case USD cost of a request (input + full output allowance). */
export function costUsd(model: CatalogModel, inputTokens: number, outputTokens: number): number {
  const usd =
    (inputTokens * model.pricing.inputUsdPerMTok + outputTokens * model.pricing.outputUsdPerMTok) /
    1_000_000;
  return Math.round(usd * 1e8) / 1e8;
}
