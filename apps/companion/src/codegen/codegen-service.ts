import {
  CodegenPlanSchema,
  type CodegenPlanRequestSchema,
  type CodegenPlanResponse,
  type CodegenPreviewRequestSchema,
  type CodegenRenderRequestSchema,
  type CodegenResult,
  type ExistingCode,
  type ParsedExistingCode,
  type PreviewResponse,
} from '@ai-locator/shared';
import type { z } from 'zod';
import { guardInstruction, type PromptElement } from '../ai/prompt.js';
import { AppError } from '../errors.js';
import type { InspectionStore } from '../inspections/inspection-store.js';
import type { LlmGateway } from '../llm/gateway.js';
import type { UsageStore } from '../llm/usage-store.js';
import type { SettingsService } from '../settings/settings-service.js';
import { parseExistingCode } from './existing-parser.js';
import { buildCodegenUserPrompt, CODEGEN_SYSTEM_PROMPT } from './prompt.js';
import { renderResolution } from './render.js';
import { resolvePlan, type ResolvedElement } from './resolve.js';

type Base = z.output<typeof CodegenRenderRequestSchema>;
type PreviewInput = z.output<typeof CodegenPreviewRequestSchema>;
type PlanInput = z.output<typeof CodegenPlanRequestSchema>;

const FEATURE = 'codegen-plan';

/** Phase 4: Selenium Java POM + Cucumber generation. */
export class CodegenService {
  constructor(
    private readonly settings: SettingsService,
    private readonly inspections: InspectionStore,
    private readonly gateway: LlmGateway,
    private readonly usage: UsageStore,
  ) {}

  parseExisting(existing: ExistingCode): ParsedExistingCode {
    return parseExistingCode(existing);
  }

  /** Deterministic: plan -> files. No AI call, no cost. */
  render(input: Base): CodegenResult {
    const elements = this.resolveElements(input);
    const resolution = resolvePlan({
      plan: input.plan,
      elements,
      conventions: input.conventions,
      existing: parseExistingCode(input.existing),
    });
    return renderResolution(resolution, input.outputs);
  }

  async preview(input: PreviewInput): Promise<PreviewResponse> {
    const { settings } = await this.settings.get();
    const prepared = this.prepare(input);
    const { primary, fallback } = this.gateway.routes(settings, input.allowFallback);
    const estimate = this.gateway.estimate(
      primary,
      CODEGEN_SYSTEM_PROMPT,
      prepared.user,
      CodegenPlanSchema,
    );
    const destinations = [primary, ...(fallback ? [fallback] : [])].map((r) => ({
      provider: r.provider,
      model: r.model.id,
    }));
    const budget = await this.usage.status(settings.llm.budget, estimate.maxCostUsd);
    return {
      primary: await this.gateway.describeRoute(primary),
      fallback: fallback ? await this.gateway.describeRoute(fallback) : null,
      consentRequired: settings.privacy.requireConsentBeforeAiTransmission,
      consentTemplate: { acknowledged: true, destinations },
      payload: { system: CODEGEN_SYSTEM_PROMPT, user: prepared.user },
      redactions: { instruction: prepared.redactions, elementsSanitized: prepared.elements.length },
      elements: prepared.elements.map(({ ref, element }) => ({
        ref,
        elementId: element.elementId,
        tagName: element.tagName,
      })),
      estimate,
      budget: {
        ...budget,
        warnings: [
          ...budget.warnings,
          ...(prepared.droppedPatterns > 0
            ? [
                `${prepared.droppedPatterns} existing step pattern(s) looked sensitive and are not sent.`,
              ]
            : []),
        ],
      },
    };
  }

  async plan(input: PlanInput): Promise<CodegenPlanResponse> {
    const { settings } = await this.settings.get();
    const prepared = this.prepare(input);
    const { primary, fallback } = this.gateway.routes(settings, input.allowFallback);
    const result = await this.gateway.generateStructured({
      settings,
      primary,
      fallback,
      consent: input.consent,
      feature: FEATURE,
      system: CODEGEN_SYSTEM_PROMPT,
      user: prepared.user,
      schema: CodegenPlanSchema,
      schemaName: 'codegen_plan',
    });
    let rendered: CodegenResult;
    try {
      rendered = renderResolution(
        resolvePlan({
          plan: result.data,
          elements: prepared.resolved,
          conventions: input.conventions,
          existing: prepared.existing,
        }),
        input.outputs,
      );
    } catch (err) {
      // An inconsistent model plan is invalid AI output: reject it, keep the details.
      if (err instanceof AppError && err.code === 'GEN_PLAN_INCONSISTENT') {
        throw new AppError(
          502,
          'GEN_INVALID_OUTPUT',
          `The ${result.servedBy.provider} plan was inconsistent; nothing was generated (usage was still recorded)`,
          err.details,
        );
      }
      throw err;
    }
    const status = await this.usage.status(settings.llm.budget);
    return {
      plan: result.data,
      result: rendered,
      servedBy: result.servedBy,
      fallbackUsed: result.fallbackUsed,
      usage: result.usage,
      warnings: [
        ...(result.fallbackUsed
          ? [`The primary provider failed; the plan came from ${result.servedBy.provider}.`]
          : []),
        ...status.warnings,
      ],
    };
  }

  private prepare(input: PreviewInput) {
    const instruction = guardInstruction(input.instruction);
    const resolved = this.resolveElements(input);
    const existing = parseExistingCode(input.existing);
    const elements: PromptElement[] = resolved.map((r) => ({ ref: r.ref, element: r.element }));
    const { user, droppedPatterns } = buildCodegenUserPrompt({
      instruction: instruction.value,
      elements,
      outputs: input.outputs,
      existing,
    });
    return { user, resolved, elements, existing, droppedPatterns, redactions: instruction.reasons };
  }

  private resolveElements(input: Pick<Base, 'inspectionId' | 'elements'>): ResolvedElement[] {
    const inspection = this.inspections.get(input.inspectionId);
    const byId = new Map(inspection.elements.map((e) => [e.elementId, e]));
    const seen = new Set<string>();
    return input.elements.map((sel, i) => {
      const element = byId.get(sel.elementId);
      if (!element) {
        throw new AppError(
          404,
          'INSPECT_ELEMENT_NOT_FOUND',
          'An element id is not part of this inspection',
          [{ path: `elements[${i}].elementId`, message: sel.elementId }],
        );
      }
      if (seen.has(sel.elementId)) {
        throw new AppError(400, 'VALIDATION_INVALID_REQUEST', 'An element is listed twice', [
          { path: `elements[${i}].elementId`, message: sel.elementId },
        ]);
      }
      seen.add(sel.elementId);
      return { ref: `E${i + 1}`, element, locator: sel.locator, shadowHosts: sel.shadowHosts };
    });
  }
}
