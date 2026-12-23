import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { withOwner } from '@/lib/admin-area/owner'
import { getChat, listChats } from '@/lib/admin-area/chats'
import { configuredProviders, getRouterModels, runRouter } from '@/lib/admin-router'
import { conversationDb, messageDb } from '@/lib/db'
import { ConversationCacheService } from '@/lib/redis'

// messages.content is TEXT: 65,535 bytes
const MAX_CONTENT_BYTES = 65_000

const chatSchema = z.object({
  conversationId: z.string().uuid().optional(),
  content: z.string().trim().min(1, 'Message is required')
    .refine(s => Buffer.byteLength(s) <= MAX_CONTENT_BYTES, 'Message is too long (65 KB at most)'),
  model: z.string().max(100).optional(),
})

function fitColumn(text: string): string {
  const bytes = Buffer.from(text)
  if (bytes.length <= MAX_CONTENT_BYTES) return text
  // A character split at the cut decodes to U+FFFD
  return bytes.subarray(0, MAX_CONTENT_BYTES).toString('utf8').replace(/\uFFFD+$/, '')
}

// GET /api/admin/chat - Recent conversations and the models that can be picked
export async function GET() {
  return withOwner(async owner => {
    const configured = configuredProviders()
    return NextResponse.json({
      chats: await listChats(owner.id),
      models: getRouterModels().map(({ id, name, provider, input, output }) => ({ id, name, input, output, available: configured.includes(provider) })),
    })
  })
}

// POST /api/admin/chat - Send a message through the model router; the answer streams as SSE.
// Uses the normal conversations tables but does not count towards the public daily limit.
export async function POST(request: NextRequest) {
  return withOwner(async owner => {
    const parsed = chatSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: parsed.error.errors[0].message }, { status: 400 })
    const { content, model } = parsed.data
    let { conversationId } = parsed.data

    if (conversationId) {
      if (!(await getChat(owner.id, conversationId))) return NextResponse.json({ error: 'Chat not found' }, { status: 404 })
    } else {
      const title = content.replace(/\s+/g, ' ')
      const chat = await conversationDb.create({ user_id: owner.id, title: title.length > 60 ? `${title.slice(0, 57)}...` : title })
      if (!chat) throw new Error('Could not create conversation')
      conversationId = chat.id
    }
    if (!(await messageDb.create({ conversation_id: conversationId, role: 'user', content }))) throw new Error('Could not save message')

    const chatId = conversationId
    const history = (await getChat(owner.id, chatId))!.messages
    const abort = new AbortController()
    const encoder = new TextEncoder()

    const stream = new ReadableStream({
      async start(controller) {
        const send = (event: object) => {
          // After a disconnect the answer so far still has to be saved and logged
          if (!abort.signal.aborted) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
        }
        try {
          send({ type: 'chat', id: chatId })
          for await (const event of runRouter({ userId: owner.id, source: 'admin_chat', messages: history, model, conversationId: chatId, signal: abort.signal })) {
            if (event.type === 'route') {
              send({ type: 'route', model: event.route.model.name, task: event.route.task, reason: event.route.reason })
            } else if (event.type === 'text') {
              send(event)
            } else {
              const { text, status, inputTokens, outputTokens, costUsd, notice } = event.result
              if (text) {
                const saved = await messageDb.create({ conversation_id: chatId, role: 'assistant', content: fitColumn(text), tokens: outputTokens })
                if (!saved) throw new Error('Could not save the answer')
              }
              await ConversationCacheService.invalidateUserConversations(owner.id)
              send({ type: 'done', status, inputTokens, outputTokens, costUsd, notice })
            }
          }
        } catch (error) {
          console.error('Admin chat error:', error)
          send({ type: 'error', error: error instanceof Error && error.name === 'RouterError' ? error.message : 'The request failed. Check the server logs.' })
        }
        if (!abort.signal.aborted) controller.close()
      },
      cancel() {
        abort.abort()
      },
    })

    return new Response(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform' } })
  })
}
