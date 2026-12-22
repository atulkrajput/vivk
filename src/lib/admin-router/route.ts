import { getRouterModel, ROUTER_MODELS, type RouterModel, type RouterProvider } from './models'

export type RouterTask = 'chat' | 'code' | 'summary'
export type RouteReason = 'manual' | 'task' | 'length' | 'default'

export interface RouterMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface Route {
  model: RouterModel
  task: RouterTask
  reason: RouteReason
}

/** An error whose message is safe to show to the admin */
export class RouterError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RouterError'
  }
}

const LONG_PROMPT_TOKENS = 30_000
const SHORT_PROMPT_TOKENS = 150

const CHEAP = 'claude-haiku-5-5'
const BALANCED = 'claude-sonnet-5-6'
const STRONG = 'claude-opus-5-6'
// Used only when ANTHROPIC_API_KEY is not set
const GROQ_FALLBACK: Record<string, string> = {
  [CHEAP]: 'openai/gpt-oss-20b',
  [BALANCED]: 'openai/gpt-oss-120b',
  [STRONG]: 'openai/gpt-oss-120b',
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

const SUMMARY = /\b(summari[sz]e|summary|tl;?dr|key points|recap|condense)\b/i
const CODE = new RegExp([
  '```',
  String.raw`\b(typescript|javascript|python|java|php|sql|html|css|react|next\.?js|node\.?js|bash|powershell|regex|dockerfile)\b`,
  String.raw`\b(debug|refactor|stack ?trace|unit tests?|compile|source code|codebase|syntax error)\b`,
  String.raw`\b(write|fix|review|explain|implement)\b.{0,40}\b(code|function|script|query|component|endpoint|bug)\b`,
].join('|'), 'i')

export function detectTask(prompt: string): RouterTask {
  // An explicit "summarise" wins even when the text being summarised contains code
  if (SUMMARY.test(prompt.slice(0, 300)) || SUMMARY.test(prompt.slice(-300))) return 'summary'
  return CODE.test(prompt) ? 'code' : 'chat'
}

/** Pick the model: a manual choice first, then task type, then prompt length */
export function pickRoute(messages: RouterMessage[], configured: RouterProvider[], manualModel?: string): Route {
  const last = [...messages].reverse().find(m => m.role === 'user')
  if (!last) throw new RouterError('No prompt was given')
  const task = detectTask(last.content)

  if (manualModel) {
    const model = getRouterModel(manualModel)
    if (!model) throw new RouterError(`Unknown model. Use one of: ${ROUTER_MODELS.map(m => m.id).join(', ')}`)
    if (!configured.includes(model.provider)) throw new RouterError(`${model.provider.toUpperCase()}_API_KEY is not set`)
    return { model, task, reason: 'manual' }
  }

  if (configured.length === 0) throw new RouterError('Set ANTHROPIC_API_KEY or GROQ_API_KEY to use the model router')

  const tokens = messages.reduce((sum, m) => sum + estimateTokens(m.content), 0)
  let id = BALANCED
  let reason: RouteReason = 'default'
  if (task === 'summary') [id, reason] = [CHEAP, 'task']
  else if (task === 'code') [id, reason] = [STRONG, 'task']
  else if (tokens > LONG_PROMPT_TOKENS) [id, reason] = [STRONG, 'length']
  else if (tokens <= SHORT_PROMPT_TOKENS) [id, reason] = [CHEAP, 'length']

  if (!configured.includes('anthropic')) id = GROQ_FALLBACK[id]
  return { model: getRouterModel(id)!, task, reason }
}
