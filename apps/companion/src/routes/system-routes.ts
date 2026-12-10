import type { FastifyInstance } from 'fastify';
import {
  API_PREFIX,
  CONTRACT_VERSION,
  type HealthResponse,
  type SystemInfoResponse,
} from '@ai-locator/shared';
import { COMPANION_NAME, COMPANION_VERSION } from '../version.js';

export function registerSystemRoutes(app: FastifyInstance): void {
  const startedAt = Date.now();

  // Liveness only: reveals nothing beyond "a companion is listening".
  app.get(`${API_PREFIX}/health`, { config: { public: true } }, (): HealthResponse => {
    return { status: 'ok' };
  });

  app.get(`${API_PREFIX}/system/info`, (): SystemInfoResponse => {
    return {
      name: COMPANION_NAME,
      version: COMPANION_VERSION,
      contractVersion: CONTRACT_VERSION,
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      capabilities: ['settings', 'dom-normalize', 'inspections'],
    };
  });
}
