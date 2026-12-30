import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { INSPECTION_LIMITS, type Settings } from '@ai-locator/shared';
import { InstructionService } from './ai/instruction-service.js';
import { CodegenService } from './codegen/codegen-service.js';
import type { CompanionConfig } from './config.js';
import { AppError } from './errors.js';
import { registerErrorHandling } from './http/error-handler.js';
import { InspectionStore } from './inspections/inspection-store.js';
import { LibraryService } from './library/library-service.js';
import { findModel } from './llm/catalog.js';
import { LlmGateway, type AdapterFactory } from './llm/gateway.js';
import { createOsKeyringBackend, KeyStore, type SecretBackend } from './llm/key-store.js';
import { UsageStore } from './llm/usage-store.js';
import { registerAiRoutes } from './routes/ai-routes.js';
import { registerCodegenRoutes } from './routes/codegen-routes.js';
import { registerDomRoutes } from './routes/dom-routes.js';
import { registerInspectionRoutes } from './routes/inspection-routes.js';
import { registerLibraryRoutes } from './routes/library-routes.js';
import { registerLlmRoutes } from './routes/llm-routes.js';
import { registerLocatorRoutes } from './routes/locator-routes.js';
import { registerSettingsRoutes } from './routes/settings-routes.js';
import { registerSystemRoutes } from './routes/system-routes.js';
import { registerSecurityGuards } from './security/guards.js';
import { createTokenVerifier } from './security/token-store.js';
import { SettingsService } from './settings/settings-service.js';

export interface BuildAppOptions {
  config: CompanionConfig;
  token: string;
  /** Disable request logging (tests). */
  logger?: boolean;
  /** Injected in tests to control the clock. */
  inspectionStore?: InspectionStore;
  /** Injected in tests: secret backend (default: OS keyring; null = unavailable). */
  secretBackend?: SecretBackend | null;
  /** Injected in tests: fake provider adapters and an instant sleep. */
  adapterFactory?: AdapterFactory;
  sleep?: (ms: number) => Promise<void>;
  llmTimeoutMs?: number;
  now?: () => Date;
}

/** Paths and header names whose values must never reach the logs. */
export const LOG_REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'headers.authorization',
  '*.apiKey',
  'body.apiKey',
  'req.body',
  '*.token',
  '*.password',
  '*.secret',
];

export async function buildApp({
  config,
  token,
  logger = true,
  inspectionStore,
  secretBackend,
  adapterFactory,
  sleep,
  llmTimeoutMs,
  now,
}: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: logger
      ? { level: config.logLevel, redact: { paths: LOG_REDACT_PATHS, censor: '[REDACTED]' } }
      : false,
    bodyLimit: config.bodyLimitBytes,
    genReqId: () => randomUUID(),
    requestIdHeader: false, // never trust a client-supplied request id
    trustProxy: false,
    return503OnClosing: true,
    routerOptions: { caseSensitive: true, ignoreTrailingSlash: false },
  });

  registerErrorHandling(app);

  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    },
    hsts: false, // loopback HTTP only; HSTS is meaningless here
    crossOriginResourcePolicy: { policy: 'same-origin' },
  });

  // Host + Origin allow-lists run first (root onRequest hooks run before route-level hooks).
  registerSecurityGuards(app, {
    port: config.port,
    allowedOrigins: config.allowedOrigins,
    verifyToken: createTokenVerifier(token),
  });

  await app.register(cors, {
    origin: [...config.allowedOrigins],
    methods: ['GET', 'PUT', 'POST', 'DELETE'],
    allowedHeaders: ['authorization', 'content-type', 'if-match'],
    exposedHeaders: ['etag', 'x-request-id'],
    credentials: false,
    maxAge: 600,
    strictPreflight: true,
  });

  await app.register(rateLimit, {
    global: true,
    max: config.rateLimitMax,
    timeWindow: '1 minute',
    errorResponseBuilder: () =>
      new AppError(429, 'SECURITY_RATE_LIMITED', 'Too many requests, retry later'),
  });

  app.addHook('onSend', async (request, reply) => {
    void reply.header('x-request-id', request.id);
    void reply.header('cache-control', 'no-store');
  });

  // Only JSON bodies are accepted (Fastify default parsers: JSON + text/plain). Remove text/plain.
  app.removeContentTypeParser('text/plain');

  const keys = new KeyStore(
    config.dataDir,
    secretBackend === undefined ? await createOsKeyringBackend() : secretBackend,
  );
  const usage = new UsageStore(config.dataDir, now);
  const gateway = new LlmGateway({
    keys,
    usage,
    log: app.log,
    enableMockProvider: config.enableMockProvider,
    ...(adapterFactory ? { adapterFactory } : {}),
    ...(sleep ? { sleep } : {}),
    ...(llmTimeoutMs ? { timeoutMs: llmTimeoutMs } : {}),
  });
  const validateSettings = (s: Settings): void => {
    for (const provider of [s.llm.primaryProvider, s.llm.secondaryProvider]) {
      if (provider !== null) gateway.assertEnabled(provider);
    }
    for (const [provider, model] of Object.entries(s.llm.models) as [
      keyof Settings['llm']['models'],
      string | null,
    ][]) {
      if (model !== null && !findModel(provider, model)) {
        throw new AppError(
          400,
          'LLM_MODEL_NOT_ALLOWED',
          `Model "${model}" is not in the ${provider} catalogue`,
          [{ path: `llm.models.${provider}`, message: 'not in catalogue' }],
        );
      }
    }
  };
  const settings = new SettingsService(config.dataDir, app.log, validateSettings);
  const inspections = inspectionStore ?? new InspectionStore();
  const library = new LibraryService(config.dataDir, app.log);
  const sweeper = setInterval(() => {
    inspections.sweep();
  }, INSPECTION_LIMITS.sweepIntervalMs);
  sweeper.unref();
  app.addHook('onClose', (_instance, done) => {
    clearInterval(sweeper);
    done();
  });

  registerSystemRoutes(app);
  registerSettingsRoutes(app, settings);
  registerDomRoutes(app);
  registerInspectionRoutes(app, inspections);
  registerLocatorRoutes(app);
  registerLibraryRoutes(app, library);
  registerLlmRoutes(app, { gateway, keys, usage, settings });
  registerAiRoutes(app, new InstructionService(settings, inspections, gateway, usage));
  registerCodegenRoutes(app, new CodegenService(settings, inspections, gateway, usage));

  return app;
}
