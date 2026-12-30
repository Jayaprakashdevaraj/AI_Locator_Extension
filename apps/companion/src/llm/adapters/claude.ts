import Anthropic from '@anthropic-ai/sdk';
import { LLM_LIMITS } from '@ai-locator/shared';
import { LlmError } from '../llm-error.js';
import type {
  AdapterOptions,
  GenerateRequest,
  GenerateResult,
  LlmProviderAdapter,
} from '../types.js';
import { mapSdkError } from './map-sdk-error.js';

const BASE_URL = 'https://api.anthropic.com';
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/** Claude adapter, official SDK (@anthropic-ai/sdk). */
export function createClaudeAdapter(options: AdapterOptions): LlmProviderAdapter {
  const client = new Anthropic({
    apiKey: options.apiKey,
    authToken: null, // never pick up ANTHROPIC_AUTH_TOKEN or a CLI profile from the environment
    baseURL: BASE_URL,
    maxRetries: 0, // the gateway owns retries (budget- and Retry-After-aware)
    timeout: options.timeoutMs,
    fetch: options.fetch,
  });
  const fail = (err: unknown): Error => mapSdkError('claude', err, Anthropic);

  return {
    id: 'claude',

    async listModels(signal) {
      try {
        const page = await client.models.list({ limit: LLM_LIMITS.maxLiveModels }, { signal });
        return page.data.filter((m) => m.lifecycle !== 'retired').map((m) => m.id);
      } catch (err) {
        throw fail(err);
      }
    },

    async generate(request: GenerateRequest): Promise<GenerateResult> {
      const base = {
        model: request.model.id,
        max_tokens: request.maxOutputTokens,
        system: request.system,
        messages: [{ role: 'user' as const, content: request.user }],
        output_config: {
          format: { type: 'json_schema' as const, schema: request.jsonSchema },
          effort: 'medium' as const,
        },
      };
      try {
        // Server-side refusal fallback re-runs a declined request on another CLAUDE model in the
        // same call; it never leaves this provider. Models without fallbacks run alone.
        const message = request.claudeRefusalFallback
          ? await client.beta.messages.create(
              { ...base, betas: [FALLBACK_BETA], fallbacks: 'default' },
              { signal: request.signal },
            )
          : await client.messages.create(base, { signal: request.signal });

        if (message.stop_reason === 'refusal') throw new LlmError('LLM_REFUSED', 'claude');
        if (message.stop_reason === 'max_tokens') {
          throw new LlmError('LLM_OUTPUT_TRUNCATED', 'claude');
        }
        const text = message.content
          .map((block) => (block.type === 'text' ? block.text : ''))
          .join('');
        const u = message.usage;
        return {
          text,
          servedModel: message.model,
          inputTokens:
            u.input_tokens +
            (u.cache_creation_input_tokens ?? 0) +
            (u.cache_read_input_tokens ?? 0),
          outputTokens: u.output_tokens,
        };
      } catch (err) {
        throw fail(err);
      }
    },
  };
}
