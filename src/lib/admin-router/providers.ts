import Anthropic from '@anthropic-ai/sdk'
import Groq from 'groq-sdk'
import OpenAI from 'openai'
import { getEnvKey } from '@/lib/ai-keys'
import { getLocalModel, type RouterModel, type RouterProvider } from './models'
import type { RouterMessage } from './route'

export const MAX_OUTPUT_TOKENS = 16_000

const SYSTEM_PROMPT = 'You are VIVK, a personal assistant for the owner of vivk.in. Be accurate, direct and concise.'

export type ProviderEvent =
  | { type: 'text'; text: string }
  | { type: 'usage'; inputTokens?: number; outputTokens?: number }
  | { type: 'stop'; reason: string }

// Env keys only: the keys saved in Admin > AI Keys belong to the public chat
export function configuredProviders(): RouterProvider[] {
  const providers: RouterProvider[] = (['anthropic', 'groq'] as const).filter(p => getEnvKey(p) !== null)
  if (getLocalModel()) providers.push('local')
  return providers
}

// Small local models have small context windows, so their output limit is set separately
function localMaxTokens(): number {
  const value = parseInt(process.env.ROUTER_LOCAL_MAX_TOKENS ?? '', 10)
  return Number.isFinite(value) && value > 0 ? value : 4096
}

async function* streamAnthropic(model: string, messages: RouterMessage[], signal: AbortSignal): AsyncIterable<ProviderEvent> {
  const client = new Anthropic({ apiKey: getEnvKey('anthropic')!, maxRetries: 1 })
  const stream = await client.messages.create(
    { model, max_tokens: MAX_OUTPUT_TOKENS, system: SYSTEM_PROMPT, messages, stream: true },
    { signal }
  )
  for await (const event of stream) {
    if (event.type === 'message_start') {
      yield { type: 'usage', inputTokens: event.message.usage.input_tokens }
    } else if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
      yield { type: 'text', text: event.delta.text }
    } else if (event.type === 'message_delta') {
      // Cumulative, and includes thinking tokens
      yield { type: 'usage', outputTokens: event.usage.output_tokens }
      if (event.delta.stop_reason) yield { type: 'stop', reason: event.delta.stop_reason }
    }
  }
}

async function* streamGroq(model: string, messages: RouterMessage[], signal: AbortSignal): AsyncIterable<ProviderEvent> {
  const client = new Groq({ apiKey: getEnvKey('groq')!, maxRetries: 1 })
  const stream = await client.chat.completions.create(
    { model, max_completion_tokens: MAX_OUTPUT_TOKENS, messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...messages], stream: true },
    { signal }
  )
  for await (const chunk of stream) {
    const choice = chunk.choices[0]
    if (choice?.delta?.content) yield { type: 'text', text: choice.delta.content }
    const usage = chunk.x_groq?.usage
    if (usage) yield { type: 'usage', inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens }
    if (choice?.finish_reason) yield { type: 'stop', reason: choice.finish_reason === 'length' ? 'max_tokens' : choice.finish_reason }
  }
}

// Any OpenAI-compatible server: Ollama (http://localhost:11434/v1), LM Studio, vLLM and the like
async function* streamLocal(model: string, messages: RouterMessage[], signal: AbortSignal): AsyncIterable<ProviderEvent> {
  const client = new OpenAI({
    baseURL: process.env.ROUTER_LOCAL_BASE_URL!.trim(),
    // Most local servers ignore the key, but the SDK needs one
    apiKey: process.env.ROUTER_LOCAL_API_KEY?.trim() || 'local',
    maxRetries: 0,
  })
  const stream = await client.chat.completions.create(
    {
      model,
      max_tokens: localMaxTokens(),
      messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...messages],
      stream: true,
      stream_options: { include_usage: true },
    },
    { signal }
  )
  for await (const chunk of stream) {
    const choice = chunk.choices[0]
    if (choice?.delta?.content) yield { type: 'text', text: choice.delta.content }
    if (chunk.usage) yield { type: 'usage', inputTokens: chunk.usage.prompt_tokens, outputTokens: chunk.usage.completion_tokens }
    if (choice?.finish_reason) yield { type: 'stop', reason: choice.finish_reason === 'length' ? 'max_tokens' : choice.finish_reason }
  }
}

export function streamModel(model: RouterModel, messages: RouterMessage[], signal: AbortSignal): AsyncIterable<ProviderEvent> {
  if (model.provider === 'anthropic') return streamAnthropic(model.id, messages, signal)
  if (model.provider === 'local') return streamLocal(model.id, messages, signal)
  return streamGroq(model.id, messages, signal)
}
