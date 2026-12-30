import type { FastifyInstance } from 'fastify';
import {
  API_PREFIX,
  LLM_LIMITS,
  LLM_PROVIDERS,
  ProviderIdParamsSchema,
  SetApiKeyRequestSchema,
  UsageQuerySchema,
  type ConnectionTestResponse,
  type CostPreference,
  type KeyStatusResponse,
  type ModelsResponse,
  type ProvidersResponse,
} from '@ai-locator/shared';
import { AppError } from '../errors.js';
import { parseOrThrow } from '../http/validate.js';
import { CATALOG, CATALOG_VERSION, PRICES_VERIFIED_AT, resolveModelId } from '../llm/catalog.js';
import type { LlmGateway } from '../llm/gateway.js';
import type { KeyStore } from '../llm/key-store.js';
import type { UsageStore } from '../llm/usage-store.js';
import type { SettingsService } from '../settings/settings-service.js';

export interface LlmRouteDeps {
  gateway: LlmGateway;
  keys: KeyStore;
  usage: UsageStore;
  settings: SettingsService;
}

/** Calls that reach a provider are rate limited separately from the global limit. */
const PROVIDER_CALL_LIMIT = { rateLimit: { max: 10, timeWindow: '1 minute' } };

export function registerLlmRoutes(app: FastifyInstance, deps: LlmRouteDeps): void {
  const { gateway, keys, usage, settings } = deps;
  const base = `${API_PREFIX}/llm`;

  app.get(`${base}/providers`, async (): Promise<ProvidersResponse> => {
    const providers = await Promise.all(
      LLM_PROVIDERS.map(async (id) => ({
        id,
        displayName: CATALOG[id].displayName,
        endpointHost: CATALOG[id].endpointHost,
        enabled: gateway.isEnabled(id),
        ...(await gateway.keyConfigured(id)),
        health: gateway.healthOf(id),
      })),
    );
    return {
      catalogVersion: CATALOG_VERSION,
      keyStore: { available: keys.available, kind: keys.kind },
      providers,
    };
  });

  app.put(`${base}/providers/:provider/key`, async (request): Promise<KeyStatusResponse> => {
    const { provider } = parseOrThrow(ProviderIdParamsSchema, request.params);
    gateway.assertEnabled(provider);
    if (!gateway.requiresKey(provider)) {
      throw new AppError(
        400,
        'VALIDATION_INVALID_REQUEST',
        `The ${provider} provider needs no key`,
      );
    }
    const { apiKey } = parseOrThrow(SetApiKeyRequestSchema, request.body);
    const keyUpdatedAt = await keys.set(provider, apiKey);
    request.log.info({ provider }, 'llm api key stored in the OS credential store');
    return { provider, keyConfigured: true, keyUpdatedAt };
  });

  app.delete(`${base}/providers/:provider/key`, async (request, reply) => {
    const { provider } = parseOrThrow(ProviderIdParamsSchema, request.params);
    if (!gateway.requiresKey(provider)) {
      throw new AppError(
        400,
        'VALIDATION_INVALID_REQUEST',
        `The ${provider} provider needs no key`,
      );
    }
    const deleted = await keys.delete(provider);
    request.log.info({ provider, deleted }, 'llm api key removed');
    return reply.status(204).send();
  });

  app.post(
    `${base}/providers/:provider/test`,
    { config: PROVIDER_CALL_LIMIT },
    async (request): Promise<ConnectionTestResponse> => {
      const { provider } = parseOrThrow(ProviderIdParamsSchema, request.params);
      const { latencyMs, models } = await gateway.testConnection(provider);
      return {
        provider,
        ok: true,
        latencyMs,
        liveModelCount: models.length,
        checkedAt: new Date().toISOString(),
      };
    },
  );

  app.get(
    `${base}/providers/:provider/models`,
    { config: PROVIDER_CALL_LIMIT },
    async (request): Promise<ModelsResponse> => {
      const { provider } = parseOrThrow(ProviderIdParamsSchema, request.params);
      gateway.assertEnabled(provider);
      const { settings: current } = await settings.get();
      let live: string[] | null = null;
      let liveListError: ModelsResponse['liveListError'] = null;
      try {
        live = (await gateway.testConnection(provider)).models;
      } catch (err) {
        // The catalogue is still useful without a key or connection.
        liveListError = err instanceof AppError ? err.code : 'SYSTEM_INTERNAL_ERROR';
      }
      const catalog = CATALOG[provider];
      const selected = resolveModelId(
        provider,
        current.llm.models[provider],
        current.llm.costPreference,
      );
      const liveSet = new Set(live ?? []);
      const catalogIds = new Set(catalog.models.map((m) => m.id));
      return {
        provider,
        catalogVersion: CATALOG_VERSION,
        pricesVerifiedAt: PRICES_VERIFIED_AT,
        models: catalog.models.map((m) => ({
          ...m,
          available: live === null ? null : liveSet.has(m.id),
          selected: m.id === selected,
          defaultFor: (Object.entries(catalog.defaults) as [CostPreference, string][])
            .filter(([, id]) => id === m.id)
            .map(([pref]) => pref),
        })),
        otherLiveModels: (live ?? [])
          .filter((id) => !catalogIds.has(id))
          .slice(0, LLM_LIMITS.maxLiveModels)
          .map((id) => id.slice(0, LLM_LIMITS.maxModelIdChars)),
        liveListError,
      };
    },
  );

  app.get(`${base}/usage`, async (request) => {
    const { period } = parseOrThrow(UsageQuerySchema, request.query ?? {});
    const { settings: current } = await settings.get();
    return usage.summary(period, current.llm.budget);
  });

  app.delete(`${base}/usage`, async (request, reply) => {
    await usage.clear();
    request.log.info('llm usage history cleared');
    return reply.status(204).send();
  });
}
