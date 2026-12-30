import type { CatalogModel, LlmProviderId } from '@ai-locator/shared';

export interface GenerateRequest {
  model: CatalogModel;
  system: string;
  user: string;
  /** Provider-neutral JSON schema the reply must follow (see wire-schema.ts). */
  jsonSchema: Record<string, unknown>;
  schemaName: string;
  maxOutputTokens: number;
  signal: AbortSignal;
  /** Claude only: server-side refusal fallback to another Claude model. */
  claudeRefusalFallback: boolean;
}

export interface GenerateResult {
  /** Raw model text, expected to be JSON. Untrusted. */
  text: string;
  /** Model that actually produced the answer. */
  servedModel: string;
  inputTokens: number | null;
  outputTokens: number | null;
}

/** Common provider interface (architecture §7.13). One instance per call; it holds the key. */
export interface LlmProviderAdapter {
  readonly id: LlmProviderId;
  /** Live model ids (bounded). */
  listModels(signal: AbortSignal): Promise<string[]>;
  generate(request: GenerateRequest): Promise<GenerateResult>;
}

export interface AdapterOptions {
  apiKey: string;
  timeoutMs: number;
  /** Egress-guarded fetch (only the provider's own host is reachable). */
  fetch: typeof fetch;
}
