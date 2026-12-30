import type { FastifyBaseLogger } from 'fastify';
import type { z } from 'zod';
import {
  LLM_LIMITS,
  type Attempt,
  type CatalogModel,
  type Consent,
  type CostEstimate,
  type ErrorCode,
  type LlmProviderId,
  type ProviderHealth,
  type Route,
  type Settings,
} from '@ai-locator/shared';
import { AppError, zodDetails } from '../errors.js';
import { createClaudeAdapter } from './adapters/claude.js';
import { createGroqAdapter } from './adapters/groq.js';
import { createMockAdapter } from './adapters/mock.js';
import { createOpenAiAdapter } from './adapters/openai.js';
import { CATALOG, costUsd, findModel, resolveModelId } from './catalog.js';
import { createGuardedFetch } from './egress.js';
import type { KeyStore } from './key-store.js';
import { backoffMs, LlmError } from './llm-error.js';
import type { AdapterOptions, LlmProviderAdapter } from './types.js';
import type { UsageStore } from './usage-store.js';
import { toWireSchema } from './wire-schema.js';

export type AdapterFactory = (provider: LlmProviderId, apiKey: string) => LlmProviderAdapter;

export interface GatewayOptions {
  keys: KeyStore;
  usage: UsageStore;
  log: FastifyBaseLogger;
  enableMockProvider: boolean;
  /** Injected in tests (fake providers, no network). */
  adapterFactory?: AdapterFactory;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}

export interface ResolvedRoute {
  provider: LlmProviderId;
  model: CatalogModel;
}

export interface StructuredRequest<S extends z.ZodType> {
  settings: Settings;
  primary: ResolvedRoute;
  fallback: ResolvedRoute | null;
  consent: Consent | undefined;
  feature: string;
  system: string;
  user: string;
  schema: S;
  schemaName: string;
}

export interface StructuredResult<T> {
  data: T;
  servedBy: { provider: LlmProviderId; model: string };
  fallbackUsed: boolean;
  attempts: Attempt[];
  usage: { inputTokens: number; outputTokens: number; costUsd: number; estimated: boolean };
}

const realSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms).unref();
  });

export function estimateTokens(...texts: string[]): number {
  return Math.ceil(texts.reduce((n, t) => n + t.length, 0) / 4);
}

function sameDestination(consent: Consent, route: ResolvedRoute): boolean {
  return consent.destinations.some(
    (d) => d.provider === route.provider && d.model === route.model.id,
  );
}

/** Unified LLM Gateway (architecture §7.13). */
export class LlmGateway {
  private readonly health = new Map<LlmProviderId, ProviderHealth>();
  private readonly adapterFactory: AdapterFactory;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly timeoutMs: number;

  constructor(private readonly options: GatewayOptions) {
    this.timeoutMs = options.timeoutMs ?? LLM_LIMITS.requestTimeoutMs;
    this.sleep = options.sleep ?? realSleep;
    this.adapterFactory = options.adapterFactory ?? ((p, k) => this.defaultAdapter(p, k));
  }

  // ---- Providers -------------------------------------------------------------------------

  isEnabled(provider: LlmProviderId): boolean {
    return provider !== 'mock' || this.options.enableMockProvider;
  }

  requiresKey(provider: LlmProviderId): boolean {
    return provider !== 'mock';
  }

  assertEnabled(provider: LlmProviderId): void {
    if (!this.isEnabled(provider)) {
      throw new AppError(
        404,
        'LLM_PROVIDER_DISABLED',
        'The mock provider is disabled (set COMPANION_ENABLE_MOCK_PROVIDER=true to enable it)',
      );
    }
  }

  healthOf(provider: LlmProviderId): ProviderHealth {
    return (
      this.health.get(provider) ?? {
        status: 'unknown',
        checkedAt: null,
        latencyMs: null,
        errorCode: null,
      }
    );
  }

  async keyConfigured(
    provider: LlmProviderId,
  ): Promise<{ keyConfigured: boolean; keyUpdatedAt: string | null }> {
    if (!this.requiresKey(provider)) return { keyConfigured: true, keyUpdatedAt: null };
    return this.options.keys.status(provider);
  }

  /** Cheapest real check: list models (no tokens, no cost). */
  async testConnection(provider: LlmProviderId): Promise<{ latencyMs: number; models: string[] }> {
    this.assertEnabled(provider);
    const adapter = await this.adapterFor(provider);
    const started = performance.now();
    try {
      const models = await adapter.listModels(AbortSignal.timeout(this.timeoutMs));
      const latencyMs = Math.round(performance.now() - started);
      this.setHealth(provider, 'ok', latencyMs, null);
      return { latencyMs, models };
    } catch (err) {
      this.setHealth(
        provider,
        'error',
        null,
        err instanceof AppError ? err.code : 'SYSTEM_INTERNAL_ERROR',
      );
      throw err;
    }
  }

  // ---- Routing ---------------------------------------------------------------------------

  resolveRoute(settings: Settings, provider: LlmProviderId): ResolvedRoute {
    this.assertEnabled(provider);
    const modelId = resolveModelId(
      provider,
      settings.llm.models[provider],
      settings.llm.costPreference,
    );
    const model = findModel(provider, modelId);
    if (!model) {
      throw new AppError(
        400,
        'LLM_MODEL_NOT_ALLOWED',
        `Model "${modelId}" is not in the ${provider} catalogue; choose one from GET /llm/providers/${provider}/models`,
      );
    }
    return { provider, model };
  }

  /** Primary route plus the fallback route when settings AND the request allow it. */
  routes(
    settings: Settings,
    allowFallbackForRequest: boolean,
  ): { primary: ResolvedRoute; fallback: ResolvedRoute | null } {
    const { primaryProvider, secondaryProvider, allowFallback } = settings.llm;
    if (primaryProvider === null) {
      throw new AppError(
        409,
        'LLM_PROVIDER_NOT_CONFIGURED',
        'No primary LLM provider is selected. Set settings.llm.primaryProvider first.',
      );
    }
    const primary = this.resolveRoute(settings, primaryProvider);
    const fallback =
      allowFallback &&
      allowFallbackForRequest &&
      secondaryProvider !== null &&
      this.isEnabled(secondaryProvider)
        ? this.resolveRoute(settings, secondaryProvider)
        : null;
    return { primary, fallback };
  }

  async describeRoute(route: ResolvedRoute): Promise<Route> {
    return {
      provider: route.provider,
      model: route.model.id,
      endpointHost: CATALOG[route.provider].endpointHost,
      keyConfigured: (await this.keyConfigured(route.provider)).keyConfigured,
    };
  }

  estimate(route: ResolvedRoute, system: string, user: string, schema: z.ZodType): CostEstimate {
    const inputTokens = estimateTokens(system, user, JSON.stringify(toWireSchema(schema)));
    const maxOutputTokens = Math.min(
      LLM_LIMITS.maxOutputTokens,
      route.model.maxOutputTokens ?? Infinity,
    );
    return {
      inputTokens,
      maxOutputTokens,
      maxCostUsd: costUsd(route.model, inputTokens, maxOutputTokens),
      method: 'chars-div-4',
    };
  }

  // ---- Generation ------------------------------------------------------------------------

  async generateStructured<S extends z.ZodType>(
    req: StructuredRequest<S>,
  ): Promise<StructuredResult<z.infer<S>>> {
    const consentRequired = req.settings.privacy.requireConsentBeforeAiTransmission;
    if (consentRequired && (!req.consent || !sameDestination(req.consent, req.primary))) {
      throw new AppError(
        403,
        'LLM_CONSENT_REQUIRED',
        `Consent is required before data is sent to ${req.primary.provider}/${req.primary.model.id}. ` +
          'Review POST /ai/preview and send its consentTemplate as "consent".',
      );
    }

    const attempts: Attempt[] = [];
    try {
      return await this.runRoute(req, req.primary, attempts, false);
    } catch (err) {
      if (!(err instanceof LlmError) || !err.fallbackEligible || req.fallback === null) throw err;
      if (consentRequired && (!req.consent || !sameDestination(req.consent, req.fallback))) {
        throw new AppError(
          403,
          'LLM_FALLBACK_NOT_AUTHORIZED',
          `${req.primary.provider} failed (${err.code}); fallback to ${req.fallback.provider}/` +
            `${req.fallback.model.id} was not authorised for this request, so nothing else was sent.`,
          attempts.map((a, i) => ({
            path: `attempts[${i}]`,
            message: `${a.provider}/${a.model}: ${a.errorCode ?? 'ok'}`,
          })),
        );
      }
      this.options.log.warn(
        { from: req.primary.provider, to: req.fallback.provider, reason: err.code },
        'llm fallback to secondary provider',
      );
      return this.runRoute(req, req.fallback, attempts, true);
    }
  }

  private async runRoute<S extends z.ZodType>(
    req: StructuredRequest<S>,
    route: ResolvedRoute,
    attempts: Attempt[],
    isFallback: boolean,
  ): Promise<StructuredResult<z.infer<S>>> {
    const adapter = await this.adapterFor(route.provider);
    const estimate = this.estimate(route, req.system, req.user, req.schema);
    if (estimate.inputTokens > LLM_LIMITS.maxInputTokens) {
      throw new AppError(
        413,
        'VALIDATION_PAYLOAD_TOO_LARGE',
        'The request is too large to send to a model',
      );
    }
    const { budget } = req.settings.llm;
    const retention = req.settings.privacy.retentionDays;
    const jsonSchema = toWireSchema(req.schema);
    const started = performance.now();
    let retries = 0;

    for (;;) {
      await this.options.usage.assertWithinBudget(budget, estimate.maxCostUsd);
      const reservation = this.options.usage.reserve(estimate.maxCostUsd);
      try {
        const result = await adapter.generate({
          model: route.model,
          system: req.system,
          user: req.user,
          jsonSchema,
          schemaName: req.schemaName,
          maxOutputTokens: estimate.maxOutputTokens,
          signal: AbortSignal.timeout(this.timeoutMs),
          claudeRefusalFallback: req.settings.llm.claudeRefusalFallback,
        });
        const priced = findModel(route.provider, result.servedModel) ?? route.model;
        const estimated = result.inputTokens === null || result.outputTokens === null;
        const inputTokens = result.inputTokens ?? estimate.inputTokens;
        const outputTokens = result.outputTokens ?? estimateTokens(result.text);
        const cost = costUsd(priced, inputTokens, outputTokens);
        await this.options.usage.record(
          {
            provider: route.provider,
            model: result.servedModel.slice(0, 100),
            feature: req.feature,
            inputTokens,
            outputTokens,
            costUsd: cost,
            estimated,
            outcome: 'success',
            errorCode: null,
          },
          retention,
        );
        this.setHealth(route.provider, 'ok', null, null);
        const durationMs = Math.round(performance.now() - started);
        attempts.push({
          provider: route.provider,
          model: route.model.id,
          outcome: 'success',
          errorCode: null,
          retries,
          durationMs,
        });

        const data = this.validateOutput(req.schema, result.text, route.provider);
        return {
          data,
          servedBy: { provider: route.provider, model: result.servedModel },
          fallbackUsed: isFallback,
          attempts,
          usage: { inputTokens, outputTokens, costUsd: cost, estimated },
        };
      } catch (err) {
        if (!(err instanceof LlmError)) throw err;
        await this.options.usage.record(
          {
            provider: route.provider,
            model: route.model.id,
            feature: req.feature,
            inputTokens: 0,
            outputTokens: 0,
            costUsd: 0,
            estimated: false,
            outcome: 'error',
            errorCode: err.code,
          },
          retention,
        );
        this.setHealth(route.provider, 'error', null, err.code);
        const delay =
          err.retryable && retries < LLM_LIMITS.maxRetries
            ? backoffMs(retries, err.retryAfterMs)
            : undefined;
        if (delay === undefined) {
          attempts.push({
            provider: route.provider,
            model: route.model.id,
            outcome: 'error',
            errorCode: err.code,
            retries,
            durationMs: Math.round(performance.now() - started),
          });
          this.options.log.info(
            { provider: route.provider, code: err.code, retries },
            'llm call failed',
          );
          throw err;
        }
        retries += 1;
        await this.sleep(delay);
      } finally {
        this.options.usage.release(reservation);
      }
    }
  }

  /** Model output is untrusted: it must be JSON AND match the full Zod schema. */
  private validateOutput<S extends z.ZodType>(
    schema: S,
    text: string,
    provider: LlmProviderId,
  ): z.infer<S> {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new AppError(
        502,
        'GEN_INVALID_OUTPUT',
        `The ${provider} reply was not valid JSON; nothing was used`,
      );
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      throw new AppError(
        502,
        'GEN_INVALID_OUTPUT',
        `The ${provider} reply did not match the expected structure; nothing was used`,
        zodDetails(parsed.error).map((d) => ({ path: d.path, message: d.message.slice(0, 200) })),
      );
    }
    return parsed.data;
  }

  // ---- Internals -------------------------------------------------------------------------

  private async adapterFor(provider: LlmProviderId): Promise<LlmProviderAdapter> {
    if (!this.requiresKey(provider)) return this.adapterFactory(provider, '');
    const apiKey = await this.options.keys.get(provider);
    if (!apiKey) {
      throw new AppError(
        409,
        'LLM_KEY_MISSING',
        `No API key is stored for ${provider}. Save one first.`,
      );
    }
    return this.adapterFactory(provider, apiKey);
  }

  private defaultAdapter(provider: LlmProviderId, apiKey: string): LlmProviderAdapter {
    if (provider === 'mock') return createMockAdapter();
    const host = CATALOG[provider].endpointHost;
    if (!host) throw new AppError(500, 'SYSTEM_INTERNAL_ERROR', 'Provider has no endpoint');
    const options: AdapterOptions = {
      apiKey,
      timeoutMs: this.timeoutMs,
      fetch: createGuardedFetch(host),
    };
    switch (provider) {
      case 'claude':
        return createClaudeAdapter(options);
      case 'openai':
        return createOpenAiAdapter(options);
      case 'groq':
        return createGroqAdapter(options);
    }
  }

  private setHealth(
    provider: LlmProviderId,
    status: 'ok' | 'error',
    latencyMs: number | null,
    errorCode: ErrorCode | null,
  ): void {
    this.health.set(provider, {
      status,
      checkedAt: new Date().toISOString(),
      latencyMs,
      errorCode,
    });
  }
}
