import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TurnstileSettingsPage } from './TurnstileSettingsPage'
import type { AdvancedSystemSettings, User } from '../../shared/types'

const superAdmin: User = {
  id: 'super-admin',
  username: 'operator',
  email: 'operator@example.test',
  email_verified: true,
  role: 'super_admin',
  is_admin: true,
  tenant_id: null,
  tenant_name: null,
  timezone: 'UTC',
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <TurnstileSettingsPage />
    </QueryClientProvider>,
  )
}

describe('advanced sign-up protection settings', () => {
  let settings: AdvancedSystemSettings
  let savedPayload: Record<string, unknown> | undefined

  beforeEach(() => {
    settings = {
      turnstile: {
        configuration_saved: false,
        configured: false,
        secret_configured: false,
        site_key: '',
        source: 'none',
      },
      support_recipient: 'support@example.test',
      support_recipient_source: 'environment',
    }
    savedPayload = undefined
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input), window.location.origin)
      if (url.pathname === '/api/v1/auth/me') return jsonResponse(superAdmin)
      if (url.pathname === '/api/v1/admin/advanced-settings/turnstile' && init?.method === 'PUT') {
        savedPayload = JSON.parse(String(init.body)) as Record<string, unknown>
        settings = {
          ...settings,
          turnstile: {
            configuration_saved: true,
            configured: true,
            secret_configured: true,
            site_key: String(savedPayload.site_key),
            source: 'database',
          },
        }
        return jsonResponse(settings)
      }
      if (url.pathname === '/api/v1/admin/advanced-settings/turnstile' && init?.method === 'DELETE') {
        settings = {
          ...settings,
          turnstile: {
            configuration_saved: false,
            configured: false,
            secret_configured: false,
            site_key: '',
            source: 'none',
          },
        }
        return new Response(null, { status: 204 })
      }
      if (url.pathname === '/api/v1/admin/advanced-settings') return jsonResponse(settings)
      return jsonResponse({ detail: `Unexpected API request: ${url.pathname}` }, 404)
    })
  })

  afterEach(() => vi.restoreAllMocks())

  it('saves the public site key and secret without displaying the saved secret', async () => {
    renderPage()

    fireEvent.change(await screen.findByLabelText('Site key'), {
      target: { value: 'public-turnstile-site-key' },
    })
    fireEvent.change(screen.getByLabelText(/Secret key/), {
      target: { value: 'private-turnstile-secret' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save keys' }))

    expect(await screen.findByRole('status')).toHaveTextContent('Sign-up protection settings saved.')
    expect(savedPayload).toEqual({
      site_key: 'public-turnstile-site-key',
      secret_key: 'private-turnstile-secret',
    })
    expect(screen.getByLabelText(/Secret key/)).toHaveValue('')
    expect(screen.queryByText('private-turnstile-secret')).not.toBeInTheDocument()
    expect(screen.getByText('Active')).toBeInTheDocument()
  })

  it('requires both keys before enabling a new configuration', async () => {
    renderPage()

    expect(await screen.findByText('Not configured')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save keys' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Site key'), { target: { value: 'public-key' } })
    expect(screen.getByRole('button', { name: 'Save keys' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText(/Secret key/), { target: { value: 'private-key' } })
    expect(screen.getByRole('button', { name: 'Save keys' })).toBeEnabled()
  })
})
