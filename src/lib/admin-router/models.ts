// Models the admin router can use. Prices are USD per 1M tokens (checked 2026-12-22 at
// platform.claude.com and console.groq.com/docs/models); update them here when they change.
// Logged costs are stored per request, so changing a price does not rewrite history.

// 'local' is any OpenAI-compatible server (Ollama, LM Studio, vLLM), set up through env
export type RouterProvider = 'anthropic' | 'groq' | 'local'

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

// Use "local" in ROUTER_*_MODEL to mean this model
export const LOCAL_ALIAS = 'local'

/** The local model from ROUTER_LOCAL_BASE_URL and ROUTER_LOCAL_MODEL, or undefined when not set up */
export function getLocalModel(): RouterModel | undefined {
  const id = process.env.ROUTER_LOCAL_MODEL?.trim()
  if (!id || !process.env.ROUTER_LOCAL_BASE_URL?.trim()) return undefined
  // Runs on your own machine, so it costs nothing per token
  return { id, name: `Local: ${id}`, provider: 'local', input: 0, output: 0 }
}

/** Cloud models plus the local one when it is set up */
export function getRouterModels(): RouterModel[] {
  const local = getLocalModel()
  return local ? [...ROUTER_MODELS, local] : ROUTER_MODELS
}

export function getRouterModel(id: string): RouterModel | undefined {
  if (id === LOCAL_ALIAS) return getLocalModel()
  return getRouterModels().find(m => m.id === id)
}

export function calculateCost(model: RouterModel, inputTokens: number, outputTokens: number): number {
  const price = model.longPrompt && inputTokens > model.longPrompt.over ? model.longPrompt : model
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000
}
