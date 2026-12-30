import { describe, expect, it } from 'vitest';
import { ModelPlanSchema } from '@ai-locator/shared';
import { createClaudeAdapter } from '../src/llm/adapters/claude.js';
import { createGroqAdapter } from '../src/llm/adapters/groq.js';
import { createOpenAiAdapter } from '../src/llm/adapters/openai.js';
import { findModel } from '../src/llm/catalog.js';
import { createGuardedFetch, EgressBlockedError } from '../src/llm/egress.js';
import { backoffMs, LlmError, parseRetryAfterMs } from '../src/llm/llm-error.js';
import type { AdapterOptions, GenerateRequest, LlmProviderAdapter } from '../src/llm/types.js';
import { toWireSchema } from '../src/llm/wire-schema.js';

/**
 * Provider adapter contract tests: the REAL official SDKs run against a recorded-shape fake
 * fetch. They pin the wire format we send and how replies/errors are interpreted.
 */
interface Captured {
  url: string;
  method: string;
  headers: Headers;
  body: Record<string, unknown> | null;
}

function fakeFetch(respond: (req: Captured) => Response): {
  fetch: typeof fetch;
  calls: Captured[];
} {
  const calls: Captured[] = [];
  const impl = ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = new Request(input, init);
    const text = typeof init?.body === 'string' ? init.body : '';
    const captured: Captured = {
      url: request.url,
      method: request.method,
      headers: request.headers,
      body: text ? (JSON.parse(text) as Record<string, unknown>) : null,
    };
    calls.push(captured);
    return Promise.resolve(respond(captured));
  }) as typeof fetch;
  return { fetch: impl, calls };
}

const jsonResponse = (
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

const PLAN = JSON.stringify({
  summary: 's',
  steps: [{ action: 'click', elementRef: 'E1', value: null, dataKey: null, description: 'd' }],
  assumptions: [],
  clarifications: [],
});

function request(
  provider: 'claude' | 'openai' | 'groq',
  modelId: string,
  claudeRefusalFallback = false,
): GenerateRequest {
  const model = findModel(provider, modelId);
  if (!model) throw new Error(`no model ${modelId}`);
  return {
    model,
    system: 'SYSTEM',
    user: 'USER',
    jsonSchema: toWireSchema(ModelPlanSchema),
    schemaName: 'instruction_plan',
    maxOutputTokens: 8000,
    signal: AbortSignal.timeout(5000),
    claudeRefusalFallback,
  };
}

async function failure(adapter: LlmProviderAdapter, req: GenerateRequest): Promise<LlmError> {
  try {
    await adapter.generate(req);
  } catch (err) {
    if (err instanceof LlmError) return err;
    throw err;
  }
  throw new Error('expected a failure');
}

const options = (f: typeof fetch, apiKey = 'test-key'): AdapterOptions => ({
  apiKey,
  timeoutMs: 5000,
  fetch: f,
});

// ---- Claude -------------------------------------------------------------------------------

const claudeMessage = (overrides: Record<string, unknown> = {}) => ({
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: 'claude-sonnet-5-5',
  content: [{ type: 'text', text: PLAN }],
  stop_reason: 'end_turn',
  stop_sequence: null,
  usage: {
    input_tokens: 1200,
    output_tokens: 300,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  },
  ...overrides,
});

describe('Claude adapter (@anthropic-ai/sdk)', () => {
  it('sends a structured-output Messages request to api.anthropic.com', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(200, claudeMessage()));
    const result = await createClaudeAdapter(options(fetch, 'sk-ant-test')).generate(
      request('claude', 'claude-sonnet-5-5'),
    );
    const call = calls[0];
    expect(new URL(call?.url ?? '').host).toBe('api.anthropic.com');
    expect(new URL(call?.url ?? '').pathname).toBe('/v1/messages');
    // SDK 1.25 / API version 2026-10-21 sends the key as a bearer token.
    expect(call?.headers.get('authorization')).toBe('Bearer sk-ant-test');
    expect(call?.headers.get('anthropic-beta')).toBeNull();
    expect(call?.body).toMatchObject({
      model: 'claude-sonnet-5-5',
      max_tokens: 8000,
      system: 'SYSTEM',
      messages: [{ role: 'user', content: 'USER' }],
      output_config: { format: { type: 'json_schema' } },
    });
    expect(result).toEqual({
      text: PLAN,
      servedModel: 'claude-sonnet-5-5',
      inputTokens: 1200,
      outputTokens: 300,
    });
  });

  it('opts into server-side refusal fallback when enabled', async () => {
    const { fetch, calls } = fakeFetch(() =>
      jsonResponse(200, claudeMessage({ model: 'claude-opus-4-8' })),
    );
    const result = await createClaudeAdapter(options(fetch)).generate(
      request('claude', 'claude-opus-5-5', true),
    );
    expect(calls[0]?.headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
    expect(calls[0]?.body?.fallbacks).toBe('default');
    expect(result.servedModel).toBe('claude-opus-4-8');
  });

  it('maps refusal and max_tokens stop reasons', async () => {
    const refusal = fakeFetch(() =>
      jsonResponse(200, claudeMessage({ stop_reason: 'refusal', content: [] })),
    );
    expect(
      (
        await failure(
          createClaudeAdapter(options(refusal.fetch)),
          request('claude', 'claude-sonnet-5-5'),
        )
      ).code,
    ).toBe('LLM_REFUSED');
    const truncated = fakeFetch(() =>
      jsonResponse(200, claudeMessage({ stop_reason: 'max_tokens' })),
    );
    expect(
      (
        await failure(
          createClaudeAdapter(options(truncated.fetch)),
          request('claude', 'claude-sonnet-5-5'),
        )
      ).code,
    ).toBe('LLM_OUTPUT_TRUNCATED');
  });

  it.each([
    [401, 'authentication_error', 'LLM_INVALID_KEY', false],
    [402, 'billing_error', 'LLM_QUOTA_EXCEEDED', false],
    [403, 'permission_error', 'LLM_PERMISSION_DENIED', false],
    [404, 'not_found_error', 'LLM_MODEL_NOT_FOUND', false],
    [429, 'rate_limit_error', 'LLM_RATE_LIMITED', true],
    [500, 'api_error', 'LLM_PROVIDER_UNAVAILABLE', true],
    [529, 'overloaded_error', 'LLM_PROVIDER_UNAVAILABLE', true],
    [400, 'invalid_request_error', 'LLM_BAD_REQUEST', false],
  ])('maps HTTP %i (%s) to %s', async (status, type, code, retryable) => {
    const { fetch } = fakeFetch(() =>
      jsonResponse(
        status,
        { type: 'error', error: { type, message: 'Invalid x-api-key sk-ant-SECRETSECRET' } },
        { 'retry-after': '7' },
      ),
    );
    const err = await failure(
      createClaudeAdapter(options(fetch)),
      request('claude', 'claude-sonnet-5-5'),
    );
    expect(err.code).toBe(code);
    expect(err.retryable).toBe(retryable);
    expect(err.message).not.toContain('SECRET'); // provider messages are never passed through
    if (status === 429) expect(err.retryAfterMs).toBe(7000);
  });

  it('lists live models, skipping retired ones', async () => {
    const { fetch, calls } = fakeFetch(() =>
      jsonResponse(200, {
        data: [
          {
            id: 'claude-opus-5-5',
            lifecycle: 'active',
            type: 'model',
            display_name: 'x',
            created_at: '2026-01-01T00:00:00Z',
          },
          {
            id: 'claude-2',
            lifecycle: 'retired',
            type: 'model',
            display_name: 'y',
            created_at: '2023-01-01T00:00:00Z',
          },
        ],
        has_more: false,
        first_id: null,
        last_id: null,
      }),
    );
    const models = await createClaudeAdapter(options(fetch)).listModels(AbortSignal.timeout(5000));
    expect(models).toEqual(['claude-opus-5-5']);
    expect(new URL(calls[0]?.url ?? '').pathname).toBe('/v1/models');
  });
});

// ---- OpenAI / Groq ------------------------------------------------------------------------

const completion = (
  overrides: Record<string, unknown> = {},
  message: Record<string, unknown> = {},
) => ({
  id: 'c1',
  object: 'chat.completion',
  created: 1,
  model: 'gpt-6.1-terra',
  choices: [
    {
      index: 0,
      finish_reason: 'stop',
      message: { role: 'assistant', content: PLAN, refusal: null, ...message },
    },
  ],
  usage: { prompt_tokens: 900, completion_tokens: 200, total_tokens: 1100 },
  ...overrides,
});

describe.each([
  ['openai', createOpenAiAdapter, 'gpt-6.1-terra', 'api.openai.com', '/v1/chat/completions'],
  ['groq', createGroqAdapter, 'openai/gpt-oss-120b', 'api.groq.com', '/openai/v1/chat/completions'],
] as const)('%s adapter (official SDK)', (provider, create, modelId, host, path) => {
  it('sends a strict json_schema chat completion with a bearer key', async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse(200, completion({ model: modelId })));
    const result = await create(options(fetch, 'key-123')).generate(request(provider, modelId));
    const call = calls[0];
    const url = new URL(call?.url ?? '');
    expect(url.host).toBe(host);
    expect(url.pathname).toBe(path);
    expect(call?.headers.get('authorization')).toBe('Bearer key-123');
    expect(call?.body).toMatchObject({
      model: modelId,
      max_completion_tokens: 8000,
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'instruction_plan', strict: true },
      },
      messages: [
        { role: 'system', content: 'SYSTEM' },
        { role: 'user', content: 'USER' },
      ],
    });
    expect(result).toMatchObject({
      text: PLAN,
      inputTokens: 900,
      outputTokens: 200,
      servedModel: modelId,
    });
  });

  it('maps refusal, content filter and length', async () => {
    const refusal = fakeFetch(() =>
      jsonResponse(200, completion({}, { content: null, refusal: 'no' })),
    );
    expect((await failure(create(options(refusal.fetch)), request(provider, modelId))).code).toBe(
      'LLM_REFUSED',
    );
    const filtered = fakeFetch(() =>
      jsonResponse(
        200,
        completion({
          choices: [
            {
              index: 0,
              finish_reason: 'content_filter',
              message: { role: 'assistant', content: '' },
            },
          ],
        }),
      ),
    );
    expect((await failure(create(options(filtered.fetch)), request(provider, modelId))).code).toBe(
      'LLM_REFUSED',
    );
    const length = fakeFetch(() =>
      jsonResponse(
        200,
        completion({
          choices: [
            { index: 0, finish_reason: 'length', message: { role: 'assistant', content: '{' } },
          ],
        }),
      ),
    );
    expect((await failure(create(options(length.fetch)), request(provider, modelId))).code).toBe(
      'LLM_OUTPUT_TRUNCATED',
    );
  });

  it('maps 429 insufficient_quota to LLM_QUOTA_EXCEEDED (not retryable) and honours retry-after-ms', async () => {
    const quota = fakeFetch(() =>
      jsonResponse(429, {
        error: { type: 'insufficient_quota', code: 'insufficient_quota', message: 'x' },
      }),
    );
    const q = await failure(create(options(quota.fetch)), request(provider, modelId));
    expect(q.code).toBe('LLM_QUOTA_EXCEEDED');
    expect(q.retryable).toBe(false);
    const limited = fakeFetch(() =>
      jsonResponse(
        429,
        { error: { type: 'requests', message: 'x' } },
        { 'retry-after-ms': '1500' },
      ),
    );
    const r = await failure(create(options(limited.fetch)), request(provider, modelId));
    expect(r.code).toBe('LLM_RATE_LIMITED');
    expect(r.retryAfterMs).toBe(1500);
  });

  it('maps a network failure to LLM_PROVIDER_UNAVAILABLE', async () => {
    const broken = (() => Promise.reject(new TypeError('fetch failed'))) as unknown as typeof fetch;
    expect((await failure(create(options(broken)), request(provider, modelId))).code).toBe(
      'LLM_PROVIDER_UNAVAILABLE',
    );
  });
});

// ---- Egress, retry helpers, wire schema ------------------------------------------------------

describe('egress guard', () => {
  const ok = (() => Promise.resolve(new Response('{}'))) as unknown as typeof fetch;

  it('allows only https to the single allowed host', async () => {
    const guarded = createGuardedFetch('api.anthropic.com', ok);
    await expect(guarded('https://api.anthropic.com/v1/messages')).resolves.toBeInstanceOf(
      Response,
    );
    await expect(guarded('https://evil.example.com/v1/messages')).rejects.toBeInstanceOf(
      EgressBlockedError,
    );
    await expect(guarded('http://api.anthropic.com/v1/messages')).rejects.toBeInstanceOf(
      EgressBlockedError,
    );
    await expect(guarded('https://api.anthropic.com:8443/v1')).rejects.toBeInstanceOf(
      EgressBlockedError,
    );
    await expect(guarded('https://api.anthropic.com.evil.com/v1')).rejects.toBeInstanceOf(
      EgressBlockedError,
    );
  });

  it('is applied to the SDK clients (a blocked request never reaches the network)', async () => {
    let reached = false;
    const base = (() => {
      reached = true;
      return Promise.resolve(new Response('{}'));
    }) as unknown as typeof fetch;
    const adapter = createClaudeAdapter(options(createGuardedFetch('api.openai.com', base)));
    await expect(adapter.generate(request('claude', 'claude-sonnet-5-5'))).rejects.toMatchObject({
      code: 'SYSTEM_INTERNAL_ERROR',
    });
    expect(reached).toBe(false);
  });
});

describe('retry helpers', () => {
  it('parses Retry-After seconds, HTTP dates and retry-after-ms', () => {
    expect(parseRetryAfterMs(new Headers({ 'retry-after': '3' }))).toBe(3000);
    expect(parseRetryAfterMs(new Headers({ 'retry-after-ms': '250' }))).toBe(250);
    const now = Date.parse('2026-12-26T10:00:00Z');
    expect(
      parseRetryAfterMs(new Headers({ 'retry-after': 'Sat, 26 Dec 2026 10:00:05 GMT' }), now),
    ).toBe(5000);
    expect(parseRetryAfterMs(new Headers({ 'retry-after': 'soon' }))).toBeUndefined();
    expect(parseRetryAfterMs(undefined)).toBeUndefined();
  });

  it('backs off exponentially with a cap and refuses very long Retry-After', () => {
    expect(backoffMs(0, undefined, () => 1)).toBe(500);
    expect(backoffMs(1, undefined, () => 1)).toBe(1000);
    expect(backoffMs(10, undefined, () => 1)).toBe(8000);
    expect(backoffMs(0, undefined, () => 0)).toBe(250);
    expect(backoffMs(0, 2000)).toBe(2000);
    expect(backoffMs(0, 60_000)).toBeUndefined();
  });
});

describe('wire schema', () => {
  it('keeps structure and drops keywords strict modes reject', () => {
    const text = JSON.stringify(toWireSchema(ModelPlanSchema));
    for (const keyword of ['maxLength', 'maxItems', 'minItems', 'pattern', '$schema']) {
      expect(text).not.toContain(`"${keyword}"`);
    }
    expect(text).toContain('"additionalProperties":false');
    expect(text).toContain('"required":["summary","steps","assumptions","clarifications"]');
  });
});
