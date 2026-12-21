// Model router for the admin area: every admin chat message and MCP ask_vivk call goes through
// runRouter, which picks a model, streams the answer and logs model, tokens and cost.
// The public chat does not use it (see src/lib/ai.ts).
import { calculateCost, type RouterModel } from './models'
import { estimateTokens, pickRoute, RouterError, type Route, type RouterMessage } from './route'
import { configuredProviders, streamModel } from './providers'
import { logRequest, type RequestSource, type RequestStatus } from './log'

export { ROUTER_MODELS } from './models'
export { RouterError, type RouterMessage } from './route'
export { configuredProviders } from './providers'

// Stay under the 60s function limit in vercel.json, leaving time to save and log
const TIME_LIMIT_MS = 50_000
const MAX_HISTORY_CHARS = 400_000

export interface RouterRequest {
  userId: string
  source: RequestSource
  messages: RouterMessage[]
  model?: string
  conversationId?: string
  signal?: AbortSignal
}

export interface RouterResult {
  text: string
  model: RouterModel
  status: RequestStatus
  inputTokens: number
  outputTokens: number
  costUsd: number
  /** Why the answer is missing or incomplete, if it is */
  notice: string | null
}

export type RouterEvent =
  | { type: 'route'; route: Route }
  | { type: 'text'; text: string }
  | { type: 'done'; result: RouterResult }

/** Newest messages that fit the size limit, starting with a user message */
export function trimHistory(messages: RouterMessage[], maxChars = MAX_HISTORY_CHARS): RouterMessage[] {
  const kept: RouterMessage[] = []
  let chars = 0
  for (const message of [...messages].reverse()) {
    if (!message.content.trim()) continue
    chars += message.content.length
    if (kept.length > 0 && chars > maxChars) break
    kept.unshift({ role: message.role, content: message.content })
  }
  while (kept.length > 0 && kept[0].role !== 'user') kept.shift()
  return kept
}

function describeProviderError(error: unknown): string {
  const status = (error as { status?: unknown })?.status
  if (status === 401 || status === 403) return 'The provider rejected the API key'
  if (status === 404) return 'The provider does not recognise this model'
  if (status === 429) return 'The provider rate limit or quota was reached'
  return typeof status === 'number' ? `The provider returned HTTP ${status}` : 'Could not reach the provider'
}

export async function* runRouter(request: RouterRequest): AsyncGenerator<RouterEvent> {
  const messages = trimHistory(request.messages)
  const route = pickRoute(messages, configuredProviders(), request.model)
  const { model } = route
  yield { type: 'route', route }

  const startedAt = Date.now()
  const timeout = AbortSignal.timeout(TIME_LIMIT_MS)
  const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout

  let text = ''
  let inputTokens: number | undefined
  let outputTokens: number | undefined
  let status: RequestStatus = 'success'
  let notice: string | null = null
  let errorDetail: string | null = null

  try {
    for await (const event of streamModel(model, messages, signal)) {
      if (event.type === 'text') {
        text += event.text
        yield { type: 'text', text: event.text }
      } else if (event.type === 'usage') {
        inputTokens = event.inputTokens ?? inputTokens
        outputTokens = event.outputTokens ?? outputTokens
      } else if (event.reason === 'refusal') {
        status = 'refused'
        notice = 'The model declined this request.'
      } else if (event.reason === 'max_tokens') {
        notice = 'The answer reached the length limit and was cut off.'
      }
    }
    // The SDKs can end the stream quietly on abort instead of throwing
    if (signal.aborted) throw signal.reason
    if (!text && status === 'success') {
      status = 'error'
      notice = notice ?? 'The model returned no text.'
    }
  } catch (error) {
    if (signal.aborted) {
      status = 'aborted'
      notice = timeout.aborted ? 'The answer took too long and was cut off.' : 'Stopped.'
    } else {
      status = 'error'
      notice = `${describeProviderError(error)}.`
      errorDetail = error instanceof Error ? error.message : String(error)
      console.error(`Admin router request to ${model.id} failed:`, errorDetail)
    }
  }

  // A request that fails outright is not billed. One that is cut off is, but the provider's
  // final count never arrives, so estimate it.
  const billed = status !== 'error' || text.length > 0 || inputTokens !== undefined
  const tokensEstimated = billed && (inputTokens === undefined || outputTokens === undefined || status === 'aborted')
  if (billed) {
    inputTokens ??= messages.reduce((sum, m) => sum + estimateTokens(m.content), 0)
    outputTokens = status === 'aborted' ? Math.max(outputTokens ?? 0, estimateTokens(text)) : outputTokens ?? estimateTokens(text)
  }
  const costUsd = calculateCost(model, inputTokens ?? 0, outputTokens ?? 0)

  await logRequest({
    userId: request.userId,
    source: request.source,
    conversationId: request.conversationId ?? null,
    provider: model.provider,
    model: model.id,
    task: route.task,
    reason: route.reason,
    inputTokens: inputTokens ?? 0,
    outputTokens: outputTokens ?? 0,
    tokensEstimated,
    costUsd,
    latencyMs: Date.now() - startedAt,
    status,
    errorMessage: errorDetail ?? (status === 'success' ? null : notice),
  })

  yield {
    type: 'done',
    result: { text, model, status, inputTokens: inputTokens ?? 0, outputTokens: outputTokens ?? 0, costUsd, notice },
  }
}

/** Non-streaming use: the full answer, or a RouterError when there is none */
export async function askRouter(request: RouterRequest): Promise<RouterResult> {
  for await (const event of runRouter(request)) {
    if (event.type === 'done') {
      if (!event.result.text) throw new RouterError(event.result.notice ?? 'No answer was returned')
      return event.result
    }
  }
  throw new RouterError('No answer was returned')
}
