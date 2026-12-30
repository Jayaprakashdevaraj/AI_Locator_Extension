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

/** Limits of the locator engine (Phase 2). */
export const LOCATOR_LIMITS = Object.freeze({
  maxExpressionChars: 500,
  /** Attribute / text values longer than this are never used inside a locator. */
  maxValueChars: 100,
  maxTextChars: 80,
  maxCandidates: 20,
  /** Match counting stops reporting beyond this number. */
  maxCountedMatches: 1000,
  /** Locators accepted by one validate request / one revalidation. */
  maxLocatorsPerRequest: 50,
  /** Elements returned by one POST /locators/generate. */
  maxGenerateResults: 10,
  /** Ancestors examined when looking for a stable anchor. */
  maxAnchorDepth: 6,
  maxPathSteps: 12,
  maxRationaleLines: 12,
  maxDynamicFindings: 20,
  /** Complexity limits for user-supplied expressions. */
  maxXPathDescendantSteps: 8,
  maxPredicates: 12,
  maxCssPseudoFunctions: 6,
  /** Live-page time budget for evaluating the candidates of one element. */
  evaluationBudgetMs: 250,
  /**
   * jsdom's XPath engine and its :nth-* / :has() matching are super-linear (~200 ms per '//' query
   * at 3,000 elements; seconds for :nth-of-type among thousands of siblings). Above this size,
   * pasted HTML gets SYNTAX checks only for those queries (never a guessed count).
   */
  maxSlowQueryDocumentElements: 2000,
  /** Companion time budget for measuring candidates in one generate request (all elements). */
  companionBudgetMs: 3000,
  /** Companion time budget for expensive queries (XPath, :nth-*, :has) in one validate request. */
  validateExpensiveBudgetMs: 2000,
  maxHighlights: 50,
});

export const LIBRARY_LIMITS = Object.freeze({
  maxEntries: 5000,
  maxHistory: 20,
  maxNameChars: 100,
  maxGroupChars: 100,
  maxDescriptionChars: 500,
  maxQueryChars: 100,
  defaultPageSize: 50,
  maxPageSize: 100,
  /** Max bytes of a POST /library/import body. */
  importBodyBytes: 8 * 1024 * 1024,
});

/** Limits of the LLM gateway and instruction engine (Phase 3). */
export const LLM_LIMITS = Object.freeze({
  minApiKeyChars: 20,
  maxApiKeyChars: 300,
  maxModelIdChars: 100,
  /** Instruction text is redacted as a whole, so it is capped at the redaction input limit. */
  maxInstructionChars: 1000,
  maxElementsPerParse: 25,
  maxPlanSteps: 30,
  maxPlanTextChars: 300,
  maxPlanValueChars: 200,
  maxPlanAssumptions: 10,
  /** Max output tokens requested from a provider (thinking tokens included where they count). */
  maxOutputTokens: 8000,
  /** Hard cap on the estimated input size of one request. */
  maxInputTokens: 30_000,
  /** Per-attempt provider timeout. */
  requestTimeoutMs: 90_000,
  /** Retries per provider for transient failures (rate limit, 5xx, timeout, connection). */
  maxRetries: 2,
  backoffBaseMs: 500,
  backoffMaxMs: 8000,
  /** A provider Retry-After longer than this is not waited for; the error is returned. */
  maxRetryAfterMs: 30_000,
  /** Usage records kept on disk (oldest dropped first). */
  maxUsageRecords: 5000,
  maxLiveModels: 100,
  maxBudgetUsd: 10_000,
  maxRequestsPerDay: 100_000,
});

/** Limits of the code generator (Phase 4). */
export const CODEGEN_LIMITS = Object.freeze({
  maxIdentifierChars: 60,
  maxNameChars: 120,
  maxStepTextChars: 200,
  maxScenarios: 20,
  maxStepsPerScenario: 30,
  maxBackgroundSteps: 10,
  maxTags: 5,
  maxExampleColumns: 10,
  maxExampleRows: 20,
  maxCellChars: 100,
  maxTableRows: 20,
  maxPageMethods: 40,
  maxStepDefinitions: 60,
  maxPatternChars: 200,
  maxPatternParameters: 6,
  maxExistingFiles: 20,
  maxExistingFileChars: 100_000,
  maxExistingTotalChars: 300_000,
  /** Lines longer than this are skipped by the Java parser (keeps regex work bounded). */
  maxParsedLineChars: 1000,
  maxExistingSteps: 500,
  maxExistingMethods: 1000,
});

export const INSPECTION_LIMITS = Object.freeze({
  maxSessions: 50,
  maxElementsPerInspection: 100,
  maxElementsPerRequest: 25,
  /** Sliding time-to-live of an in-memory inspection session. */
  ttlMs: 60 * 60 * 1000,
  sweepIntervalMs: 60 * 1000,
});
