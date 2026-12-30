import { z } from 'zod';
import { ErrorCodeSchema } from '../errors.js';
import { LLM_LIMITS } from '../limits.js';
import { CostPreferenceSchema, LlmProviderIdSchema } from './common.js';
import { BudgetSchema, ModelIdSchema } from './settings.js';

/**
 * Contracts of the Unified LLM Gateway and the instruction engine (architecture §7.13, §12, §14).
 * API keys appear ONLY in SetApiKeyRequestSchema (write-only); no response schema carries a key.
 */

// ---- Providers and keys --------------------------------------------------------------------

export const ProviderIdParamsSchema = z.strictObject({ provider: LlmProviderIdSchema });

/** Printable ASCII without whitespace: every supported provider issues keys in this form. */
const API_KEY_CHARS = /^[\x21-\x7e]+$/;

export const SetApiKeyRequestSchema = z.strictObject({
  apiKey: z
    .string()
    .min(LLM_LIMITS.minApiKeyChars)
    .max(LLM_LIMITS.maxApiKeyChars)
    .regex(API_KEY_CHARS, 'must be printable ASCII without spaces'),
});
export type SetApiKeyRequest = z.infer<typeof SetApiKeyRequestSchema>;

export const ProviderHealthSchema = z.strictObject({
  status: z.enum(['unknown', 'ok', 'error']),
  checkedAt: z.iso.datetime().nullable(),
  latencyMs: z.int().nonnegative().nullable(),
  errorCode: ErrorCodeSchema.nullable(),
});
export type ProviderHealth = z.infer<typeof ProviderHealthSchema>;

export const ProviderStatusSchema = z.strictObject({
  id: LlmProviderIdSchema,
  displayName: z.string(),
  /** The only host this provider's requests are sent to (null for the offline mock). */
  endpointHost: z.string().nullable(),
  enabled: z.boolean(),
  keyConfigured: z.boolean(),
  keyUpdatedAt: z.iso.datetime().nullable(),
  health: ProviderHealthSchema,
});
export type ProviderStatus = z.infer<typeof ProviderStatusSchema>;

export const ProvidersResponseSchema = z.strictObject({
  catalogVersion: z.string(),
  keyStore: z.strictObject({ available: z.boolean(), kind: z.string() }),
  providers: z.array(ProviderStatusSchema),
});
export type ProvidersResponse = z.infer<typeof ProvidersResponseSchema>;

export const KeyStatusResponseSchema = z.strictObject({
  provider: LlmProviderIdSchema,
  keyConfigured: z.boolean(),
  keyUpdatedAt: z.iso.datetime().nullable(),
});
export type KeyStatusResponse = z.infer<typeof KeyStatusResponseSchema>;

export const ConnectionTestResponseSchema = z.strictObject({
  provider: LlmProviderIdSchema,
  ok: z.literal(true),
  latencyMs: z.int().nonnegative(),
  liveModelCount: z.int().nonnegative(),
  checkedAt: z.iso.datetime(),
});
export type ConnectionTestResponse = z.infer<typeof ConnectionTestResponseSchema>;

// ---- Model catalogue -----------------------------------------------------------------------

export const ModelPricingSchema = z.strictObject({
  inputUsdPerMTok: z.number().nonnegative(),
  outputUsdPerMTok: z.number().nonnegative(),
});
export type ModelPricing = z.infer<typeof ModelPricingSchema>;

export const ModelTierSchema = z.enum(['low-cost', 'balanced', 'quality']);

export const CatalogModelSchema = z.strictObject({
  id: ModelIdSchema,
  displayName: z.string(),
  tier: ModelTierSchema,
  pricing: ModelPricingSchema,
  contextWindow: z.int().positive().nullable(),
  maxOutputTokens: z.int().positive().nullable(),
  structuredOutput: z.enum(['json-schema-strict', 'json-object']),
  notes: z.string().nullable(),
});
export type CatalogModel = z.infer<typeof CatalogModelSchema>;

export const ModelsResponseSchema = z.strictObject({
  provider: LlmProviderIdSchema,
  catalogVersion: z.string(),
  pricesVerifiedAt: z.iso.date(),
  /** Only catalogue models can be selected: budgets need a known price. */
  models: z.array(
    CatalogModelSchema.extend({
      /** From the provider's live model list; null when the live list could not be read. */
      available: z.boolean().nullable(),
      selected: z.boolean(),
      defaultFor: z.array(CostPreferenceSchema),
    }),
  ),
  /** Live model ids not in the catalogue (informational; not selectable). */
  otherLiveModels: z.array(z.string()).max(LLM_LIMITS.maxLiveModels),
  liveListError: ErrorCodeSchema.nullable(),
});
export type ModelsResponse = z.infer<typeof ModelsResponseSchema>;

// ---- Consent / routing ---------------------------------------------------------------------

export const DestinationSchema = z.strictObject({
  provider: LlmProviderIdSchema,
  model: ModelIdSchema,
});
export type Destination = z.infer<typeof DestinationSchema>;

/**
 * Explicit consent for page/instruction data to leave the machine (architecture §13.2).
 * Must list every destination the request may reach: the primary, and the secondary when
 * fallback is allowed.
 */
export const ConsentSchema = z.strictObject({
  acknowledged: z.literal(true),
  destinations: z.array(DestinationSchema).min(1).max(2),
});
export type Consent = z.infer<typeof ConsentSchema>;

// ---- Instruction engine --------------------------------------------------------------------

export const OUTPUT_TYPES = ['feature', 'page-object', 'step-definitions'] as const;
export const OutputTypeSchema = z.enum(OUTPUT_TYPES);

export const InstructionInputSchema = z.strictObject({
  instruction: z.string().trim().min(1).max(LLM_LIMITS.maxInstructionChars),
  inspectionId: z.uuid(),
  /** Elements to include. Omit to include every element of the inspection (max 25). */
  elementIds: z.array(z.uuid()).min(1).max(LLM_LIMITS.maxElementsPerParse).optional(),
  outputTypes: z
    .array(OutputTypeSchema)
    .min(1)
    .max(3)
    .default(['feature', 'page-object', 'step-definitions']),
  /** Per-request opt-in to cross-provider fallback (also needs settings.llm.allowFallback). */
  allowFallback: z.boolean().default(false),
});
export type InstructionInput = z.input<typeof InstructionInputSchema>;

export const PreviewRequestSchema = InstructionInputSchema;
export type PreviewRequest = z.input<typeof PreviewRequestSchema>;

export const ParseInstructionRequestSchema = InstructionInputSchema.extend({
  consent: ConsentSchema.optional(),
});
export type ParseInstructionRequest = z.input<typeof ParseInstructionRequestSchema>;

export const PLAN_ACTIONS = [
  'navigate',
  'click',
  'double-click',
  'type',
  'clear',
  'select',
  'check',
  'uncheck',
  'hover',
  'press-key',
  'submit',
  'wait-visible',
  'assert-visible',
  'assert-hidden',
  'assert-text',
  'assert-value',
  'assert-enabled',
  'assert-url',
  'other',
] as const;
export const PlanActionSchema = z.enum(PLAN_ACTIONS);
export type PlanAction = z.infer<typeof PlanActionSchema>;

const PlanText = z.string().max(LLM_LIMITS.maxPlanTextChars);

/**
 * What the MODEL must return. Every field is required (nullable instead of optional) so the same
 * schema works with strict structured-output modes. Elements are referenced as "E1".."En".
 * This output is untrusted: the companion validates it and checks every reference.
 */
export const ModelPlanSchema = z.strictObject({
  summary: PlanText,
  steps: z
    .array(
      z.strictObject({
        action: PlanActionSchema,
        elementRef: z.string().max(10).nullable(),
        /** Literal value to type/select/assert, when the instruction gave one. */
        value: z.string().max(LLM_LIMITS.maxPlanValueChars).nullable(),
        /** Name of a test-data parameter (e.g. "username") when the value should be parameterised. */
        dataKey: z
          .string()
          .max(50)
          .regex(/^[a-z][a-zA-Z0-9]*$/)
          .nullable(),
        description: PlanText,
      }),
    )
    .min(1)
    .max(LLM_LIMITS.maxPlanSteps),
  assumptions: z.array(PlanText).max(LLM_LIMITS.maxPlanAssumptions),
  clarifications: z.array(PlanText).max(LLM_LIMITS.maxPlanAssumptions),
});
export type ModelPlan = z.infer<typeof ModelPlanSchema>;

export const PlanStepSchema = z.strictObject({
  index: z.int().min(1),
  action: PlanActionSchema,
  /** Resolved against the inspection; null for steps without a target (navigate, assert-url…). */
  elementId: z.uuid().nullable(),
  elementRef: z.string().nullable(),
  value: z.string().nullable(),
  dataKey: z.string().nullable(),
  description: z.string(),
});
export type PlanStep = z.infer<typeof PlanStepSchema>;

export const InstructionPlanSchema = z.strictObject({
  summary: z.string(),
  steps: z.array(PlanStepSchema),
  assumptions: z.array(z.string()),
  clarifications: z.array(z.string()),
});
export type InstructionPlan = z.infer<typeof InstructionPlanSchema>;

// ---- Preview / parse responses -------------------------------------------------------------

export const CostEstimateSchema = z.strictObject({
  inputTokens: z.int().nonnegative(),
  maxOutputTokens: z.int().nonnegative(),
  /** Worst case: input + the full output allowance. This amount is reserved against budgets. */
  maxCostUsd: z.number().nonnegative(),
  method: z.literal('chars-div-4'),
});
export type CostEstimate = z.infer<typeof CostEstimateSchema>;

export const BudgetStatusSchema = z.strictObject({
  budget: BudgetSchema,
  spentTodayUsd: z.number().nonnegative(),
  spentThisMonthUsd: z.number().nonnegative(),
  requestsToday: z.int().nonnegative(),
  reservedUsd: z.number().nonnegative(),
  /** Would a request with this estimate be allowed now? (only in preview/parse responses) */
  allowed: z.boolean().optional(),
  warnings: z.array(z.string()),
});
export type BudgetStatus = z.infer<typeof BudgetStatusSchema>;

export const RouteSchema = z.strictObject({
  provider: LlmProviderIdSchema,
  model: ModelIdSchema,
  endpointHost: z.string().nullable(),
  keyConfigured: z.boolean(),
});
export type Route = z.infer<typeof RouteSchema>;

export const PreviewResponseSchema = z.strictObject({
  primary: RouteSchema,
  /** Present only when fallback is allowed by settings AND this request. */
  fallback: RouteSchema.nullable(),
  consentRequired: z.boolean(),
  /** Paste this into the parse request (after reviewing the payload). */
  consentTemplate: ConsentSchema,
  payload: z.strictObject({ system: z.string(), user: z.string() }),
  redactions: z.strictObject({
    instruction: z.array(z.string()),
    elementsSanitized: z.int().nonnegative(),
  }),
  elements: z.array(z.strictObject({ ref: z.string(), elementId: z.uuid(), tagName: z.string() })),
  estimate: CostEstimateSchema,
  budget: BudgetStatusSchema,
});
export type PreviewResponse = z.infer<typeof PreviewResponseSchema>;

export const AttemptSchema = z.strictObject({
  provider: LlmProviderIdSchema,
  model: z.string(),
  outcome: z.enum(['success', 'error']),
  errorCode: ErrorCodeSchema.nullable(),
  retries: z.int().nonnegative(),
  durationMs: z.int().nonnegative(),
});
export type Attempt = z.infer<typeof AttemptSchema>;

export const UsageSummarySchema = z.strictObject({
  inputTokens: z.int().nonnegative(),
  outputTokens: z.int().nonnegative(),
  costUsd: z.number().nonnegative(),
  /** true when the provider did not report token counts and the estimate was recorded. */
  estimated: z.boolean(),
});

export const ParseInstructionResponseSchema = z.strictObject({
  plan: InstructionPlanSchema,
  servedBy: z.strictObject({
    provider: LlmProviderIdSchema,
    /** The model that actually answered (Claude refusal fallback can change it). */
    model: z.string(),
  }),
  fallbackUsed: z.boolean(),
  attempts: z.array(AttemptSchema),
  usage: UsageSummarySchema,
  warnings: z.array(z.string()),
});
export type ParseInstructionResponse = z.infer<typeof ParseInstructionResponseSchema>;

// ---- Usage ---------------------------------------------------------------------------------

export const UsageQuerySchema = z.strictObject({
  period: z.enum(['day', 'month', 'all']).default('month'),
});

const UsageBucketSchema = z.strictObject({
  key: z.string(),
  requests: z.int().nonnegative(),
  errors: z.int().nonnegative(),
  inputTokens: z.int().nonnegative(),
  outputTokens: z.int().nonnegative(),
  costUsd: z.number().nonnegative(),
});

export const UsageResponseSchema = z.strictObject({
  period: z.enum(['day', 'month', 'all']),
  from: z.iso.datetime().nullable(),
  totals: UsageBucketSchema.omit({ key: true }),
  byProvider: z.array(UsageBucketSchema),
  byModel: z.array(UsageBucketSchema),
  byFeature: z.array(UsageBucketSchema),
  budget: BudgetStatusSchema,
  recordsKept: z.int().nonnegative(),
});
export type UsageResponse = z.infer<typeof UsageResponseSchema>;
