import { QueryClientProvider, useMutation, useQuery } from '@tanstack/react-query'

import { Activity, BatteryCharging, Bell, Building2, Cable, ChevronDown, Cpu, LayoutGrid, LogOut, Mail, Menu, MonitorSmartphone, Network, Palette, PlugZap, Plus, Settings2, ShieldCheck, TerminalSquare, Users } from 'lucide-react'

import { useEffect, useState } from 'react'

import { BrowserRouter, NavLink, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom'

import { queryClient } from './queryClient'

import { LoginPage, RegisterPage, VerifyEmailPage, AcceptInvitationPage } from '../features/auth/AuthPages'

import { DashboardPage } from '../features/overview/DashboardPage'

import { DevicesPage } from '../features/devices/DevicesPage'

import { MappingsPage } from '../features/mappings/MappingsPage'

import { SmartGroupsPage } from '../features/smart-groups/SmartGroupsPage'

import { ScriptTasksPage } from '../features/scripts/ScriptTasksPage'

import { SensorScriptsPage } from '../features/sensor-scripts/SensorScriptsPage'

import { EndpointsPage } from '../features/endpoints/EndpointsPage'

import { EventsPage } from '../features/events/EventsPage'

import { ConnectorsPage } from '../features/connectors/ConnectorsPage'

import { ProfilePage } from '../features/account/ProfilePage'

import { UsersPage } from '../features/account/UserManagementPage'

import { TenantsPage } from '../features/account/TenantManagementPage'

import { AgentSetupPage } from '../features/account/AgentSetupPage'

import { BrandingPage } from '../features/account/BrandingPage'

import { EmailDeliveryPage } from '../features/account/EmailDeliveryPage'

import { AdvancedSettingsLayout } from '../features/settings/AdvancedSettingsLayout'

import { TurnstileSettingsPage } from '../features/settings/TurnstileSettingsPage'

import { SupportPage } from '../features/support/SupportPage'

import { useSession } from '../shared/hooks'

import { LoadingScreen } from '../shared/components'

import { type TenantBranding, type User } from '../shared/types'

import { apiFetch } from '../shared/api'

import { ThemeToggleButton } from './theme'

import { useAppTheme } from './useAppTheme'

const routeContext: Record<string, { group: string; label: string }> = {
  '/': { group: 'Fleet', label: 'Overview' },
  '/endpoints': { group: 'Fleet', label: 'Endpoints' },
  '/devices': { group: 'Fleet', label: 'Switches' },
  '/mappings': { group: 'Automation', label: 'Battery rules' },
  '/smart-groups': { group: 'Automation', label: 'Smart Groups' },
  '/scripts': { group: 'Automation', label: 'Scripts' },
  '/sensor-scripts': { group: 'Automation', label: 'Sensor Scripts' },
  '/events': { group: 'Automation', label: 'Activity' },
  '/connectors': { group: 'Connectivity', label: 'Site connectors' },
  '/agent': { group: 'Workspace', label: 'Set up a device' },
  '/users': { group: 'Workspace', label: 'People & invites' },
  '/tenants': { group: 'Workspace', label: 'Tenants' },
  '/branding': { group: 'Workspace', label: 'Branding' },
  '/advanced-settings': { group: 'Advanced settings', label: 'Email delivery' },
  '/advanced-settings/email-delivery': { group: 'Advanced settings', label: 'Email delivery' },
  '/advanced-settings/signup-protection': { group: 'Advanced settings', label: 'Sign-up protection' },
  '/profile': { group: 'Account', label: 'Account settings' },
  '/support': { group: 'Account', label: 'Contact support' },
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/accept-invitation" element={<AcceptInvitationPage />} />
          <Route element={<ProtectedLayout />}>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/devices" element={<DevicesPage />} />
            <Route path="/mappings" element={<MappingsPage />} />
            <Route path="/smart-groups" element={<SmartGroupsPage />} />
            <Route path="/scripts" element={<ScriptTasksPage />} />
            <Route path="/sensor-scripts" element={<SensorScriptsPage />} />
            <Route path="/endpoints" element={<EndpointsPage />} />
            <Route path="/events" element={<EventsPage />} />
            <Route path="/account" element={<Navigate to="/profile" replace />} />
            <Route path="/connectors" element={<ConnectorsPage />} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/users" element={<UsersPage />} />
            <Route path="/tenants" element={<TenantsPage />} />
            <Route path="/branding" element={<BrandingPage />} />
            <Route path="/advanced-settings" element={<AdvancedSettingsLayout />}>
              <Route index element={<Navigate to="email-delivery" replace />} />
              <Route path="email-delivery" element={<EmailDeliveryPage />} />
              <Route path="signup-protection" element={<TurnstileSettingsPage />} />
            </Route>
            <Route path="/email-delivery" element={<Navigate to="/advanced-settings/email-delivery" replace />} />
            <Route path="/agent" element={<AgentSetupPage />} />
            <Route path="/support" element={<SupportPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  )
}

function ProtectedLayout() {
  const { data, isLoading, error } = useSession()

  if (isLoading) {
    return <LoadingScreen />
  }

  if (error || !data) {
    return <Navigate to="/login" replace />
  }

  return <AppShell user={data} />
}

function AppShell({ user }: { user: User }) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const [isDark, setIsDark] = useAppTheme()
  const location = useLocation()
  const navigate = useNavigate()
  const brandingQuery = useQuery({
    queryKey: ['tenant-branding', user.tenant_id],
    queryFn: () => apiFetch<TenantBranding>('/api/v1/tenant/branding'),
    enabled: Boolean(user.tenant_id),
    staleTime: 5 * 60 * 1000,
  })
  const pageContext = routeContext[location.pathname] ?? { group: 'Workspace', label: 'ChargePilot' }
  const logoutMutation = useMutation({
    mutationFn: () => apiFetch<{ status: string }>('/api/v1/auth/logout', { method: 'POST' }),
    onSuccess: () => {
      queryClient.clear()
      navigate('/login', { replace: true })
    },
  })

  useEffect(() => {
    document.body.dataset.userTimezone = user.timezone || 'UTC'
    return () => {
      delete document.body.dataset.userTimezone
    }
  }, [user.timezone])

  useEffect(() => {
    const root = document.documentElement
    const primaryColor = brandingQuery.data?.light_mode_primary_color
    const textColor = brandingQuery.data?.light_mode_text_color
    if (primaryColor) root.style.setProperty('--light-brand-primary', primaryColor)
    else root.style.removeProperty('--light-brand-primary')
    if (textColor) root.style.setProperty('--ink', textColor)
    else root.style.removeProperty('--ink')
    return () => {
      root.style.removeProperty('--light-brand-primary')
      root.style.removeProperty('--ink')
    }
  }, [brandingQuery.data])

  const isWorkspaceManager = user.role === 'super_admin' || user.role === 'tenant_admin' || user.role === 'manager'
  const canManageScripts = user.role === 'super_admin' || user.role === 'tenant_admin'
  const canManageBranding = user.role === 'super_admin' || user.role === 'tenant_admin'
  const navGroups = [
    {
      label: 'Fleet',
      items: [
        { to: '/', label: 'Overview', icon: LayoutGrid },
        { to: '/endpoints', label: 'Endpoints', icon: MonitorSmartphone },
        { to: '/devices', label: 'Switches', icon: PlugZap },
      ],
    },
    {
      label: 'Automation',
      items: [
        { to: '/mappings', label: 'Battery rules', icon: Cable },
        { to: '/smart-groups', label: 'Smart Groups', icon: Cpu },
        ...(canManageScripts
          ? [
              { to: '/scripts', label: 'Scripts', icon: TerminalSquare },
              { to: '/sensor-scripts', label: 'Sensor Scripts', icon: Activity },
            ]
          : []),
        { to: '/events', label: 'Activity', icon: Bell },
      ],
    },
    {
      label: 'Connectivity',
      items: [{ to: '/connectors', label: 'Site connectors', icon: Network }],
    },
    {
      label: 'Workspace',
      items: [
        { to: '/agent', label: 'Set up a device', icon: Plus },
        ...(isWorkspaceManager ? [{ to: '/users', label: 'People & invites', icon: Users }] : []),
        ...(user.role === 'super_admin' ? [{ to: '/tenants', label: 'Tenants', icon: Building2 }] : []),
        ...(canManageBranding ? [{ to: '/branding', label: 'Branding', icon: Palette }] : []),
      ],
    },
    ...(canManageBranding
      ? [{
          label: 'Advanced settings',
          items: [
            { to: '/advanced-settings/email-delivery', label: 'Email delivery', icon: Mail },
            ...(user.role === 'super_admin'
              ? [{ to: '/advanced-settings/signup-protection', label: 'Sign-up protection', icon: Settings2 }]
              : []),
          ],
        }]
      : []),
  ]

  return (
    <div className="workspace">
      {mobileOpen && <button type="button" className="rail-scrim" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />}
      <aside className={`workspace-rail ${mobileOpen ? 'is-open' : ''}`}>
        <NavLink to="/" className="rail-brand" aria-label="ChargePilot overview" onClick={() => setMobileOpen(false)}>
          <span className="rail-mark"><BatteryCharging size={21} aria-hidden="true" /></span>
          <span><strong>ChargePilot</strong><small>Energy control</small></span>
        </NavLink>
        <div className="rail-tenant"><span className="rail-tenant-dot" /><span><small>Workspace</small><strong>{user.tenant_name ?? 'System'}</strong></span></div>
        <nav id="mainNav" className="rail-nav" aria-label="Main navigation">
          {navGroups.map((group) => (
            <details key={group.label} className="rail-nav-group" open>
              <summary className="rail-section-summary">
                <h2 className="rail-caption">{group.label}</h2>
                <ChevronDown size={15} aria-hidden="true" />
              </summary>
              <div className="rail-links">
                {group.items.map(({ to, label, icon: Icon }) => (
                  <NavLink key={to} to={to} end={to === '/'} onClick={() => setMobileOpen(false)} className="rail-link">
                    <Icon size={17} aria-hidden="true" /><span>{label}</span>
                  </NavLink>
                ))}
              </div>
            </details>
          ))}
        </nav>
        <div className="rail-footer">
          <NavLink to="/profile" className="rail-profile" aria-label="Account settings" onClick={() => setMobileOpen(false)}>
            <span className="profile-initial">{user.username.slice(0, 1).toUpperCase()}</span>
            <span className="profile-copy"><strong>Account settings</strong><small>{user.username}</small></span>
          </NavLink>
          <NavLink to="/support" className="rail-footer-link" onClick={() => setMobileOpen(false)}><Mail size={15} />Contact support</NavLink>
          <button type="button" className="rail-footer-link" onClick={() => logoutMutation.mutate()} disabled={logoutMutation.isPending}><LogOut size={15} />{logoutMutation.isPending ? 'Signing out…' : 'Sign out'}</button>
        </div>
      </aside>
      <div className="workspace-body">
        <header className="workspace-topbar">
          <button className="nav-toggle" type="button" aria-label={mobileOpen ? 'Close navigation' : 'Open navigation'} aria-expanded={mobileOpen} aria-controls="mainNav" onClick={() => setMobileOpen((value) => !value)}><Menu size={19} aria-hidden="true" /></button>
          <div className="topbar-context" aria-label={`Current section: ${pageContext.group}, ${pageContext.label}`}>
            <span className="topbar-context-group">{pageContext.group}</span>
            <span className="topbar-context-divider" aria-hidden="true">/</span>
            <strong className="topbar-context-current">{pageContext.label}</strong>
          </div>
          <div className="topbar-actions">
            <ThemeToggleButton isDark={isDark} onToggle={() => setIsDark((value) => !value)} />
            <span className="topbar-role"><ShieldCheck size={14} aria-hidden="true" />{user.role.replaceAll('_', ' ')}</span>
          </div>
        </header>
        {logoutMutation.error && <p className="workspace-error" role="alert">{logoutMutation.error.message}</p>}
        {brandingQuery.error && <p className="workspace-error" role="alert">Workspace branding could not be loaded: {brandingQuery.error.message}</p>}
        <main className="page-shell"><Outlet /></main>
      </div>
    </div>
  )
}

export default App
