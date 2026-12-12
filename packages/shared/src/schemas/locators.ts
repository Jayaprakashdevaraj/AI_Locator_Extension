import { z } from 'zod';
import { ErrorCodeSchema } from '../errors.js';
import { DOM_LIMITS, LIBRARY_LIMITS, LOCATOR_LIMITS } from '../limits.js';
import { AttributesSchema, CapturedElementSchema, ElementSourceSchema } from './dom.js';

/**
 * Locator contracts (architecture §7.4, §7.5, §7.11, §7.12, §11).
 * Uniqueness, stability and intended-element verification are kept as SEPARATE fields:
 * a unique locator is not necessarily stable, and a stable one is not necessarily correct.
 */

/** Selenium-native strategies (role/text locators are expressed as XPath). */
export const LOCATOR_STRATEGIES = [
  'id',
  'name',
  'className',
  'css',
  'xpath',
  'linkText',
  'partialLinkText',
] as const;
export const LocatorStrategySchema = z.enum(LOCATOR_STRATEGIES);
export type LocatorStrategy = z.infer<typeof LocatorStrategySchema>;

/** What the locator is anchored on; drives the stability estimate. */
export const LOCATOR_BASES = [
  'test-attribute',
  'id',
  'name',
  'aria',
  'link-text',
  'text',
  'attribute',
  'class',
  'relationship',
  'label',
  'positional',
  'absolute',
  'custom',
] as const;
export const LocatorBasisSchema = z.enum(LOCATOR_BASES);
export type LocatorBasis = z.infer<typeof LocatorBasisSchema>;

export const LOCATOR_VALIDATION_STATES = [
  'generated',
  'syntax-validated',
  'dom-validated',
  'intended-element-verified',
  'failed',
  'not-validated',
] as const;
export const LocatorValidationStateSchema = z.enum(LOCATOR_VALIDATION_STATES);
export type LocatorValidationState = z.infer<typeof LocatorValidationStateSchema>;

export const UNIQUENESS_VALUES = ['unique', 'multiple', 'no-match', 'unknown'] as const;
export const UniquenessSchema = z.enum(UNIQUENESS_VALUES);
export type Uniqueness = z.infer<typeof UniquenessSchema>;

export const LevelSchema = z.enum(['high', 'medium', 'low']);
export type Level = z.infer<typeof LevelSchema>;
export const LevelOrUnknownSchema = z.enum(['high', 'medium', 'low', 'unknown']);
export type LevelOrUnknown = z.infer<typeof LevelOrUnknownSchema>;

/**
 * verified: the only match IS the selected element (DOM identity).
 * mismatch: the selected element is not among the matches (including when nothing matches).
 * among-matches: several matches, the selected element is one of them.
 * not-checked: no target to compare against (or not evaluated).
 */
export const IntendedElementSchema = z.enum([
  'verified',
  'mismatch',
  'among-matches',
  'not-checked',
]);
export type IntendedElement = z.infer<typeof IntendedElementSchema>;

export const LocatorScopeSchema = z.enum(['document', 'shadow-root']);
export type LocatorScope = z.infer<typeof LocatorScopeSchema>;

export const ExpressionSchema = z.string().min(1).max(LOCATOR_LIMITS.maxExpressionChars);

export const SCORE_DIMENSIONS = [
  'uniqueness',
  'stability',
  'readability',
  'maintainability',
  'relationship',
  'dynamicRisk',
] as const;
export const ScoreDimensionSchema = z.enum(SCORE_DIMENSIONS);
export type ScoreDimension = z.infer<typeof ScoreDimensionSchema>;

export const ScoreComponentSchema = z.strictObject({
  dimension: ScoreDimensionSchema,
  /** Weight in percent (all weights sum to 100). */
  weight: z.number().min(0).max(100),
  /** Normalised value 0..1 for this dimension. */
  value: z.number().min(0).max(1),
  points: z.number().min(0).max(100),
});
export type ScoreComponent = z.infer<typeof ScoreComponentSchema>;

const RationaleSchema = z.array(z.string().max(300)).max(LOCATOR_LIMITS.maxRationaleLines);

export const LocatorCandidateSchema = z.strictObject({
  strategy: LocatorStrategySchema,
  expression: ExpressionSchema,
  basis: LocatorBasisSchema,
  scope: LocatorScopeSchema,
  score: z.int().min(0).max(100),
  scoreBreakdown: z.array(ScoreComponentSchema).max(SCORE_DIMENSIONS.length),
  /** Absent = not measured. Never inferred from the expression. */
  matchCount: z.int().nonnegative().max(LOCATOR_LIMITS.maxCountedMatches).optional(),
  /** True when counting stopped at maxCountedMatches. */
  countCapped: z.boolean().optional(),
  uniqueness: UniquenessSchema,
  intendedElement: IntendedElementSchema,
  /** Always an estimate unless multi-snapshot evidence exists. */
  stability: LevelOrUnknownSchema,
  readability: LevelSchema,
  maintainability: LevelSchema,
  dynamicAttributeRisk: LevelOrUnknownSchema,
  validation: LocatorValidationStateSchema,
  rationale: RationaleSchema,
  warnings: z.array(z.string().max(300)).max(10),
});
export type LocatorCandidate = z.infer<typeof LocatorCandidateSchema>;

export const DynamicFindingSchema = z.strictObject({
  /** e.g. "attribute:id" or "class:css-1x2y3z" */
  target: z.string().max(200),
  risk: LevelSchema,
  reason: z.string().max(300),
});
export type DynamicFinding = z.infer<typeof DynamicFindingSchema>;

export const ShadowHostStepSchema = z.strictObject({
  /** CSS selector of the host, relative to its own root (document or parent shadow root). */
  selector: ExpressionSchema.optional(),
  matchCount: z.int().nonnegative().max(LOCATOR_LIMITS.maxCountedMatches).optional(),
  uniqueness: UniquenessSchema,
  hostTagName: z.string().max(100),
});
export type ShadowHostStep = z.infer<typeof ShadowHostStepSchema>;

export const AttributeEvidenceSchema = z.strictObject({
  attribute: z.string().max(100),
  observation: z.enum(['changed', 'unchanged', 'added', 'removed']),
});
export type AttributeEvidence = z.infer<typeof AttributeEvidenceSchema>;

export const LocatorSetSchema = z.strictObject({
  captureId: z.uuid(),
  context: ElementSourceSchema,
  generatedAt: z.iso.datetime(),
  candidates: z.array(LocatorCandidateSchema).max(LOCATOR_LIMITS.maxCandidates),
  /** Outermost host first. Empty for light-DOM elements. */
  shadowHostChain: z.array(ShadowHostStepSchema).max(DOM_LIMITS.maxShadowDepth),
  dynamicFindings: z.array(DynamicFindingSchema).max(LOCATOR_LIMITS.maxDynamicFindings),
  /** Number of DOM snapshots the stability estimate is based on. */
  snapshots: z.int().min(1).max(100),
  attributeEvidence: z.array(AttributeEvidenceSchema).max(DOM_LIMITS.maxAttributes).optional(),
  notes: z.array(z.string().max(300)).max(10),
});
export type LocatorSet = z.infer<typeof LocatorSetSchema>;

// ---- Locator validation (single expression) -----------------------------------------------------

export const LocatorInputSchema = z.strictObject({
  strategy: LocatorStrategySchema,
  expression: ExpressionSchema,
});
export type LocatorInput = z.infer<typeof LocatorInputSchema>;

export const LocatorEvaluationSchema = z.strictObject({
  strategy: LocatorStrategySchema,
  expression: z.string().max(LOCATOR_LIMITS.maxExpressionChars),
  syntaxValid: z.boolean(),
  matchCount: z.int().nonnegative().max(LOCATOR_LIMITS.maxCountedMatches).optional(),
  countCapped: z.boolean().optional(),
  uniqueness: UniquenessSchema,
  intendedElement: IntendedElementSchema,
  validation: LocatorValidationStateSchema,
  errorCode: ErrorCodeSchema.optional(),
  error: z.string().max(300).optional(),
});
export type LocatorEvaluation = z.infer<typeof LocatorEvaluationSchema>;

// ---- POST /locators/generate ---------------------------------------------------------------------

export const GenerateLocatorsRequestSchema = z.strictObject({
  html: z.string().min(1).max(DOM_LIMITS.maxHtmlChars),
  selector: z.string().trim().min(1).max(DOM_LIMITS.maxSelectorChars),
  maxResults: z.int().min(1).max(LOCATOR_LIMITS.maxGenerateResults).optional(),
});
export type GenerateLocatorsRequest = z.infer<typeof GenerateLocatorsRequestSchema>;

export const GenerateLocatorsResponseSchema = z.strictObject({
  matchCount: z.int().nonnegative(),
  returnedCount: z.int().nonnegative(),
  truncated: z.boolean(),
  results: z
    .array(z.strictObject({ element: CapturedElementSchema, locators: LocatorSetSchema }))
    .max(LOCATOR_LIMITS.maxGenerateResults),
  warnings: z.array(z.string().max(300)).max(DOM_LIMITS.maxWarnings),
});
export type GenerateLocatorsResponse = z.infer<typeof GenerateLocatorsResponseSchema>;

// ---- POST /locators/validate ---------------------------------------------------------------------

export const ValidateLocatorsRequestSchema = z.strictObject({
  html: z.string().min(1).max(DOM_LIMITS.maxHtmlChars),
  locators: z.array(LocatorInputSchema).min(1).max(LOCATOR_LIMITS.maxLocatorsPerRequest),
  /** CSS selector of the intended element. Its first match is the target. */
  targetSelector: z.string().trim().min(1).max(DOM_LIMITS.maxSelectorChars).optional(),
});
export type ValidateLocatorsRequest = z.infer<typeof ValidateLocatorsRequestSchema>;

export const ValidateLocatorsResponseSchema = z.strictObject({
  targetMatchCount: z.int().nonnegative().optional(),
  results: z.array(LocatorEvaluationSchema).max(LOCATOR_LIMITS.maxLocatorsPerRequest),
  warnings: z.array(z.string().max(300)).max(DOM_LIMITS.maxWarnings),
});
export type ValidateLocatorsResponse = z.infer<typeof ValidateLocatorsResponseSchema>;

// ---- Locator library -------------------------------------------------------------------------------

const HttpOriginSchema = z
  .string()
  .max(300)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === value;
    } catch {
      return false;
    }
  }, 'must be an http(s) origin such as https://example.com (no path)');

export const LibraryValidationSchema = z.strictObject({
  state: LocatorValidationStateSchema,
  matchCount: z.int().nonnegative().max(LOCATOR_LIMITS.maxCountedMatches).optional(),
  uniqueness: UniquenessSchema,
  intendedElement: IntendedElementSchema,
  checkedAt: z.iso.datetime(),
  context: ElementSourceSchema,
  pageOrigin: HttpOriginSchema.optional(),
});
export type LibraryValidation = z.infer<typeof LibraryValidationSchema>;

export const LibraryStabilitySchema = z.strictObject({
  estimate: LevelOrUnknownSchema,
  snapshots: z.int().min(1).max(100),
  dynamicAttributeRisk: LevelOrUnknownSchema,
});
export type LibraryStability = z.infer<typeof LibraryStabilitySchema>;

const TrimmedText = (max: number): z.ZodString => z.string().trim().min(1).max(max);

export const LibraryEntryInputSchema = z.strictObject({
  name: TrimmedText(LIBRARY_LIMITS.maxNameChars),
  group: TrimmedText(LIBRARY_LIMITS.maxGroupChars),
  description: z.string().trim().max(LIBRARY_LIMITS.maxDescriptionChars).optional(),
  strategy: LocatorStrategySchema,
  expression: ExpressionSchema,
  score: z.int().min(0).max(100).optional(),
  validation: LibraryValidationSchema.optional(),
  stability: LibraryStabilitySchema.optional(),
  inspectionId: z.uuid().optional(),
});
export type LibraryEntryInput = z.infer<typeof LibraryEntryInputSchema>;

export const LibraryHistoryItemSchema = z.strictObject({
  revision: z.int().min(1),
  updatedAt: z.iso.datetime(),
  entry: LibraryEntryInputSchema,
});
export type LibraryHistoryItem = z.infer<typeof LibraryHistoryItemSchema>;

export const LibraryEntrySchema = LibraryEntryInputSchema.extend({
  id: z.uuid(),
  revision: z.int().min(1),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  /** Previous versions, newest first. */
  history: z.array(LibraryHistoryItemSchema).max(LIBRARY_LIMITS.maxHistory),
});
export type LibraryEntry = z.infer<typeof LibraryEntrySchema>;

export const LibrarySummarySchema = LibraryEntrySchema.omit({ history: true });
export type LibrarySummary = z.infer<typeof LibrarySummarySchema>;

export const LibraryListQuerySchema = z.strictObject({
  q: z.string().trim().max(LIBRARY_LIMITS.maxQueryChars).optional(),
  group: z.string().trim().max(LIBRARY_LIMITS.maxGroupChars).optional(),
  strategy: LocatorStrategySchema.optional(),
  limit: z.coerce.number().int().min(1).max(LIBRARY_LIMITS.maxPageSize).optional(),
  /** Opaque pagination cursor returned as nextCursor. */
  cursor: z
    .string()
    .regex(/^\d{1,6}$/)
    .optional(),
});
export type LibraryListQuery = z.infer<typeof LibraryListQuerySchema>;

export const LibraryListResponseSchema = z.strictObject({
  items: z.array(LibrarySummarySchema).max(LIBRARY_LIMITS.maxPageSize),
  total: z.int().nonnegative(),
  nextCursor: z.string().optional(),
  groups: z.array(z.string().max(LIBRARY_LIMITS.maxGroupChars)).max(LIBRARY_LIMITS.maxEntries),
});
export type LibraryListResponse = z.infer<typeof LibraryListResponseSchema>;

export const LibraryIdParamsSchema = z.strictObject({ id: z.uuid() });

export const LIBRARY_EXPORT_FORMAT = 'ai-locator-library';

export const LibraryExportSchema = z.strictObject({
  format: z.literal(LIBRARY_EXPORT_FORMAT),
  version: z.literal(1),
  exportedAt: z.iso.datetime(),
  entries: z.array(LibraryEntrySchema).max(LIBRARY_LIMITS.maxEntries),
});
export type LibraryExport = z.infer<typeof LibraryExportSchema>;

/** Imported entries get new ids and a fresh history; exported metadata is validated, then ignored. */
export const LibraryImportEntrySchema = LibraryEntryInputSchema.extend({
  id: z.uuid().optional(),
  revision: z.int().min(1).optional(),
  createdAt: z.iso.datetime().optional(),
  updatedAt: z.iso.datetime().optional(),
  history: z.array(LibraryHistoryItemSchema).max(LIBRARY_LIMITS.maxHistory).optional(),
});

export const LibraryImportRequestSchema = z.strictObject({
  format: z.literal(LIBRARY_EXPORT_FORMAT),
  version: z.literal(1),
  exportedAt: z.iso.datetime().optional(),
  entries: z.array(LibraryImportEntrySchema).min(1).max(LIBRARY_LIMITS.maxEntries),
});
export type LibraryImportRequest = z.infer<typeof LibraryImportRequestSchema>;

export const LibraryImportResponseSchema = z.strictObject({
  imported: z.int().nonnegative(),
  duplicatesSkipped: z.int().nonnegative(),
  total: z.int().nonnegative(),
});
export type LibraryImportResponse = z.infer<typeof LibraryImportResponseSchema>;

// ---- Live-page revalidation / testing payloads (extension messaging) ----------------------------

export const RevalidateResultSchema = z.discriminatedUnion('found', [
  z.strictObject({
    found: z.literal(true),
    /** true when the originally captured node is gone and the element was re-found by locator. */
    stale: z.boolean(),
    foundBy: LocatorInputSchema.optional(),
    /** Re-found element has the same tag and non-dynamic attributes as the original capture. */
    fingerprintMatch: z.boolean().optional(),
    locators: LocatorSetSchema,
    attributes: AttributesSchema,
  }),
  z.strictObject({
    found: z.literal(false),
    stale: z.literal(true),
    reason: z.string().max(300),
  }),
]);
export type RevalidateResult = z.infer<typeof RevalidateResultSchema>;

export const LocatorTestResultSchema = z.strictObject({
  evaluation: LocatorEvaluationSchema,
  highlighted: z.int().nonnegative().max(LOCATOR_LIMITS.maxHighlights),
});
export type LocatorTestResult = z.infer<typeof LocatorTestResultSchema>;
