import type { FastifyInstance } from 'fastify';
import {
  API_PREFIX,
  GenerateLocatorsRequestSchema,
  ValidateLocatorsRequestSchema,
  type GenerateLocatorsResponse,
  type ValidateLocatorsResponse,
} from '@ai-locator/shared';
import { parseOrThrow } from '../http/validate.js';
import { generateForHtml, validateForHtml } from '../locators/locator-service.js';

/** 500k characters of HTML can be up to ~2 MB of UTF-8 JSON. */
const HTML_BODY_LIMIT = 2 * 1024 * 1024;

export function registerLocatorRoutes(app: FastifyInstance): void {
  app.post(
    `${API_PREFIX}/locators/generate`,
    { bodyLimit: HTML_BODY_LIMIT },
    (request): GenerateLocatorsResponse => {
      const body = parseOrThrow(GenerateLocatorsRequestSchema, request.body);
      const started = performance.now();
      const result = generateForHtml(body, { now: () => new Date() });
      // Sizes and timings only, never page content or locator text.
      request.log.info(
        {
          htmlChars: body.html.length,
          matchCount: result.matchCount,
          candidates: result.results.reduce((n, r) => n + r.locators.candidates.length, 0),
          durationMs: Math.round(performance.now() - started),
        },
        'locators generated',
      );
      return result;
    },
  );

  app.post(
    `${API_PREFIX}/locators/validate`,
    { bodyLimit: HTML_BODY_LIMIT },
    (request): ValidateLocatorsResponse => {
      const body = parseOrThrow(ValidateLocatorsRequestSchema, request.body);
      const started = performance.now();
      const result = validateForHtml(body);
      request.log.info(
        {
          htmlChars: body.html.length,
          locators: body.locators.length,
          durationMs: Math.round(performance.now() - started),
        },
        'locators validated',
      );
      return result;
    },
  );
}
