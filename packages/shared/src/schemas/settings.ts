import { z } from 'zod';
import {
  CostPreferenceSchema,
  FrameworkSchema,
  LanguageSchema,
  LlmProviderIdSchema,
  LogLevelSchema,
} from './common.js';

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
  llm: { primaryProvider: null, secondaryProvider: null, costPreference: 'balanced' },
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
