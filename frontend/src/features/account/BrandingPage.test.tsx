import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { BrandingPage } from './BrandingPage'
import type { TenantBranding } from '../../shared/types'

const tenantAdmin = {
  id: 'admin-1',
  username: 'branding-admin',
  role: 'tenant_admin',
  is_admin: true,
  tenant_id: 'tenant-1',
  tenant_name: 'Home',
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
        <BrandingPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('workspace branding', () => {
  let savedBranding: TenantBranding

  beforeEach(() => {
    savedBranding = {
      tenant_id: 'tenant-1',
      tenant_name: 'Home',
      light_mode_primary_color: '#1a4a40',
      light_mode_text_color: '#193833',
    }
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input), window.location.origin)
      if (url.pathname === '/api/v1/auth/me') return jsonResponse(tenantAdmin)
      if (url.pathname === '/api/v1/tenant/branding' && init?.method === 'PUT') {
        const payload = JSON.parse(String(init.body))
        savedBranding = { ...savedBranding, ...payload }
        return jsonResponse(savedBranding)
      }
      if (url.pathname === '/api/v1/tenant/branding') return jsonResponse(savedBranding)
      return jsonResponse({ detail: `Unexpected API request: ${url.pathname}` }, 404)
    })
  })

  afterEach(() => vi.restoreAllMocks())

  it('saves tenant colors and restores the shared defaults', async () => {
    renderPage()

    expect(await screen.findByRole('heading', { name: 'Branding' })).toBeInTheDocument()
    fireEvent.change(screen.getByRole('textbox', { name: 'Primary action color hex value' }), {
      target: { value: '#254f43' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save light-mode colors' }))

    expect(await screen.findByRole('status')).toHaveTextContent('Light-mode branding saved.')
    expect(savedBranding.light_mode_primary_color).toBe('#254f43')

    fireEvent.click(screen.getByRole('button', { name: 'Use ChargePilot defaults' }))
    await waitFor(() => {
      expect(savedBranding.light_mode_primary_color).toBeNull()
      expect(savedBranding.light_mode_text_color).toBeNull()
    })
    expect(await screen.findByRole('status')).toHaveTextContent('Light-mode branding saved.')
  })

  it('prevents saving colors that fail the text contrast threshold', async () => {
    renderPage()

    await screen.findByRole('heading', { name: 'Branding' })
    fireEvent.change(screen.getByRole('textbox', { name: 'Primary action color hex value' }), {
      target: { value: '#ffffff' },
    })

    expect(screen.getByRole('alert')).toHaveTextContent('Choose darker colors')
    expect(screen.getByRole('button', { name: 'Save light-mode colors' })).toBeDisabled()
  })

  it('allows the color editor and preview sections to collapse', async () => {
    renderPage()

    await screen.findByRole('heading', { name: 'Branding' })
    for (const sectionName of ['Light-mode colors', 'Preview']) {
      const details = screen.getByText(sectionName).closest('details')
      const summary = details?.querySelector('summary')
      expect(details).toHaveAttribute('open')
      fireEvent.click(summary!)
      await waitFor(() => expect(details).not.toHaveAttribute('open'))
      fireEvent.click(summary!)
      await waitFor(() => expect(details).toHaveAttribute('open'))
    }
  })
})
