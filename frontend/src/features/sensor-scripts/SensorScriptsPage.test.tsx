import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SensorScriptsPage } from './SensorScriptsPage'

const endpoint = {
  id: 'endpoint-1',
  tenant_id: 'tenant-1',
  display_name: 'Office laptop',
  hostname: 'office-laptop',
  platform: 'windows',
  credential_enrolled: true,
  enabled: true,
  agent_version: '0.1.10',
}

const admin = {
  id: 'user-1',
  username: 'workspace-admin',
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
        <SensorScriptsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('Sensor Scripts', () => {
  let tasks: Array<Record<string, unknown>>

  beforeEach(() => {
    tasks = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input), window.location.origin)
      const method = init?.method ?? 'GET'
      if (url.pathname === '/api/v1/auth/me') return jsonResponse(admin)
      if (url.pathname === '/api/v1/endpoints') return jsonResponse([endpoint])
      if (url.pathname === '/api/v1/smart-groups') return jsonResponse([])
      if (url.pathname === '/api/v1/sensor-scripts' && method === 'GET') return jsonResponse(tasks)
      if (url.pathname === '/api/v1/sensor-scripts' && method === 'POST') {
        const payload = JSON.parse(String(init?.body))
        expect(payload).toMatchObject({
          name: 'Secure Boot state',
          sensor_key: 'secure_boot',
          sensor_value_type: 'boolean',
          endpoint_id: 'endpoint-1',
          schedule_mode: 'once',
          interval_minutes: null,
          execution_acknowledged: true,
        })
        const run = {
          id: 'run-1',
          task_id: 'sensor-1',
          endpoint_id: 'endpoint-1',
          run_number: 1,
          status: 'succeeded',
          exit_code: 0,
          error: null,
          output_bytes: 5,
          created_at: '2026-11-01T10:00:00Z',
          started_at: '2026-11-01T10:00:01Z',
          completed_at: '2026-11-01T10:00:02Z',
        }
        const task = {
          id: 'sensor-1',
          tenant_id: 'tenant-1',
          target_type: 'endpoint',
          endpoint_id: 'endpoint-1',
          endpoint_name: 'Office laptop',
          smart_group_id: null,
          group_name: null,
          platform: 'windows',
          script_eligible_endpoint_count: 1,
          script_eligible_count_capped: false,
          name: 'Secure Boot state',
          sensor_key: 'secure_boot',
          sensor_description: 'Whether Secure Boot is enabled.',
          sensor_value_type: 'boolean',
          language: 'python',
          schedule_mode: 'once',
          interval_minutes: null,
          timeout_seconds: 300,
          enabled: true,
          next_run_at: null,
          schedule_error: null,
          created_at: '2026-11-01T10:00:00Z',
          latest_run: run,
          created_run: run,
          queued_endpoints: 1,
        }
        tasks = [task]
        return jsonResponse(task, 201)
      }
      if (url.pathname === '/api/v1/sensor-scripts/sensor-1/runs') {
        return jsonResponse(tasks[0]?.latest_run ? [tasks[0].latest_run] : [])
      }
      if (url.pathname.endsWith('/outputs')) {
        return jsonResponse([{
          sequence: 1,
          stream: 'stdout',
          content: 'false\n',
          created_at: '2026-11-01T10:00:02Z',
        }])
      }
      return jsonResponse({ detail: `Unexpected API request: ${url.pathname}` }, 404)
    })
  })

  afterEach(() => vi.restoreAllMocks())

  it('creates a typed one-time sensor task and shows its run output', async () => {
    renderPage()

    expect(await screen.findByRole('heading', { name: 'Create a Sensor Script' })).toBeInTheDocument()
    fireEvent.change(screen.getByRole('textbox', { name: 'Sensor name' }), { target: { value: 'Secure Boot state' } })
    fireEvent.change(screen.getByPlaceholderText('bios_version'), { target: { value: 'secure_boot' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Description' }), { target: { value: 'Whether Secure Boot is enabled.' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Value type' }), { target: { value: 'boolean' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Device' }), { target: { value: 'endpoint-1' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Script language' }), { target: { value: 'python' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Script' }), { target: { value: "print('false')" } })

    const createButton = screen.getByRole('button', { name: 'Create and queue Sensor Script' })
    expect(createButton).toBeDisabled()
    fireEvent.click(screen.getByRole('checkbox', { name: /I reviewed this code/ }))
    expect(createButton).toBeEnabled()
    fireEvent.click(createButton)

    expect(await screen.findByRole('status')).toHaveTextContent('Queued the first collection for 1 device.')
    expect(await screen.findByText('false')).toBeInTheDocument()
    await waitFor(() => {
      expect(vi.mocked(fetch).mock.calls.some(([input, init]) =>
        String(input).endsWith('/api/v1/sensor-scripts') && init?.method === 'POST',
      )).toBe(true)
    })
  })
})
