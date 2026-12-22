import { redirect } from 'next/navigation'
import { getAdminSession } from '@/lib/admin'
import { getOwner } from '@/lib/admin-area/owner'

export const dynamic = 'force-dynamic'

// Personal pages (chat, usage, notes, MCP): need the admin session and a linked is_admin account.
// Their APIs check the same thing again in withOwner.
export default async function OwnerLayout({ children }: { children: React.ReactNode }) {
  if (!(await getAdminSession())) redirect('/admin/login')

  const owner = await getOwner().catch(error => {
    console.error('Admin area is not available:', error)
    return null
  })
  if (owner) return <>{children}</>

  return (
    <div className="p-6 lg:p-8">
      <div className="vivk-card p-6 max-w-2xl">
        <h1 className="text-lg font-semibold text-vivk-navy">Link your account first</h1>
        <p className="text-sm text-slate-500 mt-2">
          These pages work on one VIVK user account. Run the migration, then link your account:
        </p>
        <pre className="mt-4 rounded-lg bg-slate-900 text-slate-100 text-xs p-4 overflow-x-auto">
          {'sql/005_admin_area.sql\nnode scripts/set-admin-user.js <your account email>'}
        </pre>
      </div>
    </div>
  )
}
