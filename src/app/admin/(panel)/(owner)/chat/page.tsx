'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, Plus, Send, Square } from 'lucide-react'
import { MarkdownContent } from '@/components/chat/MarkdownContent'

interface Chat { id: string; title: string }
interface Model { id: string; name: string; input: number; output: number; available: boolean }
interface Message { role: 'user' | 'assistant'; content: string; meta?: string; notice?: string }

export default function AdminChatPage() {
  const [chats, setChats] = useState<Chat[]>([])
  const [models, setModels] = useState<Model[]>([])
  const [model, setModel] = useState('')
  const [chatId, setChatId] = useState<string | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState('')
  const [isSending, setIsSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const endRef = useRef<HTMLDivElement>(null)

  const loadChats = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/chat')
      const data = await response.json()
      if (!response.ok) throw new Error(data.error)
      setChats(data.chats)
      setModels(data.models)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load chats')
    }
  }, [])

  useEffect(() => {
    loadChats()
    return () => abortRef.current?.abort()
  }, [loadChats])

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [messages])

  const openChat = async (id: string | null) => {
    setError(null)
    if (!id) {
      setChatId(null)
      setMessages([])
      return
    }
    try {
      const response = await fetch(`/api/admin/chat/${id}`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error)
      setChatId(id)
      setMessages(data.messages)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to open chat')
    }
  }

  const updateAnswer = (change: (answer: Message) => Message) =>
    setMessages(list => [...list.slice(0, -1), change(list[list.length - 1])])

  const send = async () => {
    const content = input.trim()
    if (!content || isSending) return
    setError(null)
    setInput('')
    setIsSending(true)
    setMessages(list => [...list, { role: 'user', content }, { role: 'assistant', content: '' }])

    const abort = new AbortController()
    abortRef.current = abort
    let route = ''
    let finished = false
    const handle = (event: any) => {
      if (event.type === 'chat') setChatId(event.id)
      else if (event.type === 'route') {
        route = `${event.model} · ${
          event.reason === 'manual' ? 'picked by you'
            : event.reason === 'fallback' ? 'retried after a weak quick answer'
            : `auto: ${event.task}, by ${event.reason}`}`
        updateAnswer(m => ({ ...m, meta: route }))
      } else if (event.type === 'text') updateAnswer(m => ({ ...m, content: m.content + event.text }))
      else if (event.type === 'done') {
        finished = true
        updateAnswer(m => ({
          ...m,
          notice: event.notice ?? undefined,
          meta: `${route} · ${event.inputTokens} in / ${event.outputTokens} out · $${event.costUsd.toFixed(6)}`,
        }))
      } else if (event.type === 'error') {
        finished = true
        updateAnswer(m => ({ ...m, notice: event.error }))
      }
    }

    try {
      const response = await fetch('/api/admin/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, conversationId: chatId ?? undefined, model: model || undefined }),
        signal: abort.signal,
      })
      if (!response.ok || !response.body) {
        const data = await response.json().catch(() => null)
        throw new Error(data?.error || 'The request failed')
      }
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += value
        const events = buffer.split('\n\n')
        buffer = events.pop()!
        for (const event of events) handle(JSON.parse(event.slice('data: '.length)))
      }
      if (!finished) updateAnswer(m => ({ ...m, notice: 'The connection closed before the answer finished.' }))
    } catch (e) {
      const notice = abort.signal.aborted ? 'Stopped.' : e instanceof Error ? e.message : 'The request failed'
      updateAnswer(m => ({ ...m, notice }))
    } finally {
      setIsSending(false)
      loadChats()
    }
  }

  return (
    <div className="h-full flex">
      <div className="hidden md:flex w-60 flex-shrink-0 border-r border-slate-200 bg-white flex-col">
        <div className="p-3">
          <button onClick={() => openChat(null)} disabled={isSending} className="vivk-btn-secondary w-full flex items-center justify-center gap-2 !py-2">
            <Plus className="w-4 h-4" /> New chat
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-2 pb-3 space-y-0.5">
          {chats.map(chat => (
            <button
              key={chat.id}
              onClick={() => openChat(chat.id)}
              disabled={isSending}
              title={chat.title}
              className={`w-full text-left truncate px-3 py-2 rounded-lg text-sm ${
                chat.id === chatId ? 'bg-vivk-blue/[0.08] text-vivk-blue' : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              {chat.title}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 min-w-0 flex flex-col">
        <div className="flex items-center justify-between gap-4 px-6 py-3 border-b border-slate-200 bg-white">
          <h1 className="text-base font-semibold text-vivk-navy">Admin Chat</h1>
          <select value={model} onChange={e => setModel(e.target.value)} aria-label="Model" className="vivk-input !py-2 max-w-full">
            <option value="">Auto (router picks)</option>
            {models.map(m => (
              <option key={m.id} value={m.id} disabled={!m.available}>
                {m.name} · {m.available ? `$${m.input} / $${m.output} per 1M` : 'no API key'}
              </option>
            ))}
          </select>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-6">
          <div className="max-w-3xl mx-auto space-y-4">
            {error && (
              <div role="alert" className="p-3.5 rounded-xl flex items-center gap-2 text-sm bg-red-50 text-red-700 border border-red-100">
                <AlertCircle className="w-4 h-4 flex-shrink-0" /> {error}
              </div>
            )}
            {messages.length === 0 && !error && (
              <p className="text-sm text-slate-500 text-center py-16">Messages here don&apos;t count towards your daily limit.</p>
            )}
            {messages.map((message, i) => message.role === 'user' ? (
              <div key={i} className="flex justify-end">
                <div className="max-w-[85%] rounded-2xl bg-vivk-blue text-white px-4 py-3 text-sm whitespace-pre-wrap break-words">{message.content}</div>
              </div>
            ) : (
              <div key={i}>
                {(message.content || !message.notice) && (
                  <div className="rounded-2xl bg-slate-900 text-slate-200 px-4 py-3 text-sm leading-relaxed">
                    {message.content ? <MarkdownContent content={message.content} /> : <span className="text-slate-400">Thinking…</span>}
                  </div>
                )}
                {message.notice && <p className="text-xs text-amber-700 mt-1.5 px-1">{message.notice}</p>}
                {message.meta && <p className="text-xs text-slate-500 mt-1.5 px-1">{message.meta}</p>}
              </div>
            ))}
            <div ref={endRef} />
          </div>
        </div>

        <div className="border-t border-slate-200 bg-white px-6 py-4">
          <div className="max-w-3xl mx-auto flex items-end gap-3">
            <textarea
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  send()
                }
              }}
              rows={3}
              aria-label="Message"
              placeholder="Ask anything. Shift+Enter for a new line."
              className="vivk-input flex-1 resize-none"
            />
            {isSending ? (
              <button onClick={() => abortRef.current?.abort()} className="vivk-btn-secondary flex items-center gap-2"><Square className="w-4 h-4" /> Stop</button>
            ) : (
              <button onClick={send} disabled={!input.trim()} className="vivk-btn-primary flex items-center gap-2"><Send className="w-4 h-4" /> Send</button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
