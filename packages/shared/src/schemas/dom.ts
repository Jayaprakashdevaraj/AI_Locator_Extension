import { z } from 'zod';
import { DOM_LIMITS, INSPECTION_LIMITS } from '../limits.js';
import { REDACTION_REASONS } from '../redaction/redact.js';

/**
 * Normalised, language-neutral DOM representation (architecture §7.3).
 * Every string is length-bounded; every collection is size-bounded.
 */

export const TAG_NAME_PATTERN = /^[a-z][a-z0-9._:-]{0,99}$/;
export const TagNameSchema = z.string().regex(TAG_NAME_PATTERN);

const ATTRIBUTE_NAME_PATTERN = /^[a-z_:][a-z0-9_:.-]*$/;

export const AttributesSchema = z
  .record(
    z.string().max(DOM_LIMITS.maxAttributeNameChars).regex(ATTRIBUTE_NAME_PATTERN),
    z.string().max(DOM_LIMITS.maxAttributeValueChars),
  )
  .refine((attrs) => Object.keys(attrs).length <= DOM_LIMITS.maxAttributes, {
    error: `at most ${DOM_LIMITS.maxAttributes} attributes`,
  });

export const BoundingBoxSchema = z.strictObject({
  x: z.number(),
  y: z.number(),
  width: z.number().nonnegative(),
  height: z.number().nonnegative(),
});
export type BoundingBox = z.infer<typeof BoundingBoxSchema>;

export const RedactionSchema = z.strictObject({
  target: z.string().max(200),
  reason: z.enum(REDACTION_REASONS),
});

export const DomNodeSummarySchema = z.strictObject({
  tagName: TagNameSchema,
  /** 1-based position among siblings with the same tag name. */
  nthOfType: z.int().min(1).max(1_000_000),
  attributes: AttributesSchema,
  /** Direct (own) text only, redacted and truncated. */
  text: z.string().max(DOM_LIMITS.maxSummaryTextChars).optional(),
});
export type DomNodeSummary = z.infer<typeof DomNodeSummarySchema>;

export const FRAME_STATUSES = ['accessible', 'inaccessible', 'unknown'] as const;

export const FrameBoundarySchema = z.strictObject({
  tagName: z.enum(['iframe', 'frame']),
  name: z.string().max(DOM_LIMITS.maxAttributeValueChars).optional(),
  /** Origin only (no path/query) for data minimisation. */
  srcOrigin: z.string().max(300).optional(),
  status: z.enum(FRAME_STATUSES),
  reason: z.string().max(300),
});
export type FrameBoundary = z.infer<typeof FrameBoundarySchema>;

export const ShadowBoundarySchema = z.strictObject({
  hostTagName: TagNameSchema,
  hostId: z.string().max(DOM_LIMITS.maxAttributeValueChars).optional(),
  mode: z.enum(['open', 'closed']),
});
export type ShadowBoundary = z.infer<typeof ShadowBoundarySchema>;

export const ElementSourceSchema = z.enum(['live-page', 'manual-html']);
export type ElementSource = z.infer<typeof ElementSourceSchema>;

/** An element as captured by the content script or the HTML normaliser. */
export const CapturedElementSchema = z.strictObject({
  /** Client-generated id used only to correlate UI highlights; not a security token. */
  captureId: z.uuid(),
  source: ElementSourceSchema,
  tagName: TagNameSchema,
  nthOfType: z.int().min(1).max(1_000_000),
  attributes: AttributesSchema,
  visibleText: z.string().max(DOM_LIMITS.maxTextChars).optional(),
  accessibleName: z.string().max(DOM_LIMITS.maxTextChars).optional(),
  role: z.string().max(50).optional(),
  inputType: z.string().max(30).optional(),
  /** Nearest ancestor first. Stops at a shadow-root boundary (see shadowPath). */
  parentPath: z.array(DomNodeSummarySchema).max(DOM_LIMITS.maxParentDepth),
  siblingSummary: z.array(DomNodeSummarySchema).max(DOM_LIMITS.maxSiblings),
  /** Outermost frame first. Empty for the top-level document. */
  framePath: z.array(FrameBoundarySchema).max(DOM_LIMITS.maxFrameDepth),
  /** Innermost shadow root first. Empty when the element is in the light DOM. */
  shadowPath: z.array(ShadowBoundarySchema).max(DOM_LIMITS.maxShadowDepth),
  /** Present when the element itself is an <iframe>/<frame>. */
  frameBoundary: FrameBoundarySchema.optional(),
  hostsOpenShadowRoot: z.boolean(),
  boundingBox: BoundingBoxSchema.optional(),
  warnings: z.array(z.string().max(300)).max(DOM_LIMITS.maxWarnings),
  redactions: z.array(RedactionSchema).max(DOM_LIMITS.maxRedactions),
  capturedAt: z.iso.datetime(),
});
export type CapturedElement = z.infer<typeof CapturedElementSchema>;

export const InspectedElementSchema = CapturedElementSchema.extend({
  elementId: z.uuid(),
});
export type InspectedElement = z.infer<typeof InspectedElementSchema>;

// ---- POST /dom/normalize -------------------------------------------------------------------

export const NormalizeDomRequestSchema = z.strictObject({
  html: z.string().min(1).max(DOM_LIMITS.maxHtmlChars),
  selector: z.string().trim().min(1).max(DOM_LIMITS.maxSelectorChars).optional(),
});
export type NormalizeDomRequest = z.infer<typeof NormalizeDomRequestSchema>;

export const DomBoundariesSchema = z.strictObject({
  frames: z.array(FrameBoundarySchema).max(DOM_LIMITS.maxBoundaries),
  shadowHosts: z.array(ShadowBoundarySchema).max(DOM_LIMITS.maxBoundaries),
});
export type DomBoundaries = z.infer<typeof DomBoundariesSchema>;

export const NormalizeDomResponseSchema = z.strictObject({
  /** Number of elements matched in the parsed document (measured, not estimated). */
  matchCount: z.int().nonnegative(),
  returnedCount: z.int().nonnegative(),
  truncated: z.boolean(),
  elements: z.array(CapturedElementSchema).max(DOM_LIMITS.maxMatchedElements),
  boundaries: DomBoundariesSchema,
  warnings: z.array(z.string().max(300)).max(DOM_LIMITS.maxWarnings),
});
export type NormalizeDomResponse = z.infer<typeof NormalizeDomResponseSchema>;

// ---- Inspection sessions -------------------------------------------------------------------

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

export const CreateInspectionRequestSchema = z.strictObject({
  pageOrigin: HttpOriginSchema.optional(),
  label: z.string().trim().min(1).max(100).optional(),
});
export type CreateInspectionRequest = z.infer<typeof CreateInspectionRequestSchema>;

export const InspectionSchema = z.strictObject({
  inspectionId: z.uuid(),
  label: z.string().max(100).optional(),
  pageOrigin: z.string().max(300).optional(),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  elements: z.array(InspectedElementSchema).max(INSPECTION_LIMITS.maxElementsPerInspection),
});
export type Inspection = z.infer<typeof InspectionSchema>;

export const AddElementsRequestSchema = z.strictObject({
  elements: z.array(CapturedElementSchema).min(1).max(INSPECTION_LIMITS.maxElementsPerRequest),
});
export type AddElementsRequest = z.infer<typeof AddElementsRequestSchema>;

export const AddElementsResponseSchema = z.strictObject({
  added: z.array(z.strictObject({ captureId: z.uuid(), elementId: z.uuid() })),
  /** captureIds skipped because the same element is already in the session. */
  duplicatesSkipped: z.array(z.uuid()),
  totalElements: z.int().nonnegative(),
  expiresAt: z.iso.datetime(),
});
export type AddElementsResponse = z.infer<typeof AddElementsResponseSchema>;

export const InspectionIdParamsSchema = z.strictObject({ inspectionId: z.uuid() });
export const ElementIdParamsSchema = z.strictObject({
  inspectionId: z.uuid(),
  elementId: z.uuid(),
});
