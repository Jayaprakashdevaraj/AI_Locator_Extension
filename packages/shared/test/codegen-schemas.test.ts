import { describe, expect, it } from 'vitest';
import {
  CodegenConventionsSchema,
  CodegenRenderRequestSchema,
  ExistingCodeSchema,
  JavaQualifiedClassSchema,
  NewStepPatternSchema,
} from '../src/index.js';

describe('codegen conventions', () => {
  it('has the approved defaults', () => {
    expect(CodegenConventionsSchema.parse({})).toEqual({
      pagesPackage: 'com.example.pages',
      stepsPackage: 'com.example.steps',
      javaSourceRoot: 'src/test/java',
      featureRoot: 'src/test/resources/features',
      locatorStyle: 'by',
      waitSeconds: 10,
      driver: {
        mode: 'pico-container',
        holderClass: 'com.example.support.DriverContext',
        getter: 'getDriver',
      },
      basePage: null,
    });
  });

  it('rejects unsafe paths, packages and class names', () => {
    const bad = (patch: object) => CodegenConventionsSchema.safeParse(patch).success;
    expect(bad({ javaSourceRoot: '../outside' })).toBe(false);
    expect(bad({ javaSourceRoot: '/etc' })).toBe(false);
    expect(bad({ featureRoot: 'C:\\temp' })).toBe(false);
    expect(bad({ pagesPackage: 'com.class.pages' })).toBe(false);
    expect(bad({ pagesPackage: 'com.example;import x' })).toBe(false);
    expect(JavaQualifiedClassSchema.safeParse('com.example.support.DriverContext').success).toBe(
      true,
    );
    expect(JavaQualifiedClassSchema.safeParse('DriverContext').success).toBe(false);
  });

  it('limits new step patterns to the safe Cucumber Expression subset', () => {
    expect(NewStepPatternSchema.safeParse('the user enters {string} and {int}').success).toBe(true);
    for (const p of ['a (b)', 'a/b', 'a \\{x}', '{color}', '^regex$', 'a"b']) {
      expect(NewStepPatternSchema.safeParse(p).success).toBe(false);
    }
    expect(NewStepPatternSchema.safeParse('{string} '.repeat(7)).success).toBe(false);
  });

  it('caps pasted existing code', () => {
    const files = Array.from({ length: 4 }, (_v, i) => ({
      name: `F${i}.java`,
      content: 'x'.repeat(90_000),
    }));
    expect(ExistingCodeSchema.safeParse({ files }).success).toBe(false);
  });

  it('fills render-request defaults', () => {
    const parsed = CodegenRenderRequestSchema.parse({
      inspectionId: '00000000-0000-4000-8000-000000000000',
      elements: [
        {
          elementId: '00000000-0000-4000-8000-000000000001',
          locator: { strategy: 'id', expression: 'x' },
        },
      ],
      plan: {
        featureName: 'F',
        featureDescription: null,
        featureTags: [],
        background: [],
        scenarios: [
          {
            name: 'S',
            tags: [],
            kind: 'scenario',
            steps: [{ keyword: 'When', text: 'x', dataTable: null }],
            examples: null,
          },
        ],
        pageClassName: 'XPage',
        pageMethods: [],
        stepDefinitions: [],
        assumptions: [],
        clarifications: [],
      },
    });
    expect(parsed.outputs).toEqual(['feature', 'page-object', 'step-definitions']);
    expect(parsed.elements[0]?.shadowHosts).toEqual([]);
    expect(parsed.existing).toEqual({ files: [] });
  });
});
