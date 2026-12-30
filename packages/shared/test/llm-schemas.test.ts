import { describe, expect, it } from 'vitest';
import {
  ConsentSchema,
  DEFAULT_SETTINGS,
  ModelPlanSchema,
  ParseInstructionRequestSchema,
  SetApiKeyRequestSchema,
  SettingsSchema,
} from '../src/index.js';

const validStep = {
  action: 'click',
  elementRef: 'E1',
  value: null,
  dataKey: null,
  description: 'Click login',
};

describe('settings (Phase 3 fields)', () => {
  it('accepts the defaults', () => {
    expect(SettingsSchema.safeParse(DEFAULT_SETTINGS).success).toBe(true);
  });

  it('rejects a negative or absurd budget', () => {
    for (const dailyUsd of [-1, 0, 1e9]) {
      const result = SettingsSchema.safeParse({
        ...DEFAULT_SETTINGS,
        llm: { ...DEFAULT_SETTINGS.llm, budget: { ...DEFAULT_SETTINGS.llm.budget, dailyUsd } },
      });
      expect(result.success).toBe(false);
    }
  });

  it('rejects malformed model ids', () => {
    const result = SettingsSchema.safeParse({
      ...DEFAULT_SETTINGS,
      llm: { ...DEFAULT_SETTINGS.llm, models: { ...DEFAULT_SETTINGS.llm.models, claude: 'a b' } },
    });
    expect(result.success).toBe(false);
  });
});

describe('SetApiKeyRequestSchema', () => {
  it('accepts a plausible key', () => {
    expect(SetApiKeyRequestSchema.safeParse({ apiKey: `sk-ant-${'x'.repeat(30)}` }).success).toBe(
      true,
    );
  });
  it('rejects whitespace, short keys and extra fields', () => {
    expect(SetApiKeyRequestSchema.safeParse({ apiKey: `sk-ant ${'x'.repeat(30)}` }).success).toBe(
      false,
    );
    expect(SetApiKeyRequestSchema.safeParse({ apiKey: 'short' }).success).toBe(false);
    expect(
      SetApiKeyRequestSchema.safeParse({ apiKey: `sk-${'x'.repeat(30)}`, provider: 'x' }).success,
    ).toBe(false);
  });
});

describe('ModelPlanSchema (untrusted model output)', () => {
  const plan = { summary: 's', steps: [validStep], assumptions: [], clarifications: [] };

  it('accepts a valid plan', () => {
    expect(ModelPlanSchema.safeParse(plan).success).toBe(true);
  });
  it('rejects unknown fields, unknown actions, empty steps and missing nullable fields', () => {
    expect(ModelPlanSchema.safeParse({ ...plan, extra: 1 }).success).toBe(false);
    expect(
      ModelPlanSchema.safeParse({ ...plan, steps: [{ ...validStep, action: 'rm -rf' }] }).success,
    ).toBe(false);
    expect(ModelPlanSchema.safeParse({ ...plan, steps: [] }).success).toBe(false);
    const withoutValue: Partial<typeof validStep> = { ...validStep };
    delete withoutValue.value;
    expect(ModelPlanSchema.safeParse({ ...plan, steps: [withoutValue] }).success).toBe(false);
  });
  it('rejects oversized text and too many steps', () => {
    expect(ModelPlanSchema.safeParse({ ...plan, summary: 'x'.repeat(301) }).success).toBe(false);
    expect(
      ModelPlanSchema.safeParse({ ...plan, steps: Array.from({ length: 31 }, () => validStep) })
        .success,
    ).toBe(false);
  });
});

describe('consent', () => {
  it('requires acknowledged: true and at least one destination', () => {
    expect(
      ConsentSchema.safeParse({
        acknowledged: false,
        destinations: [{ provider: 'claude', model: 'm' }],
      }).success,
    ).toBe(false);
    expect(ConsentSchema.safeParse({ acknowledged: true, destinations: [] }).success).toBe(false);
    expect(
      ConsentSchema.safeParse({
        acknowledged: true,
        destinations: [{ provider: 'claude', model: 'm' }],
      }).success,
    ).toBe(true);
  });

  it('parse requests default outputTypes and allowFallback', () => {
    const parsed = ParseInstructionRequestSchema.parse({
      instruction: 'Log in',
      inspectionId: '00000000-0000-4000-8000-000000000000',
    });
    expect(parsed.allowFallback).toBe(false);
    expect(parsed.outputTypes).toEqual(['feature', 'page-object', 'step-definitions']);
  });
});
