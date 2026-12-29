import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TurnstileChallenge } from './AuthPages'

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('public Turnstile configuration', () => {
  const previousTurnstile = window.turnstile

  beforeEach(() => {
    window.turnstile = {
      render: vi.fn(() => 'challenge-widget'),
      remove: vi.fn(),
    }
  })

  afterEach(() => {
    window.turnstile = previousTurnstile
    vi.restoreAllMocks()
  })

  it('loads the public site key from the API before rendering the challenge', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({
      turnstile_enabled: true,
      turnstile_site_key: 'public-site-key',
    }))
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const rendered = render(
      <QueryClientProvider client={queryClient}>
        <TurnstileChallenge onToken={vi.fn()} />
      </QueryClientProvider>,
    )

    await waitFor(() => {
      expect(window.turnstile?.render).toHaveBeenCalledWith(
        expect.any(HTMLDivElement),
        expect.objectContaining({ sitekey: 'public-site-key', action: 'registration' }),
      )
    })
    rendered.unmount()
    expect(window.turnstile?.remove).toHaveBeenCalledWith('challenge-widget')
    queryClient.clear()
  })

  it('does not render a challenge when the API reports Turnstile disabled', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({
      turnstile_enabled: false,
      turnstile_site_key: '',
    }))
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={queryClient}>
        <TurnstileChallenge onToken={vi.fn()} />
      </QueryClientProvider>,
    )

    expect(await screen.findByRole('alert')).toHaveTextContent('Human verification has not been configured')
    expect(window.turnstile?.render).not.toHaveBeenCalled()
    queryClient.clear()
  })

  it('does not render cached keys while refreshing the public configuration', async () => {
    let resolveConfiguration!: (response: Response) => void
    const configurationResponse = new Promise<Response>((resolve) => {
      resolveConfiguration = resolve
    })
    vi.spyOn(globalThis, 'fetch').mockReturnValue(configurationResponse)
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData(['public-auth-configuration'], {
      turnstile_enabled: true,
      turnstile_site_key: 'old-site-key',
    })
    const rendered = render(
      <QueryClientProvider client={queryClient}>
        <TurnstileChallenge onToken={vi.fn()} />
      </QueryClientProvider>,
    )

    expect(await screen.findByRole('status')).toHaveTextContent('Loading human verification')
    expect(window.turnstile?.render).not.toHaveBeenCalled()

    resolveConfiguration(jsonResponse({
      turnstile_enabled: true,
      turnstile_site_key: 'current-site-key',
    }))
    await waitFor(() => {
      expect(window.turnstile?.render).toHaveBeenCalledWith(
        expect.any(HTMLDivElement),
        expect.objectContaining({ sitekey: 'current-site-key' }),
      )
    })
    rendered.unmount()
    queryClient.clear()
  })
})
