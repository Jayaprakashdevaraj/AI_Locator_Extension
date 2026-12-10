import { describe, expect, it } from 'vitest';
import {
  ContentRequestSchema,
  DEFAULT_SETTINGS,
  ServiceWorkerRequestSchema,
  SettingsSchema,
  messageResultSchema,
  SwPingDataSchema,
} from '../src/index.js';

describe('SettingsSchema', () => {
  it('accepts the default settings', () => {
    expect(SettingsSchema.safeParse(DEFAULT_SETTINGS).success).toBe(true);
  });

  it('rejects unknown fields such as an apiKey (secrets never belong in settings)', () => {
    const result = SettingsSchema.safeParse({
      ...DEFAULT_SETTINGS,
      llm: { ...DEFAULT_SETTINGS.llm, apiKey: 'sk-should-not-be-here' },
    });
    expect(result.success).toBe(false);
  });

  it('rejects identical primary and secondary providers', () => {
    const result = SettingsSchema.safeParse({
      ...DEFAULT_SETTINGS,
      llm: { primaryProvider: 'openai', secondaryProvider: 'openai', costPreference: 'balanced' },
    });
    expect(result.success).toBe(false);
  });

  it('rejects a secondary provider without a primary provider', () => {
    const result = SettingsSchema.safeParse({
      ...DEFAULT_SETTINGS,
      llm: { primaryProvider: null, secondaryProvider: 'groq', costPreference: 'balanced' },
    });
    expect(result.success).toBe(false);
  });

  it('rejects out-of-range retention', () => {
    const result = SettingsSchema.safeParse({
      ...DEFAULT_SETTINGS,
      privacy: { ...DEFAULT_SETTINGS.privacy, retentionDays: 0 },
    });
    expect(result.success).toBe(false);
  });
});

describe('message schemas', () => {
  it('accepts known service-worker requests', () => {
    expect(ServiceWorkerRequestSchema.safeParse({ type: 'SW_PING' }).success).toBe(true);
    expect(ServiceWorkerRequestSchema.safeParse({ type: 'PAGE_CONNECTION_CHECK' }).success).toBe(
      true,
    );
  });

  it('rejects unknown types and extra fields', () => {
    expect(ServiceWorkerRequestSchema.safeParse({ type: 'EVAL', code: '1' }).success).toBe(false);
    expect(ServiceWorkerRequestSchema.safeParse({ type: 'SW_PING', extra: 1 }).success).toBe(false);
    expect(ContentRequestSchema.safeParse(null).success).toBe(false);
  });

  it('validates result envelopes', () => {
    const schema = messageResultSchema(SwPingDataSchema);
    expect(
      schema.safeParse({
        ok: true,
        data: { contractVersion: '1.0.0', timestamp: new Date().toISOString() },
      }).success,
    ).toBe(true);
    expect(
      schema.safeParse({ ok: false, error: { code: 'NOT_A_CODE', message: 'x' } }).success,
    ).toBe(false);
  });
});
