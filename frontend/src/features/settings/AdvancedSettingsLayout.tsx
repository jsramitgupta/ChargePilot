import { NavLink, Outlet } from 'react-router-dom'

import { useSession } from '../../shared/hooks'

export function AdvancedSettingsLayout() {
  const { data: user } = useSession()
  const isWorkspaceAdmin = user?.role === 'tenant_admin' || user?.role === 'super_admin'

  const linkClass = ({ isActive }: { isActive: boolean }) => [
    'inline-flex min-h-10 items-center rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--leaf)]',
    isActive
      ? 'bg-[var(--surface-muted)] text-[var(--ink)]'
      : 'text-[var(--muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]',
  ].join(' ')

  return (
    <div className="space-y-5">
      <nav className="panel flex flex-wrap gap-1.5 p-2" aria-label="Advanced settings sections">
        {isWorkspaceAdmin && (
          <NavLink to="/advanced-settings/email-delivery" className={linkClass}>
            Email delivery
          </NavLink>
        )}
        {user?.role === 'super_admin' && (
          <NavLink to="/advanced-settings/signup-protection" className={linkClass}>
            Sign-up protection
          </NavLink>
        )}
      </nav>
      <Outlet />
    </div>
  )
}
