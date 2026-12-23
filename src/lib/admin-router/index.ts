// Model router for the admin area: every admin chat message and MCP ask_vivk call goes through
// runRouter, which picks a model, streams the answer and logs model, tokens and cost.
// The public chat does not use it (see src/lib/ai.ts).
import { calculateCost, type RouterModel } from './models'
import { estimateTokens, pickRoute, RouterError, type Route, type RouterMessage } from './route'
import { configuredProviders, streamModel } from './providers'
import { logRequest, type RequestSource, type RequestStatus } from './log'

export { ROUTER_MODELS, getRouterModels } from './models'
export { RouterError, type RouterMessage } from './route'
export { configuredProviders } from './providers'

// Stay under the 60s function limit in vercel.json, leaving time to save and log
const TIME_LIMIT_MS = 50_000
const MAX_HISTORY_CHARS = 400_000
// The cheap tier gets less time, so a slow or stuck cheap model still leaves time for the retry
const CHEAP_TIME_LIMIT_MS = 20_000
const CUT_OFF_NOTICE = 'The answer reached the length limit and was cut off.'

// Phrases that mean the model gave up. Only the start of the answer is checked, so a long,
// useful answer that mentions "I'm not sure" in passing is kept.
const GAVE_UP = new RegExp([
  String.raw`\bi(?:['’]m| am) not (?:sure|certain|able to)\b`,
  String.raw`\bi (?:don['’]?t|do not) (?:know|have (?:access|enough information|real-time|the ability))\b`,
  String.raw`\bi(?: can['’]?t| cannot| am unable to|['’]m unable to) (?:help|answer|assist|provide|browse|access)\b`,
  String.raw`\bas an ai\b`,
  String.raw`\bbeyond my (?:knowledge|capabilities)\b`,
].join('|'), 'i')

/** Why a cheap answer should be retried on a bigger model, or null when it is fine */
export function weakAnswerReason(
  result: { text: string; status: RequestStatus; notice: string | null; timedOut: boolean },
  prompt: string,
): string | null {
  const text = result.text.trim()
  if (result.status === 'error') return 'error'
  if (result.status === 'refused') return 'refused'
  if (result.status === 'aborted') return result.timedOut ? 'too slow' : null
  if (!text) return 'empty'
  if (result.notice === CUT_OFF_NOTICE) return 'cut off'
  if (GAVE_UP.test(text.slice(0, 300))) return 'gave up'
  // Small models sometimes repeat one line over and over
  const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 10)
  if (lines.length >= 6 && new Set(lines).size <= lines.length / 3) return 'repetitive'
  // A one-word reply to a real question (a greeting may get a short reply)
  if (text.length < 15 && prompt.trim().length > 60) return 'too short'
  return null
}

async function drain<T>(generator: AsyncGenerator<unknown, T>): Promise<T> {
  for (;;) {
    const step = await generator.next()
    if (step.done) return step.value
  }
}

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

interface Attempt {
  text: string
  status: RequestStatus
  notice: string | null
  inputTokens: number
  outputTokens: number
  costUsd: number
  /** True when the cheap tier ran out of its own time, not the whole request */
  timedOut: boolean
}

// One call to one model, logged. Yields the text as it arrives and returns the outcome.
async function* attempt(
  request: RouterRequest,
  messages: RouterMessage[],
  route: Route,
  signals: { user?: AbortSignal; overall: AbortSignal; own?: AbortSignal },
  logNote?: (result: Omit<Attempt, 'costUsd'>) => string | null,
): AsyncGenerator<{ type: 'text'; text: string }, Attempt> {
  const { model } = route
  const startedAt = Date.now()
  const parts = [signals.user, signals.overall, signals.own].filter((s): s is AbortSignal => !!s)
  const signal = parts.length === 1 ? parts[0] : AbortSignal.any(parts)

  let text = ''
  let inputTokens: number | undefined
  let outputTokens: number | undefined
  let status: RequestStatus = 'success'
  let notice: string | null = null
  let errorDetail: string | null = null
  let timedOut = false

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
        notice = CUT_OFF_NOTICE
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
      timedOut = !!signals.own?.aborted && !signals.overall.aborted && !signals.user?.aborted
      notice = signals.user?.aborted ? 'Stopped.' : 'The answer took too long and was cut off.'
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
  const result = { text, status, notice, inputTokens: inputTokens ?? 0, outputTokens: outputTokens ?? 0, timedOut }
  const note = logNote?.(result) ?? null

  await logRequest({
    userId: request.userId,
    source: request.source,
    conversationId: request.conversationId ?? null,
    provider: model.provider,
    model: model.id,
    task: route.task,
    reason: route.reason,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    tokensEstimated,
    costUsd,
    latencyMs: Date.now() - startedAt,
    status,
    errorMessage: note ?? errorDetail ?? (status === 'success' ? null : notice),
  })

  return { ...result, costUsd }
}

export async function* runRouter(request: RouterRequest): AsyncGenerator<RouterEvent> {
  const messages = trimHistory(request.messages)
  const route = pickRoute(messages, configuredProviders(), request.model)
  yield { type: 'route', route }

  const overall = AbortSignal.timeout(TIME_LIMIT_MS)
  const signals = { user: request.signal, overall }

  let finalModel = route.model
  let final: Attempt

  if (route.fallback) {
    // The cheap answer is held back until it has been checked, so a weak one is never shown
    const prompt = [...messages].reverse().find(m => m.role === 'user')!.content
    let weak: string | null = null
    const cheap = await drain(attempt(request, messages, route, { ...signals, own: AbortSignal.timeout(CHEAP_TIME_LIMIT_MS) }, result => {
      weak = request.signal?.aborted || overall.aborted ? null : weakAnswerReason(result, prompt)
      return weak ? `Retried on ${route.fallback!.id}: ${weak}` : null
    }))

    if (!weak) {
      final = cheap
      if (cheap.text) yield { type: 'text', text: cheap.text }
    } else {
      const retry: Route = { model: route.fallback, task: route.task, reason: 'fallback', tier: 'balanced' }
      yield { type: 'route', route: retry }
      finalModel = retry.model
      const big = yield* attempt(request, messages, retry, signals)
      // Both calls are billed
      final = { ...big, costUsd: big.costUsd + cheap.costUsd }
    }
  } else {
    final = yield* attempt(request, messages, route, signals)
  }

  yield {
    type: 'done',
    result: {
      text: final.text,
      model: finalModel,
      status: final.status,
      inputTokens: final.inputTokens,
      outputTokens: final.outputTokens,
      costUsd: final.costUsd,
      notice: final.notice,
    },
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
