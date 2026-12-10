/**
 * Hard limits for DOM capture and inspection sessions. They bound memory, payload size and
 * regex work, and keep captured page data minimal (architecture §7.2 "bounded DOM fragment").
 */
export const DOM_LIMITS = Object.freeze({
  /** Max characters of HTML accepted by POST /dom/normalize. */
  maxHtmlChars: 500_000,
  /** Max elements in a parsed document before it is rejected as too complex. */
  maxDocumentElements: 50_000,
  maxSelectorChars: 500,
  maxMatchedElements: 50,
  maxAttributes: 50,
  maxAttributeNameChars: 100,
  maxAttributeValueChars: 200,
  maxTextChars: 200,
  maxSummaryTextChars: 60,
  maxSummaryAttributes: 12,
  maxParentDepth: 5,
  maxSiblings: 10,
  maxShadowDepth: 10,
  maxFrameDepth: 5,
  maxWarnings: 10,
  maxRedactions: 200,
  maxBoundaries: 50,
  /** Raw input is cut to this length BEFORE regex redaction to bound regex cost. */
  maxRedactionInputChars: 1000,
  /** Max elements captured by one area selection. */
  maxAreaElements: 25,
  /** Max nodes scanned when resolving an area selection. */
  maxAreaScanNodes: 5000,
});

export const INSPECTION_LIMITS = Object.freeze({
  maxSessions: 50,
  maxElementsPerInspection: 100,
  maxElementsPerRequest: 25,
  /** Sliding time-to-live of an in-memory inspection session. */
  ttlMs: 60 * 60 * 1000,
  sweepIntervalMs: 60 * 1000,
});
