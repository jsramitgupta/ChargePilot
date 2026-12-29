import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import App from './App'
import { queryClient } from './queryClient'
import { apiFetch, fetchSession } from '../shared/api'
import type { User } from '../shared/types'

vi.mock('../shared/api', () => ({
  apiFetch: vi.fn(),
  fetchSession: vi.fn(),
}))

vi.mock('../features/overview/DashboardPage', () => ({
  DashboardPage: () => <h1>Overview page</h1>,
}))
vi.mock('../features/devices/DevicesPage', () => ({
  DevicesPage: () => <h1>Switches page</h1>,
}))
vi.mock('../features/mappings/MappingsPage', () => ({
  MappingsPage: () => <h1>Battery rules page</h1>,
}))
vi.mock('../features/smart-groups/SmartGroupsPage', () => ({
  SmartGroupsPage: () => <h1>Smart Groups page</h1>,
}))
vi.mock('../features/scripts/ScriptTasksPage', () => ({
  ScriptTasksPage: () => <h1>Scripts page</h1>,
}))
vi.mock('../features/sensor-scripts/SensorScriptsPage', () => ({
  SensorScriptsPage: () => <h1>Sensor Scripts page</h1>,
}))
vi.mock('../features/endpoints/EndpointsPage', () => ({
  EndpointsPage: () => <h1>Endpoints page</h1>,
}))
vi.mock('../features/events/EventsPage', () => ({
  EventsPage: () => <h1>Activity page</h1>,
}))
vi.mock('../features/connectors/ConnectorsPage', () => ({
  ConnectorsPage: () => <h1>Site connectors page</h1>,
}))
vi.mock('../features/account/ProfilePage', () => ({
  ProfilePage: () => <h1>Profile page</h1>,
}))
vi.mock('../features/account/UserManagementPage', () => ({
  UsersPage: () => <h1>People &amp; invites page</h1>,
}))
vi.mock('../features/account/TenantManagementPage', () => ({
  TenantsPage: () => <h1>Tenants page</h1>,
}))
vi.mock('../features/account/BrandingPage', () => ({
  BrandingPage: () => <h1>Branding page</h1>,
}))
vi.mock('../features/account/EmailDeliveryPage', () => ({
  EmailDeliveryPage: () => <h1>Email delivery page</h1>,
}))
vi.mock('../features/settings/TurnstileSettingsPage', () => ({
  TurnstileSettingsPage: () => <h1>Sign-up protection page</h1>,
}))
vi.mock('../features/account/AgentSetupPage', () => ({
  AgentSetupPage: () => <h1>Device setup page</h1>,
}))
vi.mock('../features/support/SupportPage', () => ({
  SupportPage: () => <h1>Support page</h1>,
}))

const superAdmin: User = {
  id: 'user-1',
  username: 'operator',
  role: 'super_admin',
  is_admin: true,
  tenant_id: null,
  tenant_name: null,
  timezone: 'UTC',
}

function renderAtPath(path: string) {
  window.history.replaceState({}, '', path)
  return render(<App />)
}

describe('application routes and shell', () => {
  beforeEach(() => {
    queryClient.clear()
    vi.mocked(fetchSession).mockResolvedValue(superAdmin)
  })

  afterEach(() => {
    queryClient.clear()
  })

  it('renders the public login route and accessible credential fields', async () => {
    renderAtPath('/login')

    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Username' })).toBeInTheDocument()
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password')
  })

  it.each([
    ['/register', 'Choose your access'],
    ['/verify-email', 'Verify your email'],
    ['/accept-invitation', 'Set your password'],
  ])('renders public authentication route %s', async (path, heading) => {
    renderAtPath(path)

    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument()
  })

  it('surfaces sign-in errors without leaving the login route', async () => {
    vi.mocked(apiFetch).mockRejectedValueOnce(new Error('Invalid credentials'))
    renderAtPath('/login')
    fireEvent.change(screen.getByRole('textbox', { name: 'Username' }), { target: { value: 'operator' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrong-password' } })
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid credentials')
    expect(window.location.pathname).toBe('/login')
  })

  it('redirects protected pages to login when the session is unavailable', async () => {
    vi.mocked(fetchSession).mockRejectedValue(new Error('Not authenticated'))
    renderAtPath('/devices')

    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument()
    await waitFor(() => expect(window.location.pathname).toBe('/login'))
  })

  it.each([
    ['/', 'Overview page', 'Overview'],
    ['/endpoints', 'Endpoints page', 'Endpoints'],
    ['/devices', 'Switches page', 'Switches'],
    ['/mappings', 'Battery rules page', 'Battery rules'],
    ['/smart-groups', 'Smart Groups page', 'Smart Groups'],
    ['/scripts', 'Scripts page', 'Scripts'],
    ['/sensor-scripts', 'Sensor Scripts page', 'Sensor Scripts'],
    ['/connectors', 'Site connectors page', 'Site connectors'],
    ['/events', 'Activity page', 'Activity'],
    ['/profile', 'Profile page', 'Account settings'],
    ['/users', 'People & invites page', 'People & invites'],
    ['/tenants', 'Tenants page', 'Tenants'],
    ['/branding', 'Branding page', 'Branding'],
    ['/advanced-settings/email-delivery', 'Email delivery page', 'Email delivery'],
    ['/email-delivery', 'Email delivery page', 'Email delivery'],
    ['/advanced-settings/signup-protection', 'Sign-up protection page', 'Sign-up protection'],
    ['/agent', 'Device setup page', 'Set up a device'],
    ['/support', 'Support page', 'Contact support'],
  ])('renders %s through its registered route', async (path, heading, navigationLabel) => {
    renderAtPath(path)

    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument()
    if (path === '/profile') {
      expect(screen.getByRole('link', { name: navigationLabel })).toHaveAttribute('aria-current', 'page')
    } else if (path !== '/support') {
      const navigation = screen.getByRole('navigation', { name: 'Main navigation' })
      expect(within(navigation).getByRole('link', { name: navigationLabel })).toHaveAttribute('aria-current', 'page')
    }
  })

  it('redirects the legacy account route to profile', async () => {
    renderAtPath('/account')

    expect(await screen.findByRole('heading', { name: 'Profile page' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/profile')
  })

  it('groups navigation by operator use case and shows the current route context', async () => {
    renderAtPath('/mappings')

    const navigation = await screen.findByRole('navigation', { name: 'Main navigation' })
    for (const group of ['Fleet', 'Automation', 'Connectivity', 'Workspace', 'Advanced settings']) {
      expect(within(navigation).getByRole('heading', { level: 2, name: group })).toBeInTheDocument()
    }
    expect(screen.getByRole('link', { name: 'Battery rules' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByLabelText('Current section: Automation, Battery rules')).toBeInTheDocument()
  })

  it('lets operators collapse and reopen navigation groups', async () => {
    renderAtPath('/mappings')

    const navigation = await screen.findByRole('navigation', { name: 'Main navigation' })
    const automationHeading = within(navigation).getByRole('heading', { level: 2, name: 'Automation' })
    const automationSection = automationHeading.closest('details')
    expect(automationSection).toHaveAttribute('open')
    fireEvent.click(automationHeading.closest('summary')!)

    await waitFor(() => expect(automationSection).not.toHaveAttribute('open'))
    fireEvent.click(automationHeading.closest('summary')!)
    await waitFor(() => expect(automationSection).toHaveAttribute('open'))
    expect(within(navigation).getByRole('link', { name: 'Smart Groups' })).toBeInTheDocument()
  })

  it('shows management links according to the signed-in role', async () => {
    const firstRender = renderAtPath('/')
    expect(await screen.findByRole('link', { name: 'Tenants' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Email delivery' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Sign-up protection' })).toBeInTheDocument()

    firstRender.unmount()
    queryClient.clear()
    vi.mocked(fetchSession).mockResolvedValue({ ...superAdmin, role: 'manager' })
    renderAtPath('/devices')
    expect(await screen.findByRole('link', { name: 'People & invites' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Tenants' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Branding' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Email delivery' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Sign-up protection' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Sensor Scripts' })).not.toBeInTheDocument()
  })

  it('toggles theme from the authenticated shell and persists the preference', async () => {
    renderAtPath('/')

    const toggle = await screen.findByRole('button', { name: 'Use dark theme' })
    fireEvent.click(toggle)

    expect(screen.getByRole('button', { name: 'Use light theme' })).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(window.localStorage.getItem('chargepilot-theme')).toBe('dark'))
    expect(document.body).toHaveClass('theme-dark')
  })

  it('applies tenant branding tokens and removes them when the shell unmounts', async () => {
    const tenantAdmin = {
      ...superAdmin,
      role: 'tenant_admin',
      tenant_id: 'tenant-branding',
      tenant_name: 'Branding workspace',
    }
    vi.mocked(fetchSession).mockResolvedValue(tenantAdmin)
    queryClient.setQueryData(['tenant-branding', tenantAdmin.tenant_id], {
      tenant_id: tenantAdmin.tenant_id,
      tenant_name: tenantAdmin.tenant_name,
      light_mode_primary_color: '#1a4a40',
      light_mode_text_color: '#193833',
    })

    const rendered = renderAtPath('/')
    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--light-brand-primary')).toBe('#1a4a40')
      expect(document.documentElement.style.getPropertyValue('--ink')).toBe('#193833')
    })
    expect(screen.getByRole('link', { name: 'Branding' })).toBeInTheDocument()

    rendered.unmount()
    expect(document.documentElement.style.getPropertyValue('--light-brand-primary')).toBe('')
    expect(document.documentElement.style.getPropertyValue('--ink')).toBe('')
  })
})
