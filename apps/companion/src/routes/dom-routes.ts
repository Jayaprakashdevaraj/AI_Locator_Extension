import type { FastifyInstance } from 'fastify';
import {
  API_PREFIX,
  NormalizeDomRequestSchema,
  type NormalizeDomResponse,
} from '@ai-locator/shared';
import { normalizeHtml } from '../dom/normalize-service.js';
import { parseOrThrow } from '../http/validate.js';

/** 500k characters of HTML can be up to ~2 MB of UTF-8 JSON. */
const NORMALIZE_BODY_LIMIT = 2 * 1024 * 1024;

export function registerDomRoutes(app: FastifyInstance): void {
  app.post(
    `${API_PREFIX}/dom/normalize`,
    { bodyLimit: NORMALIZE_BODY_LIMIT },
    (request): NormalizeDomResponse => {
      const body = parseOrThrow(NormalizeDomRequestSchema, request.body);
      const started = performance.now();
      const result = normalizeHtml(body, { now: () => new Date() });
      // Log sizes and timings only, never page content.
      request.log.info(
        {
          htmlChars: body.html.length,
          matchCount: result.matchCount,
          durationMs: Math.round(performance.now() - started),
        },
        'dom normalized',
      );
      return result;
    },
  );
}
