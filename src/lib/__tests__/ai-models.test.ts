/**
 * @jest-environment node
 *
 * Runs the real Anthropic SDK against a local HTTP server, to check that the pinned SDK sends
 * the fields current Claude models need and copes with their responses.
 */
import http from 'http'
import fs from 'fs'
import path from 'path'
import type { AddressInfo } from 'net'
import type { Message } from '@/types/database.types'

jest.mock('@/lib/db', () => ({ rawQuery: jest.fn().mockResolvedValue([]) }))
jest.mock('mysql2/promise', () => ({
  __esModule: true,
  default: { createPool: () => { throw new Error('no database in tests') } },
}))

const RETIRED_CLAUDE = /claude-(3|sonnet-4-5|sonnet-4-2|opus-4-(1|2))/
const RETIRED_GROQ = [
  'llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'meta-llama/llama-4-maverick-17b-128e-instruct',
  'meta-llama/llama-4-scout-17b-16e-instruct', 'qwen-qwq-32b', 'deepseek-r1-distill-llama-70b',
  'gemma2-9b-it', 'mistral-saba-24b',
]
const messages = [{ role: 'user', content: 'Hello' }] as Message[]
const thinking = { type: 'thinking', thinking: '', signature: 'sig' }

let server: http.Server
let requests: any[] = []
let reply: { content: any[]; stop_reason: string }
const savedEnv = { ...process.env }

function sse(body: typeof reply): string {
  const usage = { input_tokens: 1, output_tokens: 1 }
  const events: any[] = [{ type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, stop_sequence: null, usage } }]
  body.content.forEach((block, index) => {
    const isText = block.type === 'text'
    events.push({ type: 'content_block_start', index, content_block: isText ? { type: 'text', text: '' } : block })
    events.push({ type: 'content_block_delta', index, delta: isText ? { type: 'text_delta', text: block.text } : { type: 'signature_delta', signature: 'sig' } })
    events.push({ type: 'content_block_stop', index })
  })
  events.push({ type: 'message_delta', delta: { stop_reason: body.stop_reason, stop_sequence: null }, usage })
  events.push({ type: 'message_stop' })
  return events.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('')
}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', d => { raw += d })
    req.on('end', () => {
      const body = JSON.parse(raw)
      requests.push(body)
      res.setHeader('Connection', 'close')
      res.setHeader('Content-Type', body.stream ? 'text/event-stream' : 'application/json')
      res.end(body.stream ? sse(reply) : JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: body.model, ...reply, usage: { input_tokens: 1, output_tokens: 1 } }))
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
})

afterAll(async () => {
  process.env = savedEnv
  await new Promise(resolve => server.close(resolve))
})

beforeEach(() => {
  jest.resetModules()
  requests = []
  reply = { content: [thinking, { type: 'text', text: 'Namaste' }], stop_reason: 'end_turn' }
  process.env = {
    ...savedEnv,
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    ANTHROPIC_API_KEY: 'sk-ant-test-0123456789abcdef',
  }
  for (const name of ['GROQ_API_KEY', 'GROQ_MODEL_NAME', 'ANTHROPIC_MODEL_FREE', 'ANTHROPIC_MODEL_PRO', 'ANTHROPIC_MODEL_BUSINESS']) {
    delete process.env[name]
  }
  jest.spyOn(console, 'warn').mockImplementation(() => {})
  jest.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => jest.restoreAllMocks())

async function streamAll(tier: 'free' | 'pro' | 'business'): Promise<string> {
  const { aiService } = await import('../ai-providers')
  let text = ''
  for await (const chunk of aiService.generateStreamingResponse(messages, tier)) text += chunk
  return text
}

describe('Claude defaults', () => {
  const expected = [
    ['free', 'claude-haiku-5-5', 1024, { thinking: { type: 'disabled' } }],
    ['pro', 'claude-sonnet-5-6', 4096, { output_config: { effort: 'low' } }],
    ['business', 'claude-sonnet-5-6', 8192, { output_config: { effort: 'low' } }],
  ] as const

  test.each(expected)('%s tier sends %s and reads only the text', async (tier, model, max_tokens, options) => {
    const { aiService } = await import('../ai-providers')
    expect(await aiService.generateResponse(messages, tier)).toBe('Namaste')
    expect(await streamAll(tier)).toBe('Namaste')
    expect(requests).toHaveLength(2)
    for (const request of requests) expect(request).toMatchObject({ model, max_tokens, ...options })
  })

  test('an overridden model gets no extra options', async () => {
    process.env.ANTHROPIC_MODEL_PRO = 'claude-haiku-4-5'
    await streamAll('pro')
    expect(requests[0].model).toBe('claude-haiku-4-5')
    expect(requests[0]).not.toHaveProperty('output_config')
    expect(requests[0]).not.toHaveProperty('thinking')
  })

  test.each([
    ['a refusal', { content: [], stop_reason: 'refusal' }, 'refusal'],
    ['a refusal part-way', { content: [{ type: 'text', text: 'Par' }], stop_reason: 'refusal' }, 'refusal'],
    ['a reply that is all thinking', { content: [thinking], stop_reason: 'max_tokens' }, 'max_tokens'],
  ])('%s is an error, not a saved reply', async (_name, response, reason) => {
    reply = response
    const { aiService } = await import('../ai-providers')
    await expect(aiService.generateResponse(messages, 'pro')).rejects.toThrow(reason)
    await expect(streamAll('pro')).rejects.toThrow(reason)
  })

  test('the health check uses the free tier model', async () => {
    delete process.env.OPENAI_API_KEY
    delete process.env.GOOGLE_AI_API_KEY
    const { GET } = await import('../../app/api/health/ai/route')
    const res = await GET({ headers: new Headers({ 'x-health-check': 'true' }) } as any)
    expect((await res.json()).checks.anthropic).toBe(true)
    expect(requests[0]).toMatchObject({ model: 'claude-haiku-5-5', max_tokens: 10, thinking: { type: 'disabled' } })
  })
})

describe('retired models', () => {
  test('no provider default is retired', async () => {
    const { AI_PROVIDERS } = await import('../ai-providers')
    for (const model of Object.values(AI_PROVIDERS.anthropic.models)) expect(model).not.toMatch(RETIRED_CLAUDE)
    for (const model of Object.values(AI_PROVIDERS.groq.models)) expect(RETIRED_GROQ).not.toContain(model)
  })

  test('the built-in Groq list picks a live model for every tier', async () => {
    const { selectModel } = await import('../model-router')
    expect((await selectModel(messages, 'free')).modelId).toBe('openai/gpt-oss-20b')
    expect((await selectModel(messages, 'pro')).modelId).toBe('openai/gpt-oss-120b')
    expect((await selectModel(messages, 'business')).modelId).toBe('openai/gpt-oss-120b')
  })

  test('005 turns off every retired model seeded by 003', () => {
    const sql = fs.readFileSync(path.join(process.cwd(), 'sql', '005_groq_model_refresh.sql'), 'utf8')
    const update = sql.slice(sql.indexOf('UPDATE'), sql.indexOf('INSERT'))
    for (const model of RETIRED_GROQ) expect(update).toContain(`'${model}'`)
  })
})
