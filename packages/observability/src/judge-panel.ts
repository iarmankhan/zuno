import {
  NoObjectGeneratedError,
  NoOutputGeneratedError,
  Output,
  extractJsonMiddleware,
  generateText,
  wrapLanguageModel,
} from 'ai';
import type { LanguageModelV3 } from '@ai-sdk/provider';
import type { z } from 'zod';

export interface StructuredJudgeSpec<TSchema extends z.ZodTypeAny = z.ZodTypeAny> {
  readonly judgeId: string;
  readonly model: LanguageModelV3;
  readonly prompt: string;
  readonly outputSchema: TSchema;
  readonly maxOutputTokens?: number;
  readonly temperature?: number;
  readonly retryAttempts?: number;
  readonly costPerMTokensIn?: number;
  readonly costPerMTokensOut?: number;
  readonly normalizeText?: (text: string) => string;
  readonly normalizeObject?: (value: Record<string, unknown>) => unknown;
}

export interface StructuredJudgeSuccess<TOutput> {
  readonly judgeId: string;
  readonly ok: true;
  readonly value: TOutput;
  readonly rawText: string;
  readonly costUsd: number;
  readonly attempts: number;
}

export interface StructuredJudgeFailure {
  readonly judgeId: string;
  readonly ok: false;
  readonly error: string;
  readonly rawText: string | null;
  readonly costUsd: number;
  readonly attempts: number;
}

export type StructuredJudgeResult<TOutput> =
  | StructuredJudgeSuccess<TOutput>
  | StructuredJudgeFailure;

export async function runStructuredJudgePanel<TSchema extends z.ZodTypeAny>(input: {
  readonly judges: readonly StructuredJudgeSpec<TSchema>[];
}): Promise<readonly StructuredJudgeResult<z.infer<TSchema>>[]> {
  const out: Array<StructuredJudgeResult<z.infer<TSchema>>> = [];
  for (const judge of input.judges) {
    out.push(await invokeStructuredJudge(judge));
  }
  return out;
}

async function invokeStructuredJudge<TSchema extends z.ZodTypeAny>(
  judge: StructuredJudgeSpec<TSchema>,
): Promise<StructuredJudgeResult<z.infer<TSchema>>> {
  const normalizeText = judge.normalizeText ?? defaultNormalizeText;
  const retries = judge.retryAttempts ?? 1;
  const wrapped = wrapLanguageModel({
    model: judge.model,
    middleware: extractJsonMiddleware({
      transform: normalizeText,
    }),
  });

  let totalCostUsd = 0;
  for (let attempt = 1; attempt <= retries + 1; attempt += 1) {
    let result;
    try {
      result = await generateText({
        model: wrapped,
        prompt: judge.prompt,
        maxOutputTokens: judge.maxOutputTokens ?? 1500,
        temperature: judge.temperature ?? 0,
        output: Output.object({
          name: judge.judgeId,
          description: `Structured judge output for ${judge.judgeId}`,
          schema: judge.outputSchema,
        }),
      });
    } catch (e) {
      if (NoObjectGeneratedError.isInstance(e)) {
        totalCostUsd += usageCostUsd(e.usage, judge.costPerMTokensIn, judge.costPerMTokensOut);
        const recovered = recoverStructuredJudgeOutput(
          judge.outputSchema,
          e.text,
          normalizeText,
          judge.normalizeObject,
        );
        if (recovered !== null) {
          return {
            judgeId: judge.judgeId,
            ok: true,
            value: recovered,
            rawText: e.text ?? '',
            costUsd: totalCostUsd,
            attempts: attempt,
          };
        }
        if (attempt <= retries) continue;
      }
      return {
        judgeId: judge.judgeId,
        ok: false,
        error: e instanceof Error ? `${e.name}: ${e.message}` : String(e),
        rawText: null,
        costUsd: totalCostUsd,
        attempts: attempt,
      };
    }

    totalCostUsd += usageCostUsd(result.usage, judge.costPerMTokensIn, judge.costPerMTokensOut);
    try {
      // `result.output` types as `z.infer<TSchema>` which collapses to
      // `any` for a generic `TSchema extends z.ZodTypeAny`. The runtime
      // contract is sound — zod just under-specifies at the type layer.
      return {
        judgeId: judge.judgeId,
        ok: true,
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        value: result.output,
        rawText: result.text,
        costUsd: totalCostUsd,
        attempts: attempt,
      };
    } catch (e) {
      if (NoOutputGeneratedError.isInstance(e)) {
        const recovered = recoverStructuredJudgeOutput(
          judge.outputSchema,
          result.text,
          normalizeText,
          judge.normalizeObject,
        );
        if (recovered !== null) {
          return {
            judgeId: judge.judgeId,
            ok: true,
            value: recovered,
            rawText: result.text,
            costUsd: totalCostUsd,
            attempts: attempt,
          };
        }
        if (attempt <= retries) continue;
      }
      return {
        judgeId: judge.judgeId,
        ok: false,
        error: e instanceof Error ? `${e.name}: ${e.message}` : String(e),
        rawText: result.text,
        costUsd: totalCostUsd,
        attempts: attempt,
      };
    }
  }

  return {
    judgeId: judge.judgeId,
    ok: false,
    error: 'judge retry loop exhausted without a usable result',
    rawText: null,
    costUsd: totalCostUsd,
    attempts: retries + 1,
  };
}

function usageCostUsd(
  usage:
    | {
        readonly inputTokens?: number | undefined;
        readonly outputTokens?: number | undefined;
      }
    | undefined,
  inputRate = 0,
  outputRate = 0,
): number {
  const tokensIn = usage?.inputTokens ?? 0;
  const tokensOut = usage?.outputTokens ?? 0;
  return (tokensIn * inputRate + tokensOut * outputRate) / 1_000_000;
}

function recoverStructuredJudgeOutput<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  rawText: string | undefined,
  normalizeText: (text: string) => string,
  normalizeObject?: (value: Record<string, unknown>) => unknown,
): z.infer<TSchema> | null {
  if (rawText === undefined || rawText.trim().length === 0) return null;
  const normalized = normalizeText(rawText);
  const candidates = [normalized, extractFirstJsonObject(normalized)].filter(
    (value): value is string => value !== null && value.trim().length > 0,
  );
  for (const candidate of candidates) {
    const parsed = tryParseStructuredJudgeOutput(schema, candidate, normalizeObject);
    if (parsed !== null) return parsed;
  }
  return null;
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null;
}

function tryParseStructuredJudgeOutput<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  text: string,
  normalizeObject?: (value: Record<string, unknown>) => unknown,
): z.infer<TSchema> | null {
  try {
    const raw: unknown = JSON.parse(text);
    if (!isRecord(raw)) return null;
    const normalized = normalizeObject !== undefined ? normalizeObject(raw) : raw;
    const result = schema.safeParse(normalized);
    // `result.data` types as `z.infer<TSchema>` which collapses to `any`
    // for a generic `TSchema extends z.ZodTypeAny`. The runtime contract
    // is sound — zod just under-specifies at the type layer.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-return
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

function extractFirstJsonObject(text: string): string | null {
  const start = text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaping = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaping) escaping = false;
      else if (ch === '\\') escaping = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') {
      depth += 1;
      continue;
    }
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function defaultNormalizeText(text: string): string {
  return text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
}
