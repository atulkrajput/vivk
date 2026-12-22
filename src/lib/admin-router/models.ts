// Models the admin router can use. Prices are USD per 1M tokens (checked 2026-12-22 at
// platform.claude.com and console.groq.com/docs/models); update them here when they change.
// Logged costs are stored per request, so changing a price does not rewrite history.

export type RouterProvider = 'anthropic' | 'groq'

interface Price {
  input: number
  output: number
}

export interface RouterModel extends Price {
  id: string
  name: string
  provider: RouterProvider
  /** Higher rate for the whole request when the prompt is larger than `over` tokens */
  longPrompt?: Price & { over: number }
}

export const ROUTER_MODELS: RouterModel[] = [
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', provider: 'anthropic', input: 0.1, output: 0.5, longPrompt: { over: 100_000, input: 0.5, output: 2.5 } },
  { id: 'claude-sonnet-5-6', name: 'Claude Sonnet 5.6', provider: 'anthropic', input: 2, output: 10 },
  { id: 'claude-opus-5-6', name: 'Claude Opus 5.6', provider: 'anthropic', input: 4, output: 20 },
  { id: 'openai/gpt-oss-120b', name: 'GPT-OSS 120B (Groq)', provider: 'groq', input: 0.33, output: 0.71 },
  { id: 'openai/gpt-oss-20b', name: 'GPT-OSS 20B (Groq)', provider: 'groq', input: 0.17, output: 0.36 },
]

export function getRouterModel(id: string): RouterModel | undefined {
  return ROUTER_MODELS.find(m => m.id === id)
}

export function calculateCost(model: RouterModel, inputTokens: number, outputTokens: number): number {
  const price = model.longPrompt && inputTokens > model.longPrompt.over ? model.longPrompt : model
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000
}
