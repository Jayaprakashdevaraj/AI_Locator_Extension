import type { FastifyInstance } from 'fastify';
import {
  API_PREFIX,
  ParseInstructionRequestSchema,
  PreviewRequestSchema,
  type ParseInstructionResponse,
  type PreviewResponse,
} from '@ai-locator/shared';
import type { InstructionService } from '../ai/instruction-service.js';
import { parseOrThrow } from '../http/validate.js';

export function registerAiRoutes(app: FastifyInstance, instructions: InstructionService): void {
  const base = `${API_PREFIX}/ai`;

  /** Sends nothing: shows the redacted payload, the destination(s) and the worst-case cost. */
  app.post(`${base}/preview`, async (request): Promise<PreviewResponse> => {
    const body = parseOrThrow(PreviewRequestSchema, request.body);
    return instructions.preview(body);
  });

  app.post(
    `${base}/instructions/parse`,
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request): Promise<ParseInstructionResponse> => {
      const body = parseOrThrow(ParseInstructionRequestSchema, request.body);
      const result = await instructions.parse(body);
      // Counts and routing only, never the instruction, page data or model output.
      request.log.info(
        {
          provider: result.servedBy.provider,
          model: result.servedBy.model,
          fallbackUsed: result.fallbackUsed,
          steps: result.plan.steps.length,
          costUsd: result.usage.costUsd,
        },
        'instruction parsed',
      );
      return result;
    },
  );
}
