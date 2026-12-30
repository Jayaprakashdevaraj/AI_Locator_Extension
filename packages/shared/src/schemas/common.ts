import { z } from 'zod';

export const LANGUAGES = ['java', 'python', 'typescript', 'javascript'] as const;
export const LanguageSchema = z.enum(LANGUAGES);
export type Language = z.infer<typeof LanguageSchema>;

export const FRAMEWORKS = ['selenium', 'playwright', 'cypress'] as const;
export const FrameworkSchema = z.enum(FRAMEWORKS);
export type Framework = z.infer<typeof FrameworkSchema>;

/**
 * `mock` is a deterministic offline provider for manual/automated testing. The companion only
 * accepts it when started with COMPANION_ENABLE_MOCK_PROVIDER=true.
 */
export const LLM_PROVIDERS = ['openai', 'claude', 'groq', 'mock'] as const;
export const LlmProviderIdSchema = z.enum(LLM_PROVIDERS);
export type LlmProviderId = z.infer<typeof LlmProviderIdSchema>;

/** Providers that call a real, paid, remote API. */
export const REMOTE_LLM_PROVIDERS = [
  'openai',
  'claude',
  'groq',
] as const satisfies readonly LlmProviderId[];

export const COST_PREFERENCES = ['low-cost', 'balanced', 'quality'] as const;
export const CostPreferenceSchema = z.enum(COST_PREFERENCES);
export type CostPreference = z.infer<typeof CostPreferenceSchema>;

export const LOG_LEVELS = ['error', 'warn', 'info', 'debug'] as const;
export const LogLevelSchema = z.enum(LOG_LEVELS);
export type LogLevel = z.infer<typeof LogLevelSchema>;
