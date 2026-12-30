import { z } from 'zod';
import { CODEGEN_LIMITS, LLM_LIMITS } from '../limits.js';
import { ConsentSchema } from './llm.js';
import { LocatorInputSchema, LocatorStrategySchema } from './locators.js';

/**
 * Phase 4 contracts: Selenium Java Page Objects + Cucumber.
 *
 * The model returns a CodegenPlan (architecture §10 intermediate representation). The companion
 * validates it and renders Java/Gherkin deterministically, so the model never writes raw code and
 * every identifier and string in the output is checked or escaped by the renderer.
 */

// ---- Java / Gherkin name rules ------------------------------------------------------------------

export const JAVA_KEYWORDS: ReadonlySet<string> = new Set(
  (
    'abstract assert boolean break byte case catch char class const continue default do double ' +
    'else enum extends final finally float for goto if implements import instanceof int interface ' +
    'long native new package private protected public return short static strictfp super switch ' +
    'synchronized this throw throws transient try void volatile while true false null var yield ' +
    'record sealed permits'
  ).split(' '),
);

const notKeyword = (v: string): boolean => !JAVA_KEYWORDS.has(v);

/** lowerCamelCase Java identifier (methods, parameters, fields). */
export const JavaIdentifierSchema = z
  .string()
  .regex(/^[a-z][A-Za-z0-9]*$/, 'must be lowerCamelCase letters/digits')
  .max(CODEGEN_LIMITS.maxIdentifierChars)
  .refine(notKeyword, 'must not be a Java keyword');

/** UpperCamelCase Java class name. */
export const JavaClassNameSchema = z
  .string()
  .regex(/^[A-Z][A-Za-z0-9]*$/, 'must be UpperCamelCase letters/digits')
  .max(CODEGEN_LIMITS.maxIdentifierChars);

const PACKAGE_SEGMENT = '[a-z][a-z0-9_]*';
export const JavaPackageSchema = z
  .string()
  .max(200)
  .regex(new RegExp(`^${PACKAGE_SEGMENT}(\\.${PACKAGE_SEGMENT})*$`), 'must be a Java package')
  .refine((v) => v.split('.').every(notKeyword), 'package segments must not be Java keywords');

export const JavaQualifiedClassSchema = z
  .string()
  .max(260)
  .regex(
    new RegExp(`^${PACKAGE_SEGMENT}(\\.${PACKAGE_SEGMENT})*\\.[A-Z][A-Za-z0-9]*$`),
    'must be a fully qualified class name, e.g. com.example.support.DriverContext',
  )
  .refine((v) => v.split('.').every(notKeyword), 'segments must not be Java keywords');

/** Project-relative directory (no "..", no leading slash or drive). */
export const RelativeDirSchema = z
  .string()
  .max(200)
  .regex(/^[A-Za-z0-9_-]+(\/[A-Za-z0-9_.-]+)*$/, 'must be a relative path like src/test/java')
  .refine((v) => !v.split('/').includes('..'), 'must not contain ".."');

/** Examples / DataTable column name, also usable as a Gherkin <placeholder>. */
export const ColumnNameSchema = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]*$/, 'letters, digits and underscores only')
  .max(40);

export const TagSchema = z.string().regex(/^@[A-Za-z0-9_-]{1,40}$/, 'tags look like @smoke');

/** Single-line text used in Gherkin names and steps (the renderer escapes it). */
const LineText = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((v) => !/[\r\n\u2028\u2029]/.test(v), 'must be a single line');

const CellText = z
  .string()
  .max(CODEGEN_LIMITS.maxCellChars)
  .refine((v) => !/[\r\n\u2028\u2029]/.test(v), 'must be a single line');

/**
 * New step patterns are Cucumber Expressions restricted to a safe subset: literal words,
 * punctuation and the parameters {string} {int} {float} {word}. No optional text "( )",
 * alternation "/", escapes or regular expressions.
 */
export const NewStepPatternSchema = z
  .string()
  .min(1)
  .max(CODEGEN_LIMITS.maxPatternChars)
  .regex(
    /^(?:[A-Za-z0-9 ,.'!?:;_-]|\{(?:string|int|float|word)\})+$/,
    'only words, punctuation and {string} {int} {float} {word} are allowed',
  )
  .refine(
    (v) => (v.match(/\{/g) ?? []).length <= CODEGEN_LIMITS.maxPatternParameters,
    `at most ${CODEGEN_LIMITS.maxPatternParameters} parameters`,
  );

// ---- Conventions ----------------------------------------------------------------------------------

export const DriverAccessSchema = z.discriminatedUnion('mode', [
  z.strictObject({
    /** Cucumber PicoContainer injects this existing class into step classes. */
    mode: z.literal('pico-container'),
    holderClass: JavaQualifiedClassSchema,
    getter: JavaIdentifierSchema,
  }),
  z.strictObject({
    /** An existing static accessor, e.g. DriverManager.getDriver(). */
    mode: z.literal('static-accessor'),
    accessorClass: JavaQualifiedClassSchema,
    getter: JavaIdentifierSchema,
  }),
]);
export type DriverAccess = z.infer<typeof DriverAccessSchema>;

export const CodegenConventionsSchema = z.strictObject({
  pagesPackage: JavaPackageSchema.default('com.example.pages'),
  stepsPackage: JavaPackageSchema.default('com.example.steps'),
  javaSourceRoot: RelativeDirSchema.default('src/test/java'),
  featureRoot: RelativeDirSchema.default('src/test/resources/features'),
  locatorStyle: z.enum(['by', 'page-factory']).default('by'),
  waitSeconds: z.int().min(1).max(120).default(10),
  driver: DriverAccessSchema.default({
    mode: 'pico-container',
    holderClass: 'com.example.support.DriverContext',
    getter: 'getDriver',
  }),
  /** Existing base page class. Its helpers are reused when pasted as existing code. */
  basePage: z
    .strictObject({
      className: JavaQualifiedClassSchema,
      /** Name of an inherited (protected) WebDriver field; null = declare our own. */
      driverField: JavaIdentifierSchema.nullable(),
      /** Name of an inherited WebDriverWait field; null = declare our own. */
      waitField: JavaIdentifierSchema.nullable(),
    })
    .nullable()
    .default(null),
});
export type CodegenConventions = z.output<typeof CodegenConventionsSchema>;

// ---- The plan (model output and render input) -------------------------------------------------

export const GHERKIN_KEYWORDS = ['Given', 'When', 'Then', 'And', 'But'] as const;
export const STEP_KEYWORDS = ['Given', 'When', 'Then'] as const;

export const GherkinStepSchema = z.strictObject({
  keyword: z.enum(GHERKIN_KEYWORDS),
  text: LineText(CODEGEN_LIMITS.maxStepTextChars),
  /** Rows of cells; the first row is the header. */
  dataTable: z
    .array(z.array(CellText).min(1).max(CODEGEN_LIMITS.maxExampleColumns))
    .min(2)
    .max(CODEGEN_LIMITS.maxTableRows)
    .nullable(),
});
export type GherkinStep = z.infer<typeof GherkinStepSchema>;

export const ScenarioSchema = z.strictObject({
  name: LineText(CODEGEN_LIMITS.maxNameChars),
  tags: z.array(TagSchema).max(CODEGEN_LIMITS.maxTags),
  kind: z.enum(['scenario', 'outline']),
  steps: z.array(GherkinStepSchema).min(1).max(CODEGEN_LIMITS.maxStepsPerScenario),
  examples: z
    .strictObject({
      headers: z.array(ColumnNameSchema).min(1).max(CODEGEN_LIMITS.maxExampleColumns),
      rows: z
        .array(z.array(CellText).min(1).max(CODEGEN_LIMITS.maxExampleColumns))
        .min(1)
        .max(CODEGEN_LIMITS.maxExampleRows),
    })
    .nullable(),
});
export type Scenario = z.infer<typeof ScenarioSchema>;

/** What a page method does. Element actions need an elementRef; page actions must not have one. */
export const PAGE_ACTIONS = [
  'click',
  'type',
  'clear',
  'select-by-visible-text',
  'check',
  'uncheck',
  'hover',
  'submit',
  'get-text',
  'get-value',
  'is-displayed',
  'is-enabled',
  'is-selected',
  'navigate',
  'get-current-url',
  'get-title',
] as const;
export const PageActionSchema = z.enum(PAGE_ACTIONS);
export type PageAction = z.infer<typeof PageActionSchema>;

export const PAGE_LEVEL_ACTIONS: ReadonlySet<PageAction> = new Set([
  'navigate',
  'get-current-url',
  'get-title',
]);
/** Actions whose method takes one String parameter. */
export const STRING_PARAM_ACTIONS: ReadonlySet<PageAction> = new Set([
  'type',
  'select-by-visible-text',
  'navigate',
]);
export const STRING_RESULT_ACTIONS: ReadonlySet<PageAction> = new Set([
  'get-text',
  'get-value',
  'get-current-url',
  'get-title',
]);
export const BOOLEAN_RESULT_ACTIONS: ReadonlySet<PageAction> = new Set([
  'is-displayed',
  'is-enabled',
  'is-selected',
]);

export const PageMethodSchema = z.strictObject({
  name: JavaIdentifierSchema,
  action: PageActionSchema,
  elementRef: z
    .string()
    .regex(/^E\d{1,2}$/)
    .nullable(),
  /** Name of the String parameter for type / select / navigate. */
  parameterName: JavaIdentifierSchema.nullable(),
  description: z.string().max(200),
});
export type PageMethod = z.infer<typeof PageMethodSchema>;

export const StepDefinitionSchema = z.strictObject({
  keyword: z.enum(STEP_KEYWORDS),
  pattern: NewStepPatternSchema,
  methodName: JavaIdentifierSchema,
  /** Page method to call; null when the step needs work the page cannot do (renders as pending). */
  pageMethod: JavaIdentifierSchema.nullable(),
  /** 0-based index of the pattern parameter passed to the page method, if it takes one. */
  argIndex: z
    .int()
    .min(0)
    .max(CODEGEN_LIMITS.maxPatternParameters - 1)
    .nullable(),
  assertion: z
    .strictObject({
      kind: z.enum(['equals', 'contains', 'is-true', 'is-false']),
      /** 0-based pattern parameter holding the expected value (equals / contains). */
      expectedArgIndex: z
        .int()
        .min(0)
        .max(CODEGEN_LIMITS.maxPatternParameters - 1)
        .nullable(),
    })
    .nullable(),
  /** DataTable step: each column value of each row is passed to a page method. */
  dataTable: z
    .strictObject({
      mappings: z
        .array(z.strictObject({ column: ColumnNameSchema, pageMethod: JavaIdentifierSchema }))
        .min(1)
        .max(CODEGEN_LIMITS.maxExampleColumns),
    })
    .nullable(),
});
export type StepDefinition = z.infer<typeof StepDefinitionSchema>;

const PlanNote = z.string().max(LLM_LIMITS.maxPlanTextChars);

export const CodegenPlanSchema = z.strictObject({
  featureName: LineText(CODEGEN_LIMITS.maxNameChars),
  featureDescription: z.string().max(500).nullable(),
  featureTags: z.array(TagSchema).max(CODEGEN_LIMITS.maxTags),
  background: z.array(GherkinStepSchema).max(CODEGEN_LIMITS.maxBackgroundSteps),
  scenarios: z.array(ScenarioSchema).min(1).max(CODEGEN_LIMITS.maxScenarios),
  pageClassName: JavaClassNameSchema,
  pageMethods: z.array(PageMethodSchema).max(CODEGEN_LIMITS.maxPageMethods),
  stepDefinitions: z.array(StepDefinitionSchema).max(CODEGEN_LIMITS.maxStepDefinitions),
  assumptions: z.array(PlanNote).max(LLM_LIMITS.maxPlanAssumptions),
  clarifications: z.array(PlanNote).max(LLM_LIMITS.maxPlanAssumptions),
});
export type CodegenPlan = z.infer<typeof CodegenPlanSchema>;

// ---- Existing code -------------------------------------------------------------------------------

export const ExistingCodeSchema = z
  .strictObject({
    files: z
      .array(
        z.strictObject({
          name: z.string().min(1).max(200),
          content: z.string().max(CODEGEN_LIMITS.maxExistingFileChars),
        }),
      )
      .max(CODEGEN_LIMITS.maxExistingFiles),
  })
  .refine(
    (v) =>
      v.files.reduce((n, f) => n + f.content.length, 0) <= CODEGEN_LIMITS.maxExistingTotalChars,
    `existing code may total at most ${CODEGEN_LIMITS.maxExistingTotalChars} characters`,
  );
export type ExistingCode = z.infer<typeof ExistingCodeSchema>;

export const ExistingStepSchema = z.strictObject({
  keyword: z.string(),
  pattern: z.string(),
  kind: z.enum(['expression', 'regex']),
  className: z.string().nullable(),
  methodName: z.string().nullable(),
  file: z.string(),
  line: z.int().min(1),
});
export type ExistingStep = z.infer<typeof ExistingStepSchema>;

export const ExistingMethodSchema = z.strictObject({
  name: z.string(),
  returnType: z.string(),
  parameters: z.array(z.strictObject({ type: z.string(), name: z.string() })),
  visibility: z.enum(['public', 'protected']),
});

export const ExistingClassSchema = z.strictObject({
  name: z.string(),
  packageName: z.string().nullable(),
  extends: z.string().nullable(),
  file: z.string(),
  methods: z.array(ExistingMethodSchema),
});
export type ExistingClass = z.infer<typeof ExistingClassSchema>;

export const ParsedExistingCodeSchema = z.strictObject({
  steps: z.array(ExistingStepSchema),
  classes: z.array(ExistingClassSchema),
  warnings: z.array(z.string()),
});
export type ParsedExistingCode = z.infer<typeof ParsedExistingCodeSchema>;

export const ParseExistingRequestSchema = z.strictObject({ existing: ExistingCodeSchema });

// ---- Requests -------------------------------------------------------------------------------------

export const OUTPUT_FILE_KINDS = ['feature', 'page-object', 'step-definitions'] as const;
export const OutputFileKindSchema = z.enum(OUTPUT_FILE_KINDS);
export type OutputFileKind = z.infer<typeof OutputFileKindSchema>;

/** One selected element with the locator chosen for it (from the Phase 2 engine). */
export const CodegenElementSchema = z.strictObject({
  elementId: z.uuid(),
  locator: LocatorInputSchema,
  /** CSS selectors of the shadow hosts, outermost first (from LocatorSet.shadowHostChain). */
  shadowHosts: z.array(z.string().min(1).max(500)).max(10).default([]),
});
export type CodegenElement = z.input<typeof CodegenElementSchema>;

const CodegenBase = z.strictObject({
  inspectionId: z.uuid(),
  elements: z.array(CodegenElementSchema).min(1).max(LLM_LIMITS.maxElementsPerParse),
  outputs: z
    .array(OutputFileKindSchema)
    .min(1)
    .max(3)
    .default([...OUTPUT_FILE_KINDS]),
  conventions: CodegenConventionsSchema.default(CodegenConventionsSchema.parse({})),
  existing: ExistingCodeSchema.default({ files: [] }),
});

export const CodegenPreviewRequestSchema = CodegenBase.extend({
  instruction: z.string().trim().min(1).max(LLM_LIMITS.maxInstructionChars),
  allowFallback: z.boolean().default(false),
});
export type CodegenPreviewRequest = z.input<typeof CodegenPreviewRequestSchema>;

export const CodegenPlanRequestSchema = CodegenPreviewRequestSchema.extend({
  consent: ConsentSchema.optional(),
});
export type CodegenPlanRequest = z.input<typeof CodegenPlanRequestSchema>;

export const CodegenRenderRequestSchema = CodegenBase.extend({ plan: CodegenPlanSchema });
export type CodegenRenderRequest = z.input<typeof CodegenRenderRequestSchema>;

// ---- Responses ------------------------------------------------------------------------------------

export const GeneratedFileSchema = z.strictObject({
  kind: OutputFileKindSchema,
  path: z.string(),
  /** additions = the class already exists: only the new members, to merge by hand (Phase 5 automates). */
  mode: z.enum(['new-file', 'additions']),
  language: z.enum(['gherkin', 'java']),
  content: z.string(),
});
export type GeneratedFile = z.infer<typeof GeneratedFileSchema>;

export const TraceEntrySchema = z.strictObject({
  scenario: z.string(),
  step: z.string(),
  stepDefinition: z.strictObject({
    pattern: z.string(),
    source: z.enum(['new', 'existing']),
    className: z.string().nullable(),
    methodName: z.string().nullable(),
  }),
  pageMethod: z.string().nullable(),
  elementRef: z.string().nullable(),
  locator: z.strictObject({ strategy: LocatorStrategySchema, expression: z.string() }).nullable(),
});
export type TraceEntry = z.infer<typeof TraceEntrySchema>;

export const ReuseEntrySchema = z.strictObject({
  kind: z.enum(['step-definition', 'page-method', 'base-helper']),
  name: z.string(),
  detail: z.string(),
});
export type ReuseEntry = z.infer<typeof ReuseEntrySchema>;

export const CodegenResultSchema = z.strictObject({
  files: z.array(GeneratedFileSchema),
  traceability: z.array(TraceEntrySchema),
  reuse: z.array(ReuseEntrySchema),
  assumptions: z.array(z.string()),
  clarifications: z.array(z.string()),
  warnings: z.array(z.string()),
});
export type CodegenResult = z.infer<typeof CodegenResultSchema>;

export const CodegenPlanResponseSchema = z.strictObject({
  plan: CodegenPlanSchema,
  result: CodegenResultSchema,
  servedBy: z.strictObject({ provider: z.string(), model: z.string() }),
  fallbackUsed: z.boolean(),
  usage: z.strictObject({
    inputTokens: z.int().nonnegative(),
    outputTokens: z.int().nonnegative(),
    costUsd: z.number().nonnegative(),
    estimated: z.boolean(),
  }),
  warnings: z.array(z.string()),
});
export type CodegenPlanResponse = z.infer<typeof CodegenPlanResponseSchema>;
