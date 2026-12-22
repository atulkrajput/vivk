/** @jest-environment node */
jest.mock('@/lib/db', () => ({ rawQuery: jest.fn(async () => []) }))
jest.mock('@/lib/admin-router/providers', () => ({ configuredProviders: jest.fn(() => ['anthropic', 'groq']), streamModel: jest.fn() }))

import { rawQuery } from '@/lib/db'
import { askRouter, runRouter, trimHistory, type RouterResult } from '@/lib/admin-router'
import { calculateCost, getRouterModel } from '@/lib/admin-router/models'
import { detectTask, pickRoute } from '@/lib/admin-router/route'
import { streamModel } from '@/lib/admin-router/providers'
import { likePattern, pageMessages, snippetAround } from '@/lib/admin-area/chats'

const user = (content: string) => [{ role: 'user' as const, content }]
const both = ['anthropic', 'groq'] as ('anthropic' | 'groq')[]
const CHAT = 'Tell me about the history of trade in the Indian Ocean and why the monsoon mattered. '.repeat(10)

describe('model choice', () => {
  it.each([
    ['Summarize this: ' + 'x '.repeat(5000), 'summary', 'claude-haiku-5-5', 'task'],
    ['Write a Python function that parses dates', 'code', 'claude-opus-5-6', 'task'],
    ['Good morning', 'chat', 'claude-haiku-5-5', 'length'],
    [CHAT, 'chat', 'claude-sonnet-5-6', 'default'],
    [CHAT.repeat(200), 'chat', 'claude-opus-5-6', 'length'],
  ])('routes by task, then length (%#)', (prompt, task, model, reason) => {
    const route = pickRoute(user(prompt), both)
    expect([route.task, route.model.id, route.reason]).toEqual([task, model, reason])
  })

  it('does not treat everyday words as code', () => {
    for (const text of ['What class of train should I book?', 'My main objection is the error in his argument', 'Which method of cooking rice is best?']) {
      expect(detectTask(text)).toBe('chat')
    }
  })

  it('lets a manual pick win', () => {
    const route = pickRoute(user('Write a Python function'), both, 'openai/gpt-oss-20b')
    expect([route.model.id, route.reason]).toEqual(['openai/gpt-oss-20b', 'manual'])
  })

  it('refuses unknown models and providers without a key', () => {
    expect(() => pickRoute(user('hi'), both, 'gpt-99')).toThrow('Unknown model')
    expect(() => pickRoute(user('hi'), ['groq'], 'claude-opus-5-6')).toThrow('ANTHROPIC_API_KEY is not set')
    expect(() => pickRoute(user('hi'), [])).toThrow('Set ANTHROPIC_API_KEY or GROQ_API_KEY')
  })

  it('uses Groq when only Groq has a key', () => {
    expect(pickRoute(user(CHAT), ['groq']).model.id).toBe('openai/gpt-oss-120b')
  })
})

describe('cost', () => {
  it('multiplies tokens by the per-million prices', () => {
    expect(calculateCost(getRouterModel('claude-opus-5-6')!, 1_000_000, 500_000)).toBeCloseTo(14)
  })
  it('uses the long-prompt price above the threshold', () => {
    const haiku = getRouterModel('claude-haiku-5-5')!
    expect(calculateCost(haiku, 100_000, 0)).toBeCloseTo(0.01)
    expect(calculateCost(haiku, 200_000, 0)).toBeCloseTo(0.1)
  })
})

describe('runRouter', () => {
  const stream = streamModel as jest.Mock
  const request = { userId: 'u1', source: 'mcp' as const, messages: user('Good morning') }
  const run = async (): Promise<RouterResult> => {
    for await (const event of runRouter(request)) if (event.type === 'done') return event.result
    throw new Error('no result')
  }
  // Column order of the INSERT in log.ts
  const logged = () => {
    const [, p] = (rawQuery as jest.Mock).mock.calls.at(-1)
    return { userId: p[1], source: p[2], model: p[5], input: p[8], output: p[9], estimated: p[10], cost: Number(p[11]), status: p[13], error: p[14] }
  }
  beforeEach(() => (rawQuery as jest.Mock).mockClear())

  it('logs model, tokens and cost from the provider counts', async () => {
    stream.mockImplementation(async function* () {
      yield { type: 'usage', inputTokens: 1000 }
      yield { type: 'text', text: 'Hello' }
      yield { type: 'usage', outputTokens: 200 }
      yield { type: 'stop', reason: 'end_turn' }
    })
    expect(await run()).toMatchObject({ text: 'Hello', status: 'success', notice: null })
    expect(logged()).toMatchObject({ userId: 'u1', source: 'mcp', model: 'claude-haiku-5-5', input: 1000, output: 200, estimated: 0, status: 'success' })
    expect(logged().cost).toBeCloseTo(0.0002)
  })

  it('logs a failed request at no cost and hides the provider message', async () => {
    stream.mockImplementation(async function* () { throw Object.assign(new Error('invalid key sk-ant-123'), { status: 401 }) })
    const result = await run()
    expect(result).toMatchObject({ status: 'error', notice: 'The provider rejected the API key.' })
    expect(logged()).toMatchObject({ status: 'error', cost: 0, input: 0 })
    await expect(askRouter(request)).rejects.toThrow('The provider rejected the API key.')
  })

  it('reports refusals', async () => {
    stream.mockImplementation(async function* () { yield { type: 'usage', inputTokens: 5, outputTokens: 0 }; yield { type: 'stop', reason: 'refusal' } })
    expect((await run()).status).toBe('refused')
    expect(logged().status).toBe('refused')
  })

  it('keeps the partial answer and estimates tokens when stopped', async () => {
    const abort = new AbortController()
    stream.mockImplementation(async function* () { yield { type: 'text', text: 'partial answer' }; abort.abort(); throw new Error('aborted') })
    let result: RouterResult | undefined
    for await (const event of runRouter({ ...request, signal: abort.signal })) if (event.type === 'done') result = event.result
    expect(result).toMatchObject({ text: 'partial answer', status: 'aborted', notice: 'Stopped.' })
    expect(logged()).toMatchObject({ status: 'aborted', estimated: 1 })
    expect(logged().output).toBeGreaterThan(0)
  })

  it('still answers when logging fails', async () => {
    stream.mockImplementation(async function* () { yield { type: 'text', text: 'ok' } })
    ;(rawQuery as jest.Mock).mockRejectedValueOnce(new Error('db down'))
    expect((await run()).text).toBe('ok')
  })
})

describe('chat helpers', () => {
  it('trims old history and starts with a user message', () => {
    const history = [
      { role: 'user' as const, content: 'a'.repeat(50) },
      { role: 'assistant' as const, content: 'b'.repeat(50) },
      { role: 'user' as const, content: 'c'.repeat(50) },
    ]
    expect(trimHistory(history, 100)).toEqual([history[2]])
    expect(trimHistory(history, 1000)).toEqual(history)
    expect(trimHistory(history, 10)).toEqual([history[2]])
  })
  it('matches wildcards as plain text', () => {
    expect(likePattern('50%_\\')).toBe('%50\\%\\_\\\\%')
  })
  it('cuts a snippet around the match', () => {
    const snippet = snippetAround('x'.repeat(1000) + 'NEEDLE' + 'y'.repeat(1000), 'needle')
    expect(snippet).toContain('NEEDLE')
    expect(snippet.length).toBeLessThan(310)
  })
  it('pages long chats without losing messages', () => {
    const messages = ['aaaa', 'bbbb', 'c'.repeat(50), 'd'].map(content => ({ content }))
    const seen: string[] = []
    for (let offset: number | null = 0; offset !== null;) {
      const { page, nextOffset }: { page: { content: string }[]; nextOffset: number | null } = pageMessages(messages, offset, 10)
      seen.push(...page.map(m => m.content))
      offset = nextOffset
    }
    expect(seen).toEqual(messages.map(m => m.content))
  })
})
