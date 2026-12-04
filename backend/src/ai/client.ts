import type { z } from 'zod'
import { AppError } from '../utils/errors'

export type AiTask = 'analysis' | 'scoring' | 'site_content' | 'site_section' | 'site_design'

export interface StructuredRequest<T> {
  task: AiTask
  /** Recorded in the usage log; defaults to the analysis prompt version. */
  promptVersion?: string
  system: string
  user: string
  schema: z.ZodType<T>
  images?: { mediaType: 'image/jpeg' | 'image/png' | 'image/webp'; data: string }[]
}

export interface StructuredResponse<T> {
  data: T
  model: string
  inputTokens: number
  outputTokens: number
}

/** Provider-agnostic seam: business logic depends on this interface, never on a vendor SDK. */
export interface AiClient {
  readonly model: string
  generate<T>(req: StructuredRequest<T>): Promise<StructuredResponse<T>>
}

export class AiError extends AppError {
  constructor(
    code: string,
    message: string,
    public retryable: boolean,
    public usage?: { inputTokens: number; outputTokens: number },
  ) {
    super(502, code, message)
    this.name = 'AiError'
  }
}
