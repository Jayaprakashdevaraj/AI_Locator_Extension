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

  const info = (): SystemInfoResponse => ({
    name: COMPANION_NAME,
    version: COMPANION_VERSION,
    contractVersion: CONTRACT_VERSION,
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    capabilities: [
      'settings',
      'dom-normalize',
      'inspections',
      'locators',
      'library',
      'llm-gateway',
      'instructions',
      'codegen-java-cucumber',
    ],
  });

  app.get(`${API_PREFIX}/system/info`, info);

  // Same payload via POST, used for pairing. Chrome omits `Origin` on extension GET requests
  // but sends it on POST, so this verifies the token AND the origin allow-list in one call.
  // No request body is accepted.
  app.post(`${API_PREFIX}/system/handshake`, { bodyLimit: 1 }, info);
}
