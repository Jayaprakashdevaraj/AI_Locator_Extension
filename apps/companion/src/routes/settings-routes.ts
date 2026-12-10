import type { FastifyInstance, FastifyReply } from 'fastify';
import { API_PREFIX, SettingsSchema, type SettingsResponse } from '@ai-locator/shared';
import { AppError } from '../errors.js';
import { parseOrThrow } from '../http/validate.js';
import type { SettingsService } from '../settings/settings-service.js';

const IF_MATCH = /^"(\d{1,15})"$/;

function parseIfMatch(header: string | undefined): number | undefined {
  if (header === undefined) return undefined;
  const match = IF_MATCH.exec(header.trim());
  if (!match?.[1]) {
    throw new AppError(
      400,
      'VALIDATION_INVALID_REQUEST',
      'If-Match must be a quoted revision number, e.g. "3"',
    );
  }
  return Number(match[1]);
}

function withEtag(reply: FastifyReply, response: SettingsResponse): SettingsResponse {
  void reply.header('etag', `"${response.revision}"`);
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
