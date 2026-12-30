import OpenAI from 'openai';
import { LLM_LIMITS } from '@ai-locator/shared';
import type { AdapterOptions, LlmProviderAdapter } from '../types.js';
import { chatCompletionBody, readCompletion } from './chat-completions.js';
import { mapSdkError } from './map-sdk-error.js';

/** OpenAI adapter, official SDK (openai), Chat Completions with strict JSON-schema output. */
export function createOpenAiAdapter(options: AdapterOptions): LlmProviderAdapter {
  const client = new OpenAI({
    apiKey: options.apiKey,
    baseURL: 'https://api.openai.com/v1',
    organization: null, // ignore OPENAI_ORG_ID / OPENAI_PROJECT_ID from the environment
    project: null,
    maxRetries: 0,
    timeout: options.timeoutMs,
    fetch: options.fetch,
  });
  const fail = (err: unknown): Error => mapSdkError('openai', err, OpenAI);

  return {
    id: 'openai',
    async listModels(signal) {
      try {
        const page = await client.models.list({ signal });
        return page.data.slice(0, LLM_LIMITS.maxLiveModels * 5).map((m) => m.id);
      } catch (err) {
        throw fail(err);
      }
    },
    async generate(request) {
      try {
        const completion = await client.chat.completions.create(chatCompletionBody(request), {
          signal: request.signal,
        });
        return readCompletion('openai', completion);
      } catch (err) {
        throw fail(err);
      }
    },
  };
}
