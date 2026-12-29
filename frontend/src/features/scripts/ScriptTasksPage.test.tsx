import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ScriptTasksPage } from './ScriptTasksPage'

const endpoint = {
  id: 'endpoint-1',
  tenant_id: 'tenant-1',
  display_name: 'Office laptop',
  hostname: 'office-laptop',
  platform: 'windows' as const,
  credential_enrolled: true,
  enabled: true,
  agent_version: '0.1.10',
}

const smartGroup = {
  id: 'group-1',
  tenant_id: 'tenant-1',
  name: 'Current Windows',
  criteria: { platforms: ['windows'] },
  matching_endpoint_count: 1,
  matching_endpoints_truncated: false,
  script_eligible_endpoint_count: 1,
  script_eligible_count_capped: false,
  matching_endpoints: [],
  created_at: '2026-11-01T10:00:00Z',
  updated_at: '2026-11-01T10:00:00Z',
}

const admin = {
  id: 'user-1',
  username: 'workspace-admin',
  role: 'tenant_admin',
  is_admin: true,
  tenant_id: 'tenant-1',
  tenant_name: 'Home',
}

const completedRun = {
  id: 'run-1',
  task_id: 'task-1',
  endpoint_id: 'endpoint-1',
  run_number: 1,
  status: 'succeeded' as const,
  exit_code: 0,
  error: null,
  output_bytes: 14,
  created_at: '2026-11-01T10:00:00Z',
  started_at: '2026-11-01T10:00:01Z',
  completed_at: '2026-11-01T10:00:02Z',
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function renderPage(initialEntries = ['/scripts']) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>
        <ScriptTasksPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('remote script tasks', () => {
  let tasks: Array<Record<string, unknown>>

  beforeEach(() => {
    tasks = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input), window.location.origin)
      const method = init?.method ?? 'GET'
      if (url.pathname === '/api/v1/auth/me') return jsonResponse(admin)
      if (url.pathname === '/api/v1/endpoints') return jsonResponse([endpoint])
      if (url.pathname === '/api/v1/smart-groups') return jsonResponse([smartGroup])
      if (url.pathname === '/api/v1/script-tasks' && method === 'GET') return jsonResponse(tasks)
      if (url.pathname === '/api/v1/script-tasks' && method === 'POST') {
        const payload = JSON.parse(String(init?.body))
        expect(payload).toMatchObject({
          endpoint_id: 'endpoint-1',
          language: 'python',
          schedule_mode: 'once',
          execution_acknowledged: true,
        })
        expect(payload.script).toBe("print('ready')")
        const task = {
          id: 'task-1',
          tenant_id: 'tenant-1',
          endpoint_id: 'endpoint-1',
          endpoint_name: 'Office laptop',
          platform: 'windows',
          name: 'Collect facts',
          language: 'python',
          schedule_mode: 'once',
          interval_minutes: null,
          timeout_seconds: 300,
          enabled: true,
          next_run_at: null,
          created_at: '2026-11-01T10:00:00Z',
          latest_run: completedRun,
          created_run: completedRun,
          queued_endpoints: 1,
        }
        tasks = [task]
        return jsonResponse(task, 201)
      }
      if (url.pathname === '/api/v1/script-tasks/task-1/runs') return jsonResponse([completedRun])
      if (url.pathname.endsWith('/outputs')) {
        return jsonResponse([{ sequence: 1, stream: 'stdout', content: 'ready\n', created_at: '2026-11-01T10:00:02Z' }])
      }
      return jsonResponse({ detail: `Unexpected API request: ${url.pathname}` }, 404)
    })
  })

  afterEach(() => vi.restoreAllMocks())

  it('requires explicit execution approval and queues the selected script', async () => {
    renderPage()

    expect(await screen.findByRole('heading', { name: 'Create a script task' })).toBeInTheDocument()
    fireEvent.change(screen.getByRole('textbox', { name: 'Task name' }), { target: { value: 'Collect facts' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Device' }), { target: { value: 'endpoint-1' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Script language' }), { target: { value: 'python' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Script' }), { target: { value: "print('ready')" } })

    const createButton = screen.getByRole('button', { name: 'Create and queue task' })
    expect(createButton).toBeDisabled()
    fireEvent.click(screen.getByRole('checkbox', { name: /I reviewed this code/ }))
    expect(createButton).toBeEnabled()
    fireEvent.click(createButton)

    expect(await screen.findByRole('status')).toHaveTextContent('Created “Collect facts”. Queued its first run for 1 device.')
    expect(await screen.findByText(/ready/)).toBeInTheDocument()
  })

  it('does not expose script task controls to a manager', async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      if (String(input).includes('/api/v1/auth/me')) {
        return jsonResponse({ ...admin, role: 'manager' })
      }
      return jsonResponse({ detail: 'Unexpected request' }, 404)
    })

    renderPage()

    expect(await screen.findByText(/Only a tenant administrator or Super Admin/)).toBeInTheDocument()
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1))
  })

  it('preselects a Smart Group target from its create-task link', async () => {
    renderPage(['/scripts?group_id=group-1'])

    expect(await screen.findByRole('heading', { name: 'Create a script task' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /Smart Group/ })).toBeChecked()
    expect(screen.getByRole('combobox', { name: 'Smart Group' })).toHaveValue('group-1')
  })
})
