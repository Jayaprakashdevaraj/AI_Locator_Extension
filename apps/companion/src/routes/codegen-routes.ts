import type { FastifyInstance } from 'fastify';
import {
  API_PREFIX,
  CodegenPlanRequestSchema,
  CodegenPreviewRequestSchema,
  CodegenRenderRequestSchema,
  ParseExistingRequestSchema,
  type CodegenPlanResponse,
  type CodegenResult,
  type ParsedExistingCode,
  type PreviewResponse,
} from '@ai-locator/shared';
import type { CodegenService } from '../codegen/codegen-service.js';
import { parseOrThrow } from '../http/validate.js';

/** Pasted existing code can be up to 300k characters (~1.2 MB as JSON with escapes). */
const CODEGEN_BODY_LIMIT = 2 * 1024 * 1024;

export function registerCodegenRoutes(app: FastifyInstance, codegen: CodegenService): void {
  const base = `${API_PREFIX}/codegen`;
  const opts = { bodyLimit: CODEGEN_BODY_LIMIT };

  app.post(`${base}/existing/parse`, opts, (request): ParsedExistingCode => {
    const body = parseOrThrow(ParseExistingRequestSchema, request.body);
    return codegen.parseExisting(body.existing);
  });

  /** Deterministic rendering of a (possibly user-edited) plan. No AI call. */
  app.post(`${base}/render`, opts, (request): CodegenResult => {
    const body = parseOrThrow(CodegenRenderRequestSchema, request.body);
    const result = codegen.render(body);
    request.log.info(
      {
        files: result.files.length,
        steps: result.traceability.length,
        reused: result.reuse.length,
      },
      'codegen rendered',
    );
    return result;
  });

  /** Sends nothing: payload, destination(s), worst-case cost and a consent template. */
  app.post(`${base}/preview`, opts, async (request): Promise<PreviewResponse> => {
    const body = parseOrThrow(CodegenPreviewRequestSchema, request.body);
    return codegen.preview(body);
  });

  app.post(
    `${base}/plan`,
    { ...opts, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request): Promise<CodegenPlanResponse> => {
      const body = parseOrThrow(CodegenPlanRequestSchema, request.body);
      const result = await codegen.plan(body);
      request.log.info(
        {
          provider: result.servedBy.provider,
          model: result.servedBy.model,
          files: result.result.files.length,
          costUsd: result.usage.costUsd,
        },
        'codegen plan generated',
      );
      return result;
    },
  );
}
