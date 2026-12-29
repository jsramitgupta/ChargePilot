import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { SmartGroupsPage } from './SmartGroupsPage'

const endpoint = {
  id: 'endpoint-1',
  tenant_id: 'tenant-1',
  tenant_name: 'Home',
  display_name: 'Office laptop',
  hostname: 'office-laptop',
  hardware_uuid: null,
  installation_id: 'installation-1',
  platform: 'windows' as const,
  device_class: 'laptop' as const,
  os_version: '10.0.26100',
  agent_version: '0.1.10',
  ip_address: '192.168.1.25',
  battery: 62,
  charging: true,
  ac_connected: true,
  last_seen_at: '2026-11-01T10:00:00Z',
  status: 'online' as const,
  credential_enrolled: true,
  enabled: true,
  mapped_device: '',
  switch_state: null,
  reporting_interval_minutes: 5,
}

const user = {
  id: 'user-1',
  username: 'manager',
  role: 'manager',
  is_admin: false,
  tenant_id: 'tenant-1',
  tenant_name: 'Home',
}

const preview = {
  matching_endpoint_count: 1,
  matching_endpoints_truncated: false,
  script_eligible_endpoint_count: 1,
  script_eligible_count_capped: false,
  members_missing_os_version: 0,
  matching_endpoints: [{
    id: endpoint.id,
    name: endpoint.display_name,
    platform: endpoint.platform,
    device_class: endpoint.device_class,
    os_version: endpoint.os_version,
    agent_version: endpoint.agent_version,
    status: 'online',
    script_eligible: true,
  }],
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function renderPrefilledPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/smart-groups?endpoint_id=endpoint-1&tenant_id=tenant-1']}>
        <SmartGroupsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('Smart Group membership preview', () => {
  let groups: Array<Record<string, unknown>>

  beforeEach(() => {
    groups = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const path = new URL(String(input), window.location.origin).pathname
      const method = init?.method ?? 'GET'
      if (path === '/api/v1/auth/me') return jsonResponse(user)
      if (path === '/api/v1/smart-groups') {
        if (method === 'POST') {
          const payload = JSON.parse(String(init?.body))
          const group = {
            id: 'group-1',
            tenant_id: 'tenant-1',
            tenant_name: 'Home',
            name: payload.name,
            criteria: payload.criteria,
            matching_endpoint_count: 1,
            matching_endpoints_truncated: false,
            script_eligible_endpoint_count: 1,
            script_eligible_count_capped: false,
            matching_endpoints: preview.matching_endpoints,
            created_at: '2026-11-01T10:00:00Z',
            updated_at: '2026-11-01T10:00:00Z',
          }
          groups = [group]
          return jsonResponse(group, 201)
        }
        return jsonResponse(groups)
      }
      if (path === '/api/v1/smart-groups/preview') return jsonResponse(preview)
      if (path === '/api/v1/sensor-scripts/catalog') {
        return jsonResponse([
          {
            sensor_key: 'bios_version',
            name: 'BIOS version',
            description: null,
            value_type: 'string',
          },
          {
            sensor_key: 'install_count',
            name: 'Install count',
            description: null,
            value_type: 'integer',
          },
        ])
      }
      if (path === '/api/v1/endpoints') return jsonResponse([endpoint])
      return jsonResponse({ detail: `Unexpected API request: ${path}` }, 404)
    })
  })

  it('preselects an endpoint, previews server membership, and creates a criteria-only group', async () => {
    renderPrefilledPage()

    expect(await screen.findByText('Membership preview')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Group name' })).toHaveValue('Group for Office laptop')
    expect(screen.getByRole('checkbox', { name: 'Windows' })).toBeChecked()
    const endpointChoices = screen.getAllByRole('checkbox', { name: /Office laptop/ })
    expect(endpointChoices[0]).toBeChecked()
    expect(endpointChoices[1]).not.toBeChecked()
    expect(await screen.findByText('10.0.26100')).toBeInTheDocument()
    expect(screen.getAllByText('1', { selector: 'strong' })).toHaveLength(2)

    fireEvent.click(screen.getByRole('button', { name: 'Create group' }))

    expect(await screen.findByRole('status')).toHaveTextContent('Saved “Group for Office laptop”. Membership updates as devices report.')
    await waitFor(() => {
      expect(vi.mocked(fetch).mock.calls.some(([input, init]) =>
        String(input).endsWith('/api/v1/smart-groups') && init?.method === 'POST',
      )).toBe(true)
    })
    const createRequest = vi.mocked(fetch).mock.calls.find(([input, init]) =>
      String(input).endsWith('/api/v1/smart-groups') && init?.method === 'POST',
    )
    const body = JSON.parse(String(createRequest?.[1]?.body))
    expect(body).toMatchObject({
      name: 'Group for Office laptop',
      criteria: {
        platforms: ['windows'],
        endpoint_ids: ['endpoint-1'],
        os_version: null,
      },
    })
    expect(body).not.toHaveProperty('sensor_ids')
  })

  it('sends the current rule set to the membership preview endpoint', async () => {
    renderPrefilledPage()

    await screen.findByText('Membership preview')
    await waitFor(() => {
      const previewRequests = vi.mocked(fetch).mock.calls.filter(([input, init]) =>
        String(input).includes('/api/v1/smart-groups/preview') && init?.method === 'POST',
      )
      const previewRequest = previewRequests.at(-1)
      expect(previewRequest).toBeDefined()
      expect(JSON.parse(String(previewRequest?.[1]?.body))).toMatchObject({
        criteria: {
          platforms: ['windows'],
          endpoint_ids: ['endpoint-1'],
        },
      })
    })
  })

  it('adds a typed Sensor Script filter to preview and group criteria', async () => {
    renderPrefilledPage()

    await screen.findByText('Membership preview')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add sensor filter' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Add sensor filter' }))
    fireEvent.change(screen.getByLabelText('Value', { selector: 'input' }), { target: { value: 'v1.2' } })
    fireEvent.change(screen.getByLabelText('Comparison'), { target: { value: 'contains' } })

    await waitFor(() => {
      const previewRequests = vi.mocked(fetch).mock.calls.filter(([input, init]) =>
        String(input).includes('/api/v1/smart-groups/preview') && init?.method === 'POST',
      )
      const previewRequest = previewRequests.at(-1)
      expect(previewRequest).toBeDefined()
      expect(JSON.parse(String(previewRequest?.[1]?.body))).toMatchObject({
        criteria: {
          sensor_filters: [{
            sensor_key: 'bios_version',
            operator: 'contains',
            value: 'v1.2',
          }],
        },
      })
    })

    fireEvent.click(screen.getByRole('button', { name: 'Create group' }))
    await screen.findByRole('status')
    const createRequest = vi.mocked(fetch).mock.calls.find(([input, init]) =>
      String(input).endsWith('/api/v1/smart-groups') && init?.method === 'POST',
    )
    expect(JSON.parse(String(createRequest?.[1]?.body))).toMatchObject({
      criteria: {
        sensor_filters: [{
          sensor_key: 'bios_version',
          operator: 'contains',
          value: 'v1.2',
        }],
      },
    })
  })

  it('preserves exact 64-bit integer Sensor Script criteria', async () => {
    renderPrefilledPage()

    await screen.findByText('Membership preview')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add sensor filter' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Add sensor filter' }))
    fireEvent.change(screen.getByLabelText('Sensor'), { target: { value: 'install_count' } })
    fireEvent.change(screen.getByLabelText('Comparison'), { target: { value: 'gte' } })
    fireEvent.change(screen.getByLabelText('Value'), { target: { value: '9223372036854775807' } })

    await waitFor(() => {
      const previewRequests = vi.mocked(fetch).mock.calls.filter(([input, init]) =>
        String(input).includes('/api/v1/smart-groups/preview') && init?.method === 'POST',
      )
      const previewRequest = previewRequests.at(-1)
      expect(JSON.parse(String(previewRequest?.[1]?.body))).toMatchObject({
        criteria: {
          sensor_filters: [{
            sensor_key: 'install_count',
            operator: 'gte',
            value: '9223372036854775807',
          }],
        },
      })
    })
  })
})
