import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SupportInboxSettings } from './SupportInboxSettings'
import type { AdvancedSystemSettings } from '../../shared/types'

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function renderSettings() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <SupportInboxSettings />
    </QueryClientProvider>,
  )
}

describe('global support inbox settings', () => {
  let settings: AdvancedSystemSettings
  let savedRecipient: string | undefined

  beforeEach(() => {
    settings = {
      turnstile: {
        configuration_saved: false,
        configured: false,
        secret_configured: false,
        site_key: '',
        source: 'none',
      },
      support_recipient: 'deployment@example.test',
      support_recipient_source: 'environment',
    }
    savedRecipient = undefined
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input), window.location.origin)
      if (url.pathname === '/api/v1/admin/advanced-settings/support-recipient' && init?.method === 'PUT') {
        savedRecipient = JSON.parse(String(init.body)).support_recipient as string
        settings = {
          ...settings,
          support_recipient: savedRecipient,
          support_recipient_source: 'database',
        }
        return jsonResponse(settings)
      }
      if (url.pathname === '/api/v1/admin/advanced-settings/support-recipient' && init?.method === 'DELETE') {
        settings = {
          ...settings,
          support_recipient: 'deployment@example.test',
          support_recipient_source: 'environment',
        }
        return new Response(null, { status: 204 })
      }
      if (url.pathname === '/api/v1/admin/advanced-settings') return jsonResponse(settings)
      return jsonResponse({ detail: `Unexpected API request: ${url.pathname}` }, 404)
    })
  })

  afterEach(() => vi.restoreAllMocks())

  it('saves the global support inbox and reports the active source', async () => {
    renderSettings()

    const inbox = await screen.findByLabelText('Support inbox email')
    fireEvent.change(inbox, { target: { value: 'help@example.test' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save support inbox' }))

    expect(await screen.findByRole('status')).toHaveTextContent('Support inbox saved.')
    expect(savedRecipient).toBe('help@example.test')
    expect(screen.getByText('Saved in ChargePilot')).toBeInTheDocument()
  })

  it('restores the deployment-provided inbox', async () => {
    settings = {
      ...settings,
      support_recipient: 'saved@example.test',
      support_recipient_source: 'database',
    }
    renderSettings()

    fireEvent.click(await screen.findByRole('button', { name: 'Restore deployment default' }))

    await waitFor(() => {
      expect(screen.getByLabelText('Support inbox email')).toHaveValue('deployment@example.test')
    })
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Saved support inbox removed. The deployment default is active.',
    )
  })
})
