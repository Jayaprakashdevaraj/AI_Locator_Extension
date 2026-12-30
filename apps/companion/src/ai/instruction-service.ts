import type { ParseInstructionRequestSchema, PreviewRequestSchema } from '@ai-locator/shared';
import {
  LLM_LIMITS,
  ModelPlanSchema,
  redactText,
  type InspectedElement,
  type InstructionPlan,
  type ModelPlan,
  type ParseInstructionResponse,
  type PreviewResponse,
  type Settings,
} from '@ai-locator/shared';
import type { z } from 'zod';
import { AppError } from '../errors.js';
import type { InspectionStore } from '../inspections/inspection-store.js';
import type { LlmGateway } from '../llm/gateway.js';
import type { UsageStore } from '../llm/usage-store.js';
import type { SettingsService } from '../settings/settings-service.js';
import { buildUserPrompt, guardInstruction, SYSTEM_PROMPT, type PromptElement } from './prompt.js';

type PreviewInput = z.output<typeof PreviewRequestSchema>;
type ParseInput = z.output<typeof ParseInstructionRequestSchema>;

const FEATURE = 'instruction-parse';

interface Prepared {
  settings: Settings;
  system: string;
  user: string;
  elements: PromptElement[];
  instructionRedactions: string[];
}

/** Natural-language instruction engine (Phase 3 deliverable). */
export class InstructionService {
  constructor(
    private readonly settings: SettingsService,
    private readonly inspections: InspectionStore,
    private readonly gateway: LlmGateway,
    private readonly usage: UsageStore,
  ) {}

  /** Everything that WOULD be sent, where, and at what worst-case cost. Sends nothing. */
  async preview(input: PreviewInput): Promise<PreviewResponse> {
    const prepared = await this.prepare(input);
    const { primary, fallback } = this.gateway.routes(prepared.settings, input.allowFallback);
    const estimate = this.gateway.estimate(
      primary,
      prepared.system,
      prepared.user,
      ModelPlanSchema,
    );
    const destinations = [primary, ...(fallback ? [fallback] : [])].map((r) => ({
      provider: r.provider,
      model: r.model.id,
    }));
    return {
      primary: await this.gateway.describeRoute(primary),
      fallback: fallback ? await this.gateway.describeRoute(fallback) : null,
      consentRequired: prepared.settings.privacy.requireConsentBeforeAiTransmission,
      consentTemplate: { acknowledged: true, destinations },
      payload: { system: prepared.system, user: prepared.user },
      redactions: {
        instruction: prepared.instructionRedactions,
        elementsSanitized: prepared.elements.length,
      },
      elements: prepared.elements.map(({ ref, element }) => ({
        ref,
        elementId: element.elementId,
        tagName: element.tagName,
      })),
      estimate,
      budget: await this.usageStatus(prepared.settings, estimate.maxCostUsd),
    };
  }

  async parse(input: ParseInput): Promise<ParseInstructionResponse> {
    const prepared = await this.prepare(input);
    const { primary, fallback } = this.gateway.routes(prepared.settings, input.allowFallback);
    const result = await this.gateway.generateStructured({
      settings: prepared.settings,
      primary,
      fallback,
      consent: input.consent,
      feature: FEATURE,
      system: prepared.system,
      user: prepared.user,
      schema: ModelPlanSchema,
      schemaName: 'instruction_plan',
    });
    const plan = resolvePlan(result.data, prepared.elements);
    const status = await this.usageStatus(prepared.settings);
    return {
      plan,
      servedBy: result.servedBy,
      fallbackUsed: result.fallbackUsed,
      attempts: result.attempts,
      usage: result.usage,
      warnings: [
        ...(result.fallbackUsed
          ? [`The primary provider failed; the answer came from ${result.servedBy.provider}.`]
          : []),
        ...(result.servedBy.model !== (result.fallbackUsed ? fallback?.model.id : primary.model.id)
          ? [`Answered by ${result.servedBy.model} (provider-side model fallback).`]
          : []),
        ...status.warnings,
      ],
    };
  }

  private usageStatus(settings: Settings, estimateUsd?: number) {
    return this.usage.status(settings.llm.budget, estimateUsd);
  }

  private async prepare(input: PreviewInput): Promise<Prepared> {
    const { settings } = await this.settings.get();

    // 1. Secrets in the instruction block the request; e-mail addresses are masked.
    const redacted = guardInstruction(input.instruction);

    // 2. Only elements of a live inspection session can be referenced.
    const inspection = this.inspections.get(input.inspectionId);
    let selected: InspectedElement[];
    if (input.elementIds) {
      const byId = new Map(inspection.elements.map((e) => [e.elementId, e]));
      selected = input.elementIds.map((id) => {
        const element = byId.get(id);
        if (!element) {
          throw new AppError(
            404,
            'INSPECT_ELEMENT_NOT_FOUND',
            'An element id is not part of this inspection',
            [{ path: 'elementIds', message: id }],
          );
        }
        return element;
      });
    } else {
      selected = inspection.elements;
    }
    if (selected.length === 0) {
      throw new AppError(
        400,
        'VALIDATION_INVALID_REQUEST',
        'The inspection has no elements; select some first',
      );
    }
    if (selected.length > LLM_LIMITS.maxElementsPerParse) {
      throw new AppError(
        400,
        'VALIDATION_INVALID_REQUEST',
        `At most ${LLM_LIMITS.maxElementsPerParse} elements can be sent; pass elementIds`,
      );
    }
    const elements = selected.map((element, i) => ({ ref: `E${i + 1}`, element }));
    return {
      settings,
      system: SYSTEM_PROMPT,
      user: buildUserPrompt(redacted.value, elements, input.outputTypes),
      elements,
      instructionRedactions: redacted.reasons,
    };
  }
}

/** Maps model refs back to element ids. A ref the model invented rejects the whole plan. */
export function resolvePlan(plan: ModelPlan, elements: readonly PromptElement[]): InstructionPlan {
  const byRef = new Map(elements.map((e) => [e.ref, e.element.elementId]));
  const unknown = plan.steps
    .map((s, i) => ({ ref: s.elementRef, i }))
    .filter((s) => s.ref !== null && !byRef.has(s.ref));
  if (unknown.length > 0) {
    throw new AppError(
      502,
      'GEN_INVALID_OUTPUT',
      'The model referenced elements that were not provided; the plan was rejected',
      unknown
        .slice(0, 20)
        .map((u) => ({ path: `steps[${u.i}].elementRef`, message: String(u.ref).slice(0, 10) })),
    );
  }
  const clean = (text: string): string => redactText(text, LLM_LIMITS.maxPlanTextChars).value;
  return {
    summary: clean(plan.summary),
    steps: plan.steps.map((s, i) => ({
      index: i + 1,
      action: s.action,
      elementId: s.elementRef === null ? null : (byRef.get(s.elementRef) ?? null),
      elementRef: s.elementRef,
      value: s.value === null ? null : redactText(s.value, LLM_LIMITS.maxPlanValueChars).value,
      dataKey: s.dataKey,
      description: clean(s.description),
    })),
    assumptions: plan.assumptions.map(clean),
    clarifications: plan.clarifications.map(clean),
  };
}
