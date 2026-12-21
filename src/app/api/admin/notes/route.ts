import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { withOwner } from '@/lib/admin-area/owner'
import { deleteNote, listNotes, NOTE_BODY_MAX, NOTE_TITLE_MAX, saveNote } from '@/lib/admin-area/notes'

const noteSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(NOTE_TITLE_MAX),
  body: z.string().trim().min(1, 'Note is required').max(NOTE_BODY_MAX),
})

export async function GET() {
  return withOwner(async owner => NextResponse.json({ notes: await listNotes(owner.id) }))
}

export async function POST(request: NextRequest) {
  return withOwner(async owner => {
    const parsed = noteSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: parsed.error.errors[0].message }, { status: 400 })
    return NextResponse.json({ note: await saveNote(owner.id, parsed.data.title, parsed.data.body, 'admin') })
  })
}

export async function DELETE(request: NextRequest) {
  return withOwner(async owner => {
    const id = z.string().uuid().safeParse(request.nextUrl.searchParams.get('id'))
    if (!id.success) return NextResponse.json({ error: 'Invalid note' }, { status: 400 })
    await deleteNote(owner.id, id.data)
    return NextResponse.json({ success: true })
  })
}
