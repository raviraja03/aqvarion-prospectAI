import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { AiError, type AiClient, type StructuredRequest, type StructuredResponse } from './client'

export interface AnthropicClientConfig {
  apiKey: string
  model: string
  effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  maxTokens: number
}

/** Claude implementation. The model id comes from configuration only (ANTHROPIC_MODEL). */
export class AnthropicAiClient implements AiClient {
  private client: Anthropic
  constructor(private cfg: AnthropicClientConfig) {
    // The SDK already retries 429/5xx/connection errors (maxRetries); job-level retries cover the rest.
    this.client = new Anthropic({ apiKey: cfg.apiKey, maxRetries: 2, timeout: 120_000 })
  }
  get model() { return this.cfg.model }

  async generate<T>(req: StructuredRequest<T>): Promise<StructuredResponse<T>> {
    const content: Anthropic.ContentBlockParam[] = [
      ...(req.images ?? []).map((i): Anthropic.ImageBlockParam => ({
        type: 'image', source: { type: 'base64', media_type: i.mediaType, data: i.data },
      })),
      { type: 'text', text: req.user },
    ]
    let msg
    try {
      msg = await this.client.messages.parse({
        model: this.cfg.model,
        max_tokens: this.cfg.maxTokens,
        system: req.system,
        messages: [{ role: 'user', content }],
        output_config: { effort: this.cfg.effort, format: zodOutputFormat(req.schema as never) },
      })
    } catch (e) {
      throw mapError(e)
    }
    const usage = { inputTokens: msg.usage.input_tokens, outputTokens: msg.usage.output_tokens }
    if (msg.stop_reason === 'refusal') throw new AiError('AI_REFUSED', 'The AI declined to process this request', false, usage)
    if (msg.stop_reason === 'max_tokens') throw new AiError('AI_TRUNCATED', 'The AI response was cut off before completing', true, usage)
    const parsed = (msg as { parsed_output?: unknown }).parsed_output
    if (parsed == null) throw new AiError('AI_INVALID_OUTPUT', 'The AI response did not match the expected structure', true, usage)
    const checked = req.schema.safeParse(parsed)
    if (!checked.success) throw new AiError('AI_INVALID_OUTPUT', 'The AI response failed validation', true, usage)
    return { data: checked.data, model: msg.model, ...usage }
  }
}

function mapError(e: unknown): AiError {
  if (e instanceof AiError) return e
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
    return new AiError('AI_AUTH_FAILED', 'The AI service rejected the configured credentials', false)
  }
  if (e instanceof Anthropic.RateLimitError) return new AiError('AI_RATE_LIMITED', 'The AI service is rate limited, try again shortly', true)
  if (e instanceof Anthropic.BadRequestError) return new AiError('AI_BAD_REQUEST', `The AI service rejected the request: ${e.message}`, false)
  if (e instanceof Anthropic.APIConnectionError) return new AiError('AI_UNREACHABLE', 'Could not reach the AI service', true)
  if (e instanceof Anthropic.APIError) {
    const overloaded = e.status === 529 || (e.status !== undefined && e.status >= 500)
    return new AiError(overloaded ? 'AI_UNAVAILABLE' : 'AI_ERROR', `AI service error (${e.status ?? 'unknown'})`, overloaded)
  }
  return new AiError('AI_INVALID_OUTPUT', 'The AI response could not be parsed', true)
}
