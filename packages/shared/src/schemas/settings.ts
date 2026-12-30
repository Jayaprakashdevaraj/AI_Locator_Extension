import { z } from 'zod';
import { LLM_LIMITS } from '../limits.js';
import {
  CostPreferenceSchema,
  FrameworkSchema,
  LanguageSchema,
  LlmProviderIdSchema,
  LogLevelSchema,
} from './common.js';

/** Provider model id (validated against the companion's model catalogue on save). */
export const ModelIdSchema = z
  .string()
  .min(1)
  .max(LLM_LIMITS.maxModelIdChars)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/, 'invalid model id');

/** Model chosen per provider. null = the catalogue default for the cost preference. */
export const ProviderModelsSchema = z
  .object({
    openai: ModelIdSchema.nullable(),
    claude: ModelIdSchema.nullable(),
    groq: ModelIdSchema.nullable(),
    mock: ModelIdSchema.nullable(),
  })
  .strict();
export type ProviderModels = z.infer<typeof ProviderModelsSchema>;

const UsdLimitSchema = z.number().positive().max(LLM_LIMITS.maxBudgetUsd).nullable();

/** Spending limits (architecture §14.2). null = no limit of that kind. */
export const BudgetSchema = z
  .object({
    dailyUsd: UsdLimitSchema,
    monthlyUsd: UsdLimitSchema,
    maxRequestsPerDay: z.int().min(1).max(LLM_LIMITS.maxRequestsPerDay).nullable(),
    /** A warning is returned once this share of a limit is used. */
    warnAtPercent: z.int().min(1).max(100),
  })
  .strict();
export type Budget = z.infer<typeof BudgetSchema>;

/**
 * Non-secret user settings. API keys / tokens are intentionally NOT part of this
 * schema and are rejected by `.strict()` if a client tries to send them.
 */
export const SettingsSchema = z
  .object({
    defaults: z
      .object({
        language: LanguageSchema,
        framework: FrameworkSchema,
        bdd: z.boolean(),
      })
      .strict(),
    llm: z
      .object({
        primaryProvider: LlmProviderIdSchema.nullable(),
        secondaryProvider: LlmProviderIdSchema.nullable(),
        costPreference: CostPreferenceSchema,
        models: ProviderModelsSchema,
        /**
         * Master switch for cross-provider fallback. Each request must ALSO opt in (and, when
         * consent is required, name the secondary destination).
         */
        allowFallback: z.boolean(),
        /**
         * Claude only: let Anthropic re-run a safety-declined request on another Claude model
         * inside the same call (server-side fallback). Never leaves the Claude provider.
         */
        claudeRefusalFallback: z.boolean(),
        budget: BudgetSchema,
      })
      .strict()
      .refine(
        (llm) =>
          llm.primaryProvider === null ||
          llm.secondaryProvider === null ||
          llm.primaryProvider !== llm.secondaryProvider,
        {
          error: 'secondaryProvider must differ from primaryProvider',
          path: ['secondaryProvider'],
        },
      )
      .refine((llm) => !(llm.primaryProvider === null && llm.secondaryProvider !== null), {
        error: 'secondaryProvider requires a primaryProvider',
        path: ['secondaryProvider'],
      }),
    privacy: z
      .object({
        redactSensitiveValues: z.boolean(),
        requireConsentBeforeAiTransmission: z.boolean(),
        retentionDays: z.number().int().min(1).max(365),
      })
      .strict(),
    diagnostics: z
      .object({
        logLevel: LogLevelSchema,
      })
      .strict(),
  })
  .strict();

export type Settings = z.infer<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: Settings = Object.freeze({
  defaults: { language: 'java', framework: 'selenium', bdd: true },
  llm: {
    primaryProvider: null,
    secondaryProvider: null,
    costPreference: 'balanced',
    models: { openai: null, claude: null, groq: null, mock: null },
    allowFallback: false,
    claudeRefusalFallback: true,
    budget: { dailyUsd: 5, monthlyUsd: 50, maxRequestsPerDay: 500, warnAtPercent: 80 },
  },
  privacy: {
    redactSensitiveValues: true,
    requireConsentBeforeAiTransmission: true,
    retentionDays: 30,
  },
  diagnostics: { logLevel: 'info' },
});

export const SettingsResponseSchema = z
  .object({
    revision: z.number().int().nonnegative(),
    updatedAt: z.iso.datetime().nullable(),
    settings: SettingsSchema,
  })
  .strict();
export type SettingsResponse = z.infer<typeof SettingsResponseSchema>;
