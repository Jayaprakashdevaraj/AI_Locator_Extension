import Groq from 'groq-sdk';
import { LLM_LIMITS } from '@ai-locator/shared';
import type { AdapterOptions, LlmProviderAdapter } from '../types.js';
import { chatCompletionBody, readCompletion } from './chat-completions.js';
import { mapSdkError } from './map-sdk-error.js';

/** Groq adapter, official SDK (groq-sdk). */
export function createGroqAdapter(options: AdapterOptions): LlmProviderAdapter {
  const client = new Groq({
    apiKey: options.apiKey,
    baseURL: 'https://api.groq.com',
    maxRetries: 0,
    timeout: options.timeoutMs,
    fetch: options.fetch,
  });
  const fail = (err: unknown): Error => mapSdkError('groq', err, Groq);

  return {
    id: 'groq',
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
        return readCompletion('groq', completion);
      } catch (err) {
        throw fail(err);
      }
    },
  };
}
