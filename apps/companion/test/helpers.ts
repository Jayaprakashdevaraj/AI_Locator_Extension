import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import type { CompanionConfig } from '../src/config.js';

export const TEST_PORT = 47615;
export const TEST_TOKEN = 'A'.repeat(43);
export const EXT_ORIGIN = `chrome-extension://${'a'.repeat(32)}`;
export const HOST = `127.0.0.1:${TEST_PORT}`;

export interface TestContext {
  app: FastifyInstance;
  dataDir: string;
  close: () => Promise<void>;
}

export async function createTestApp(
  overrides: Partial<CompanionConfig> = {},
  extra: Pick<BuildAppOptions, 'inspectionStore'> = {},
): Promise<TestContext> {
  const dataDir = await mkdtemp(join(tmpdir(), 'ai-locator-test-'));
  const config: CompanionConfig = {
    host: '127.0.0.1',
    port: TEST_PORT,
    allowedOrigins: [EXT_ORIGIN],
    dataDir,
    logLevel: 'error',
    rateLimitMax: 1000,
    bodyLimitBytes: 1024 * 1024,
    ...overrides,
  };
  const app = await buildApp({ config, token: TEST_TOKEN, logger: false, ...extra });
  await app.ready();
  return {
    app,
    dataDir,
    close: async () => {
      await app.close();
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}

export const authHeaders = { host: HOST, authorization: `Bearer ${TEST_TOKEN}` };
