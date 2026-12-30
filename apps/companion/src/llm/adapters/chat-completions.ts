import type { LlmProviderId } from '@ai-locator/shared';
import { LlmError } from '../llm-error.js';
import type { GenerateRequest, GenerateResult } from '../types.js';

/** The Chat Completions request fields we send (a subset both SDKs accept). */
export interface ChatCompletionBody {
  model: string;
  messages: [{ role: 'system'; content: string }, { role: 'user'; content: string }];
  max_completion_tokens: number;
  response_format:
    | {
        type: 'json_schema';
        json_schema: { name: string; strict: true; schema: Record<string, unknown> };
      }
    | { type: 'json_object' };
}

/** Shared by the OpenAI and Groq adapters (both use the Chat Completions shape). */
export function chatCompletionBody(request: GenerateRequest): ChatCompletionBody {
  const strict = request.model.structuredOutput === 'json-schema-strict';
  const system = strict
    ? request.system
    : `${request.system}\n\nReply with ONE JSON object that follows this JSON schema exactly:\n${JSON.stringify(request.jsonSchema)}`;
  return {
    model: request.model.id,
    messages: [
      { role: 'system' as const, content: system },
      { role: 'user' as const, content: request.user },
    ],
    max_completion_tokens: request.maxOutputTokens,
    response_format: strict
      ? {
          type: 'json_schema' as const,
          json_schema: { name: request.schemaName, strict: true, schema: request.jsonSchema },
        }
      : { type: 'json_object' as const },
  };
}

interface CompletionLike {
  model: string;
  choices: {
    finish_reason: string | null;
    message: { content?: string | null; refusal?: string | null };
  }[];
  usage?: { prompt_tokens: number; completion_tokens: number } | null | undefined;
}

export function readCompletion(
  provider: LlmProviderId,
  completion: CompletionLike,
): GenerateResult {
  const choice = completion.choices[0];
  if (!choice) throw new LlmError('LLM_BAD_REQUEST', provider);
  if (choice.message.refusal || choice.finish_reason === 'content_filter') {
    throw new LlmError('LLM_REFUSED', provider);
  }
  if (choice.finish_reason === 'length') throw new LlmError('LLM_OUTPUT_TRUNCATED', provider);
  return {
    text: choice.message.content ?? '',
    servedModel: completion.model,
    inputTokens: completion.usage?.prompt_tokens ?? null,
    outputTokens: completion.usage?.completion_tokens ?? null,
  };
}
