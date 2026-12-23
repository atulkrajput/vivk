import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { Owner } from '@/lib/admin-area/owner'
import { getChat, pageMessages, searchChats } from '@/lib/admin-area/chats'
import { listNotes, NOTE_BODY_MAX, NOTE_TITLE_MAX, saveNote } from '@/lib/admin-area/notes'
import { askRouter, getRouterModels, RouterError } from '@/lib/admin-router'

function json(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] }
}

function failure(message: string) {
  return { content: [{ type: 'text' as const, text: message }], isError: true }
}

/** Run a tool; unexpected errors are logged here and never sent to the client */
async function safely(name: string, run: () => Promise<ReturnType<typeof json> | ReturnType<typeof failure>>) {
  try {
    return await run()
  } catch (error) {
    if (error instanceof RouterError) return failure(error.message)
    console.error(`MCP tool ${name} failed:`, error)
    return failure('The tool failed. Check the VIVK server logs.')
  }
}

/** An MCP server bound to one owner: no tool takes a user id, so it can only reach their data */
export function createMcpServer(owner: Owner): McpServer {
  const server = new McpServer({ name: 'vivk', version: '1.0.0' })
  const readOnly = { readOnlyHint: true, openWorldHint: false }

  server.registerTool('search_my_chats', {
    title: 'Search my VIVK chats',
    description: 'Find VIVK conversations whose title or messages contain the text. Returns up to 20, newest first, with a snippet. Use get_chat to read one.',
    inputSchema: { query: z.string().trim().min(2).max(200).describe('Text to look for (not a regex)') },
    annotations: readOnly,
  }, ({ query }) => safely('search_my_chats', async () => json({ chats: await searchChats(owner.id, query) })))

  server.registerTool('get_chat', {
    title: 'Get a VIVK chat',
    description: 'Read one conversation. Long chats come in pages: pass next_offset from the previous result as offset.',
    inputSchema: {
      id: z.string().uuid().describe('Conversation id from search_my_chats'),
      offset: z.number().int().min(0).default(0).describe('Message to start from'),
    },
    annotations: readOnly,
  }, ({ id, offset }) => safely('get_chat', async () => {
    const found = await getChat(owner.id, id)
    if (!found) return failure('Chat not found')
    const { page, nextOffset } = pageMessages(found.messages, offset)
    return json({
      ...found.chat,
      total_messages: found.messages.length,
      messages: page.map(({ role, content, created_at }) => ({ role, content, created_at })),
      next_offset: nextOffset,
    })
  }))

  server.registerTool('list_notes', {
    title: 'List my VIVK notes',
    description: 'All saved notes, newest first (up to 100).',
    inputSchema: {},
    annotations: readOnly,
  }, () => safely('list_notes', async () => json({ notes: await listNotes(owner.id) })))

  server.registerTool('save_note', {
    title: 'Save a VIVK note',
    description: 'Save a new note. Existing notes are never changed.',
    inputSchema: {
      title: z.string().trim().min(1).max(NOTE_TITLE_MAX),
      body: z.string().trim().min(1).max(NOTE_BODY_MAX),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, ({ title, body }) => safely('save_note', async () => {
    const note = await saveNote(owner.id, title, body, 'mcp')
    return json({ saved: true, id: note.id, title: note.title, created_at: note.created_at })
  }))

  server.registerTool('ask_vivk', {
    title: 'Ask VIVK',
    description: 'Send one prompt through the VIVK model router and return the answer. Costs money on the owner\'s provider account. No chat is saved. Leave model out to let the router choose.',
    inputSchema: {
      prompt: z.string().trim().min(1).max(100_000),
      model: z.enum(getRouterModels().map(m => m.id) as [string, ...string[]]).optional(),
    },
    // Not marked read-only because each call spends money, so clients should ask first
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  }, ({ prompt, model }, { signal }) => safely('ask_vivk', async () => {
    const result = await askRouter({ userId: owner.id, source: 'mcp', messages: [{ role: 'user', content: prompt }], model, signal })
    const notes = [result.notice, `Model: ${result.model.id} · ${result.inputTokens} in / ${result.outputTokens} out · $${result.costUsd.toFixed(6)}`]
    return { content: [{ type: 'text' as const, text: result.text }, { type: 'text' as const, text: notes.filter(Boolean).join('\n') }] }
  }))

  return server
}
