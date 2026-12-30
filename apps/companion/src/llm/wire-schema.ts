import { z } from 'zod';

/**
 * Structured-output modes accept only a subset of JSON Schema, and the subsets differ by
 * provider. We send a reduced schema (types, enums, required, nesting) and enforce the full Zod
 * schema - lengths, counts, patterns - ourselves on the reply. Nothing the model returns is
 * trusted because a provider "guaranteed" it.
 */
const KEEP = new Set([
  'type',
  'properties',
  'required',
  'items',
  'enum',
  'anyOf',
  'additionalProperties',
  'description',
]);

function reduce(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(reduce);
  if (node === null || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (!KEEP.has(key)) continue;
    if (key === 'properties') {
      const props: Record<string, unknown> = {};
      for (const [name, schema] of Object.entries(value as Record<string, unknown>)) {
        props[name] = reduce(schema);
      }
      out[key] = props;
    } else {
      out[key] = reduce(value);
    }
  }
  return out;
}

export function toWireSchema(schema: z.ZodType): Record<string, unknown> {
  const full = z.toJSONSchema(schema, { target: 'draft-7', io: 'output' });
  return reduce(full) as Record<string, unknown>;
}
