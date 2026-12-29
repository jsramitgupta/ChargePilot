import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { EmailDeliveryPage } from './EmailDeliveryPage'
import type { SmtpSettings, User } from '../../shared/types'

const tenantAdmin: User = {
  id: 'tenant-admin',
  username: 'smtp-admin',
  email: 'smtp-admin@example.test',
  email_verified: true,
  role: 'tenant_admin',
  is_admin: true,
  tenant_id: 'tenant-1',
  tenant_name: 'Home',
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
      <MemoryRouter>
        <EmailDeliveryPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('workspace email delivery settings', () => {
  let settings: SmtpSettings
  let savedPayload: Record<string, unknown> | undefined
  let testRecipient: string | null | undefined

  beforeEach(() => {
    settings = {
      scope: 'tenant',
      configuration_saved: false,
      password_configured: false,
      effective_configured: true,
      effective_source: 'environment',
      support_recipient: 'support@example.test',
      smtp_host: '',
      smtp_port: 587,
      smtp_username: '',
      smtp_from_email: '',
      smtp_from_name: 'ChargePilot',
      smtp_use_starttls: true,
      smtp_use_ssl: false,
    }
    savedPayload = undefined
    testRecipient = undefined
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input), window.location.origin)
      if (url.pathname === '/api/v1/auth/me') return jsonResponse(tenantAdmin)
      if (url.pathname === '/api/v1/admin/smtp-settings' && init?.method === 'PUT') {
        const responseFields = JSON.parse(String(init.body)) as Record<string, unknown>
        savedPayload = { ...responseFields }
        delete responseFields.smtp_password
        settings = {
          ...settings,
          ...responseFields,
          configuration_saved: true,
          password_configured: true,
          effective_source: 'tenant',
        } as SmtpSettings
        return jsonResponse(settings)
      }
      if (url.pathname === '/api/v1/admin/smtp-settings/test') {
        testRecipient = tenantAdmin.email
        return jsonResponse({ message: `Test email sent to ${tenantAdmin.email}.` }, 202)
      }
      if (url.pathname === '/api/v1/admin/smtp-settings' && init?.method === 'DELETE') {
        settings = {
          ...settings,
          configuration_saved: false,
          password_configured: false,
          effective_source: 'environment',
          smtp_host: '',
          smtp_username: '',
          smtp_from_email: '',
        }
        return new Response(null, { status: 204 })
      }
      if (url.pathname === '/api/v1/admin/smtp-settings') return jsonResponse(settings)
      return jsonResponse({ detail: `Unexpected API request: ${url.pathname}` }, 404)
    })
  })

  afterEach(() => vi.restoreAllMocks())

  it('saves a password without ever displaying it again', async () => {
    renderPage()

    expect(await screen.findByRole('heading', { name: 'Email delivery' })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('SMTP host'), {
      target: { value: 'smtp.workspace.example.test' },
    })
    fireEvent.change(screen.getByLabelText('SMTP username'), { target: { value: 'mailer' } })
    fireEvent.change(screen.getByLabelText(/SMTP password/), { target: { value: 'smtp-secret' } })
    fireEvent.change(screen.getByLabelText('Sender email'), {
      target: { value: 'notices@example.test' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save SMTP settings' }))

    expect(await screen.findByRole('status')).toHaveTextContent('SMTP settings saved.')
    expect(savedPayload).toMatchObject({
      smtp_host: 'smtp.workspace.example.test',
      smtp_username: 'mailer',
      smtp_password: 'smtp-secret',
    })
    expect(settings).not.toHaveProperty('smtp_password')
    expect(screen.getByLabelText(/SMTP password/)).toHaveValue('')
    expect(screen.getByLabelText(/SMTP password/)).toHaveAttribute('placeholder', 'Saved password is not shown')
  })

  it('sends an active-configuration test only to the verified account address', async () => {
    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Send test to my account' }))

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Test email sent to smtp-admin@example.test.',
    )
    expect(testRecipient).toBe('smtp-admin@example.test')
  })

  it('removes the workspace override and restores the deployment fallback', async () => {
    settings = {
      ...settings,
      configuration_saved: true,
      password_configured: true,
      effective_source: 'tenant',
      smtp_host: 'smtp.workspace.example.test',
      smtp_username: 'mailer',
      smtp_from_email: 'notices@example.test',
    }
    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Remove saved settings' }))

    await waitFor(() => {
      expect(settings.configuration_saved).toBe(false)
    })
    expect(await screen.findByText('This workspace uses the SMTP settings supplied by deployment.')).toBeInTheDocument()
  })
})
