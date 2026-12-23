import { getRouterModel, getRouterModels, type RouterModel, type RouterProvider } from './models'

export type RouterTask = 'chat' | 'code' | 'summary'
export type RouteReason = 'manual' | 'task' | 'length' | 'default' | 'fallback'
export type RouterTier = 'cheap' | 'balanced' | 'strong'

export interface RouterMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface Route {
  model: RouterModel
  task: RouterTask
  reason: RouteReason
  tier?: RouterTier
  /** Bigger model to retry on when the cheap answer looks weak */
  fallback?: RouterModel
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

// Defaults for each tier. Override with ROUTER_CHEAP_MODEL, ROUTER_BALANCED_MODEL and
// ROUTER_STRONG_MODEL (a model id from models.ts, or "local" for the local model).
const TIER_DEFAULTS: Record<RouterTier, string> = {
  cheap: 'claude-haiku-5-5',
  balanced: 'claude-sonnet-5-6',
  strong: 'claude-opus-5-6',
}
const TIER_ENV: Record<RouterTier, string> = {
  cheap: 'ROUTER_CHEAP_MODEL',
  balanced: 'ROUTER_BALANCED_MODEL',
  strong: 'ROUTER_STRONG_MODEL',
}
// Used when the tier's model has no key (for example ANTHROPIC_API_KEY is not set)
const GROQ_FALLBACK: Record<RouterTier, string> = {
  cheap: 'openai/gpt-oss-20b',
  balanced: 'openai/gpt-oss-120b',
  strong: 'openai/gpt-oss-120b',
}

function envModel(name: string): RouterModel | undefined {
  const id = process.env[name]?.trim()
  if (!id) return undefined
  const model = getRouterModel(id)
  if (!model) console.warn(`${name}=${id} is not a known router model (or the local model is not set up); using the default`)
  return model
}

/** The model for a tier: the env choice, then the default, then Groq, then the local model */
export function tierModel(tier: RouterTier, configured: RouterProvider[]): RouterModel {
  const candidates = [envModel(TIER_ENV[tier]), getRouterModel(TIER_DEFAULTS[tier]), getRouterModel(GROQ_FALLBACK[tier]), getRouterModel('local')]
  const model = candidates.find(m => m && configured.includes(m.provider))
  if (!model) throw new RouterError('Set ANTHROPIC_API_KEY or GROQ_API_KEY, or a local model, to use the model router')
  return model
}

/** The model a weak cheap answer is retried on, or undefined when retrying is off */
export function fallbackModel(cheap: RouterModel, configured: RouterProvider[]): RouterModel | undefined {
  if (process.env.ROUTER_FALLBACK?.trim().toLowerCase() === 'off') return undefined
  const model = envModel('ROUTER_FALLBACK_MODEL') ?? tierModel('balanced', configured)
  return configured.includes(model.provider) && model.id !== cheap.id ? model : undefined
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
    if (!model) throw new RouterError(`Unknown model. Use one of: ${getRouterModels().map(m => m.id).join(', ')}`)
    if (!configured.includes(model.provider)) {
      throw new RouterError(model.provider === 'local' ? 'The local model is not set up' : `${model.provider.toUpperCase()}_API_KEY is not set`)
    }
    return { model, task, reason: 'manual' }
  }

  if (configured.length === 0) throw new RouterError('Set ANTHROPIC_API_KEY or GROQ_API_KEY, or a local model, to use the model router')

  const tokens = messages.reduce((sum, m) => sum + estimateTokens(m.content), 0)
  let tier: RouterTier = 'balanced'
  let reason: RouteReason = 'default'
  if (task === 'summary') [tier, reason] = ['cheap', 'task']
  else if (task === 'code') [tier, reason] = ['strong', 'task']
  else if (tokens > LONG_PROMPT_TOKENS) [tier, reason] = ['strong', 'length']
  else if (tokens <= SHORT_PROMPT_TOKENS) [tier, reason] = ['cheap', 'length']

  const model = tierModel(tier, configured)
  const route: Route = { model, task, reason, tier }
  if (tier === 'cheap') {
    const fallback = fallbackModel(model, configured)
    if (fallback) route.fallback = fallback
  }
  return route
}
