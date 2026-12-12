import type { FastifyInstance, FastifyReply } from 'fastify';
import { API_PREFIX, SettingsSchema, type SettingsResponse } from '@ai-locator/shared';
import { parseIfMatch, setEtag } from '../http/if-match.js';
import { parseOrThrow } from '../http/validate.js';
import type { SettingsService } from '../settings/settings-service.js';

function withEtag(reply: FastifyReply, response: SettingsResponse): SettingsResponse {
  setEtag(reply, response.revision);
  return response;
}

export function registerSettingsRoutes(app: FastifyInstance, settings: SettingsService): void {
  const path = `${API_PREFIX}/settings`;

  app.get(path, async (_request, reply) => withEtag(reply, await settings.get()));

  app.put(path, async (request, reply) => {
    const expectedRevision = parseIfMatch(request.headers['if-match']);
    const body = parseOrThrow(SettingsSchema, request.body);
    const updated = await settings.replace(body, expectedRevision);
    request.log.info({ revision: updated.revision }, 'settings updated');
    return withEtag(reply, updated);
  });
}
