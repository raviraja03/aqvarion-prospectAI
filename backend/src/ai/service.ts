import { env } from '../config/env'
import { logger } from '../config/logger'
import { AiGenerationLog } from '../models'
import { AnthropicAiClient } from './anthropic-client'
import { AiError, type AiClient, type StructuredRequest, type StructuredResponse } from './client'
import { MockAiClient } from './mock-client'
import { PROMPT_VERSION } from './prompts'

// USD per million tokens (input, output) - estimation only; keep in sync with provider pricing.
const PRICING: Array<[prefix: string, input: number, output: number]> = [
  ['claude-opus-5-5', 4, 20], ['claude-opus-5', 5, 25], ['claude-sonnet-5', 2, 10], ['claude-haiku-5-5', 0.1, 0.5],
  ['claude-fable-5-2', 8, 40],
]
export function estimateCost(model: string, input: number, output: number): number | null {
  const p = PRICING.find(([prefix]) => model.startsWith(prefix))
  return p ? (input * p[1] + output * p[2]) / 1_000_000 : null
}

let override: AiClient | null = null
let cached: AiClient | null = null
/** Tests inject a fake client here. */
export function setAiClientForTests(c: AiClient | null) { override = c }

export function getAiClient(): AiClient {
  if (override) return override
  if (cached) return cached
  const e = env()
  cached = e.AI_PROVIDER === 'mock'
    ? new MockAiClient()
    : new AnthropicAiClient({ apiKey: e.ANTHROPIC_API_KEY!, model: e.ANTHROPIC_MODEL, effort: e.ANTHROPIC_EFFORT, maxTokens: e.AI_MAX_OUTPUT_TOKENS })
  return cached
}

export interface RunContext { userId?: string | null; prospectId?: string; analysisId?: string; generationId?: string }

/** Single entry point for every model call: runs it and records usage whether it succeeds or fails. */
export async function runAi<T>(req: StructuredRequest<T>, ctx: RunContext): Promise<StructuredResponse<T>> {
  const client = getAiClient()
  const started = Date.now()
  const base = {
    userId: ctx.userId ?? null, prospectId: ctx.prospectId ?? null, analysisId: ctx.analysisId ?? null,
    generationId: ctx.generationId ?? null, task: req.task, model: client.model, promptVersion: req.promptVersion ?? PROMPT_VERSION,
  }
  try {
    const res = await client.generate(req)
    await AiGenerationLog.create({
      ...base, model: res.model, inputTokens: res.inputTokens, outputTokens: res.outputTokens,
      costUsd: estimateCost(res.model, res.inputTokens, res.outputTokens), latencyMs: Date.now() - started, status: 'success',
    }).catch((err) => logger.error({ err }, 'failed to write ai log'))
    return res
  } catch (e) {
    const ai = e instanceof AiError ? e : null
    await AiGenerationLog.create({
      ...base, inputTokens: ai?.usage?.inputTokens ?? 0, outputTokens: ai?.usage?.outputTokens ?? 0,
      costUsd: ai?.usage ? estimateCost(client.model, ai.usage.inputTokens, ai.usage.outputTokens) : null,
      latencyMs: Date.now() - started,
      status: ai?.code === 'AI_REFUSED' ? 'refused' : ai?.code === 'AI_INVALID_OUTPUT' ? 'invalid_output' : 'error',
      error: `${ai?.code ?? 'UNKNOWN'}: ${(e as Error).message}`.slice(0, 500),
    }).catch((err) => logger.error({ err }, 'failed to write ai log'))
    throw e
  }
}
