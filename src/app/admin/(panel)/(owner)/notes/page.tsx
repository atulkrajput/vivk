'use client'

import { useCallback, useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'

interface Note { id: string; title: string; body: string; source: 'admin' | 'mcp'; created_at: string }

export default function AdminNotesPage() {
  const [notes, setNotes] = useState<Note[] | null>(null)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const call = useCallback(async (url: string, init?: RequestInit) => {
    const response = await fetch(url, init)
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'The request failed')
    return data
  }, [])

  const run = useCallback(async (action: () => Promise<void>) => {
    try {
      setError(null)
      await action()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The request failed')
    }
  }, [])

  const load = useCallback(async () => setNotes((await call('/api/admin/notes')).notes), [call])
  useEffect(() => { run(load) }, [run, load])

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsSaving(true)
    await run(async () => {
      await call('/api/admin/notes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, body }) })
      setTitle('')
      setBody('')
      await load()
    })
    setIsSaving(false)
  }

  const remove = (note: Note) => {
    if (!window.confirm(`Delete "${note.title}"? This can't be undone.`)) return
    run(async () => {
      await call(`/api/admin/notes?id=${note.id}`, { method: 'DELETE' })
      await load()
    })
  }

  return (
    <div className="p-6 lg:p-8 max-w-4xl">
      <h1 className="text-2xl font-bold text-vivk-navy">Notes</h1>
      <p className="text-sm text-slate-500 mt-1 mb-6">Notes you write here and notes Claude saves through MCP.</p>

      {error && <div role="alert" className="mb-6 p-3.5 rounded-xl text-sm bg-red-50 text-red-700 border border-red-100">{error}</div>}

      <form onSubmit={save} className="vivk-card p-5 mb-6 space-y-3">
        <input value={title} onChange={e => setTitle(e.target.value)} maxLength={200} required placeholder="Title" aria-label="Title" className="vivk-input w-full" />
        <textarea value={body} onChange={e => setBody(e.target.value)} maxLength={15000} required rows={4} placeholder="Note" aria-label="Note" className="vivk-input w-full" />
        <div className="flex justify-end">
          <button type="submit" disabled={isSaving} className="vivk-btn-primary">{isSaving ? 'Saving…' : 'Save note'}</button>
        </div>
      </form>

      {notes?.length === 0 && <p className="text-sm text-slate-500">No notes yet.</p>}
      <div className="space-y-4">
        {notes?.map(note => (
          <article key={note.id} className="vivk-card p-5">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-vivk-navy break-words">{note.title}</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {new Date(note.created_at).toLocaleString('en-IN')}{note.source === 'mcp' && ' · saved through MCP'}
                </p>
              </div>
              <button onClick={() => remove(note)} aria-label={`Delete ${note.title}`} className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg">
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
            <p className="text-sm text-slate-600 mt-3 whitespace-pre-wrap break-words">{note.body}</p>
          </article>
        ))}
      </div>
    </div>
  )
}
