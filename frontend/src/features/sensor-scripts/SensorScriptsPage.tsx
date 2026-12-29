import { useMemo, useState } from 'react'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, Play, Trash2 } from 'lucide-react'

import { apiFetch } from '../../shared/api'
import { ErrorCard, LoadingCard, PageHeader } from '../../shared/components'
import { useSession } from '../../shared/hooks'
import type {
  Endpoint,
  RemoteScriptOutput,
  RemoteScriptRun,
  SensorScript,
  SensorValueType,
  SmartGroup,
  SmartGroupTenant,
} from '../../shared/types'

const ACTIVE_RUNS = new Set(['queued', 'claimed', 'running'])

function isAgentReady(version: string | null | undefined) {
  if (!version) return false
  const match = version.match(/(\d+)\.(\d+)\.(\d+)/)
  if (!match) return false
  const current = match.slice(1).map(Number)
  const required = [0, 1, 10]
  for (let index = 0; index < required.length; index += 1) {
    if (current[index] > required[index]) return true
    if (current[index] < required[index]) return false
  }
  return true
}

function intervalLabel(minutes: number | null) {
  if (!minutes) return 'Repeating'
  if (minutes % 1440 === 0) return `Every ${minutes / 1440} day${minutes === 1440 ? '' : 's'}`
  if (minutes % 60 === 0) return `Every ${minutes / 60} hour${minutes === 60 ? '' : 's'}`
  return `Every ${minutes} minutes`
}

function statusLabel(status: string) {
  return status.replaceAll('_', ' ')
}

function statusStyle(status: string) {
  if (status === 'succeeded') return 'text-[var(--leaf)]'
  if (status === 'failed' || status === 'timed_out') return 'text-[var(--copper)]'
  return 'text-[var(--muted)]'
}

export function SensorScriptsPage() {
  const { data: user } = useSession()
  const queryClient = useQueryClient()
  const canManage = user?.role === 'super_admin' || user?.role === 'tenant_admin'
  const isSuperAdmin = user?.role === 'super_admin'
  const [tenantId, setTenantId] = useState('')
  const [name, setName] = useState('')
  const [sensorKey, setSensorKey] = useState('')
  const [description, setDescription] = useState('')
  const [valueType, setValueType] = useState<SensorValueType>('string')
  const [targetMode, setTargetMode] = useState<'endpoint' | 'group'>('endpoint')
  const [endpointId, setEndpointId] = useState('')
  const [groupId, setGroupId] = useState('')
  const [language, setLanguage] = useState<'powershell' | 'python'>('powershell')
  const [script, setScript] = useState('')
  const [scheduleMode, setScheduleMode] = useState<'once' | 'interval'>('once')
  const [intervalMinutes, setIntervalMinutes] = useState(60)
  const [timeoutSeconds, setTimeoutSeconds] = useState(300)
  const [executionAcknowledged, setExecutionAcknowledged] = useState(false)
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null)
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)
  const [deletingTaskId, setDeletingTaskId] = useState<string | null>(null)
  const [notice, setNotice] = useState('')

  const tenantsQuery = useQuery({
    queryKey: ['sensor-script-tenants'],
    queryFn: () => apiFetch<SmartGroupTenant[]>('/api/v1/smart-groups/tenants'),
    enabled: Boolean(isSuperAdmin && canManage),
  })
  const selectedTenantId = tenantId || user?.tenant_id || tenantsQuery.data?.[0]?.id || ''
  const tenantQuery = isSuperAdmin ? `?tenant_id=${encodeURIComponent(selectedTenantId)}` : ''
  const endpointsQuery = useQuery({
    queryKey: ['sensor-script-endpoints'],
    queryFn: () => apiFetch<Endpoint[]>('/api/v1/endpoints'),
    enabled: Boolean(canManage),
    refetchInterval: 30_000,
  })
  const groupsQuery = useQuery({
    queryKey: ['smart-groups'],
    queryFn: () => apiFetch<SmartGroup[]>('/api/v1/smart-groups'),
    enabled: Boolean(canManage),
    refetchInterval: 15_000,
  })
  const tasksQuery = useQuery({
    queryKey: ['sensor-scripts', selectedTenantId],
    queryFn: () => apiFetch<SensorScript[]>(`/api/v1/sensor-scripts${tenantQuery}`),
    enabled: Boolean(canManage && (!isSuperAdmin || selectedTenantId)),
    refetchInterval: 5_000,
  })
  const endpoints = useMemo(() => (endpointsQuery.data ?? []).filter((endpoint) => (
    (endpoint.platform === 'windows' || endpoint.platform === 'macos')
      && endpoint.credential_enrolled
      && endpoint.enabled
      && (!isSuperAdmin || !selectedTenantId || endpoint.tenant_id === selectedTenantId)
  )), [endpointsQuery.data, isSuperAdmin, selectedTenantId])
  const groups = useMemo(() => (groupsQuery.data ?? []).filter((group) => (
    !isSuperAdmin || !selectedTenantId || group.tenant_id === selectedTenantId
  )), [groupsQuery.data, isSuperAdmin, selectedTenantId])
  const selectedEndpoint = endpoints.find((endpoint) => endpoint.id === endpointId)
  const selectedGroup = groups.find((group) => group.id === groupId)
  const endpointReady = selectedEndpoint ? isAgentReady(selectedEndpoint.agent_version) : false
  const groupReady = Boolean(
    selectedGroup
      && selectedGroup.script_eligible_endpoint_count > 0
      && !selectedGroup.script_eligible_count_capped,
  )
  const selectedTask = (tasksQuery.data ?? []).find((task) => task.id === selectedTaskId)

  const refreshTasks = async () => {
    await queryClient.invalidateQueries({ queryKey: ['sensor-scripts'] })
    if (selectedTaskId) {
      await queryClient.invalidateQueries({ queryKey: ['sensor-script-runs', selectedTaskId] })
    }
    await queryClient.invalidateQueries({ queryKey: ['endpoint-sensor-values'] })
  }

  const createMutation = useMutation({
    mutationFn: () => {
      if (!executionAcknowledged) throw new Error('Confirm the execution warning before creating a Sensor Script.')
      if (!/^[a-z][a-z0-9_]{1,63}$/.test(sensorKey.trim())) {
        throw new Error('Use a lowercase sensor key that starts with a letter and contains 2–64 letters, numbers, or underscores.')
      }
      if ((tasksQuery.data ?? []).some((task) => task.sensor_key === sensorKey.trim())) {
        throw new Error('A Sensor Script with this key already exists in the workspace.')
      }
      if (targetMode === 'endpoint' && !endpointReady) {
        throw new Error('Update the selected device to agent version 0.1.10 or later.')
      }
      if (targetMode === 'group' && !selectedGroup) throw new Error('Choose a Smart Group.')
      if (targetMode === 'group' && selectedGroup?.script_eligible_count_capped) {
        throw new Error('Narrow the Smart Group to at most 500 script-ready devices.')
      }
      if (targetMode === 'group' && scheduleMode === 'once' && !groupReady) {
        throw new Error('A one-time Sensor Script needs at least one script-ready group member.')
      }
      if (new TextEncoder().encode(script).length > 32 * 1024) {
        throw new Error('Script text cannot exceed 32 KiB.')
      }
      return apiFetch<SensorScript>(`/api/v1/sensor-scripts${tenantQuery}`, {
        method: 'POST',
        body: JSON.stringify({
          name,
          sensor_key: sensorKey.trim(),
          sensor_description: description,
          sensor_value_type: valueType,
          endpoint_id: targetMode === 'endpoint' ? endpointId : null,
          smart_group_id: targetMode === 'group' ? groupId : null,
          language,
          script,
          schedule_mode: scheduleMode,
          interval_minutes: scheduleMode === 'interval' ? intervalMinutes : null,
          timeout_seconds: timeoutSeconds,
          execution_acknowledged: executionAcknowledged,
        }),
      })
    },
    onSuccess: async (task) => {
      setNotice(task.queued_endpoints
        ? `Created “${task.name}”. Queued the first collection for ${task.queued_endpoints} device${task.queued_endpoints === 1 ? '' : 's'}.`
        : `Created “${task.name}”. No devices match yet; the next scheduled check will evaluate the group again.`)
      setName('')
      setSensorKey('')
      setDescription('')
      setScript('')
      setExecutionAcknowledged(false)
      setSelectedTaskId(task.id)
      setSelectedRunId(task.created_run?.id ?? null)
      await refreshTasks()
    },
  })

  const runMutation = useMutation({
    mutationFn: (taskId: string) => apiFetch<RemoteScriptRun & { queued_endpoints?: number }>(
      `/api/v1/sensor-scripts/${taskId}/run`,
      { method: 'POST' },
    ),
    onSuccess: async (run) => {
      setNotice(run.queued_endpoints === undefined
        ? `Run ${run.run_number} queued.`
        : `Queued collections for ${run.queued_endpoints} device${run.queued_endpoints === 1 ? '' : 's'}.`)
      setSelectedRunId(run.id)
      await refreshTasks()
    },
  })

  const enabledMutation = useMutation({
    mutationFn: ({ task, enabled }: { task: SensorScript; enabled: boolean }) =>
      apiFetch<SensorScript>(`/api/v1/sensor-scripts/${task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
      }),
    onSuccess: async (_task, { enabled }) => {
      setNotice(enabled ? 'Repeating Sensor Script resumed.' : 'Repeating Sensor Script paused.')
      await refreshTasks()
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (taskId: string) => apiFetch<void>(`/api/v1/sensor-scripts/${taskId}`, { method: 'DELETE' }),
    onSuccess: async () => {
      setNotice('Sensor Script and its run history deleted.')
      setDeletingTaskId(null)
      setSelectedTaskId(null)
      setSelectedRunId(null)
      await refreshTasks()
    },
  })

  const cancelMutation = useMutation({
    mutationFn: (runId: string) => apiFetch<{ status: string }>(
      `/api/v1/sensor-scripts/runs/${runId}/cancel`,
      { method: 'POST' },
    ),
    onSuccess: async () => {
      setNotice('Stop requested. The device will stop the collection at its next check.')
      await refreshTasks()
    },
  })

  const runsQuery = useQuery({
    queryKey: ['sensor-script-runs', selectedTaskId],
    queryFn: () => apiFetch<RemoteScriptRun[]>(
      `/api/v1/sensor-scripts/${selectedTaskId}/runs?limit=50`,
    ),
    enabled: Boolean(canManage && selectedTaskId),
    refetchInterval: 5_000,
  })
  const selectedRun = (runsQuery.data ?? []).find((run) => run.id === selectedRunId)
    ?? runsQuery.data?.[0]
    ?? selectedTask?.latest_run
  const outputQuery = useQuery({
    queryKey: ['sensor-script-outputs', selectedRun?.id],
    queryFn: () => apiFetch<RemoteScriptOutput[]>(
      `/api/v1/sensor-scripts/${selectedRun?.task_id}/runs/${selectedRun?.id}/outputs`,
    ),
    enabled: Boolean(canManage && selectedRun),
    refetchInterval: selectedRun && ACTIVE_RUNS.has(selectedRun.status) ? 3_000 : false,
  })
  const endpointById = useMemo(
    () => new Map((endpointsQuery.data ?? []).map((endpoint) => [endpoint.id, endpoint])),
    [endpointsQuery.data],
  )

  if (!canManage) {
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="Device attributes" title="Sensor Scripts" description="Collect typed device attributes for endpoint records and Smart Group rules." />
        <p className="panel-muted p-4 text-sm">Only a tenant administrator or Super Admin can create, run, or inspect Sensor Scripts.</p>
      </div>
    )
  }
  if (
    tasksQuery.isLoading
      || endpointsQuery.isLoading
      || groupsQuery.isLoading
      || (isSuperAdmin && tenantsQuery.isLoading)
  ) return <LoadingCard />
  if (tasksQuery.error && !tasksQuery.data) return <ErrorCard message={tasksQuery.error.message} />
  if (endpointsQuery.error && !endpointsQuery.data) return <ErrorCard message={endpointsQuery.error.message} />
  if (groupsQuery.error && !groupsQuery.data) return <ErrorCard message={groupsQuery.error.message} />

  const mutationError = createMutation.error
    ?? runMutation.error
    ?? enabledMutation.error
    ?? deleteMutation.error
    ?? cancelMutation.error

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Device attributes"
        title="Sensor Scripts"
        description="Collect one typed value from devices, review each run, and use fresh results in Smart Groups."
      />
      <section className="panel-muted border-l-4 border-[var(--copper)] p-4 text-sm leading-6" aria-label="Sensor Script execution warning">
        <h2 className="font-semibold text-[var(--ink)]">Sensor Scripts run with device permissions</h2>
        <p className="mt-1 text-[var(--muted)]">
          Scripts are not sandboxed. Windows runs as the ChargePilot service account; macOS runs as the signed-in user while its agent is active.
          A successful run must write exactly one non-empty value to standard output. Keep scripts read-only and do not print secrets.
          Output is capped at 256 KiB per run and run history is retained for 30 days; the last successful typed value remains until the task or device is deleted.
        </p>
      </section>
      {notice && <p className="panel-muted p-3 text-sm" role="status">{notice}</p>}
      {(tenantsQuery.error || tasksQuery.error || endpointsQuery.error || groupsQuery.error) && (
        <ErrorCard message={tenantsQuery.error?.message ?? tasksQuery.error?.message ?? endpointsQuery.error?.message ?? groupsQuery.error?.message ?? 'Could not load Sensor Script data.'} />
      )}
      {mutationError && <ErrorCard message={mutationError.message} />}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(20rem,0.82fr)_minmax(0,1.18fr)]">
        <section className="panel p-5 sm:p-6" aria-labelledby="sensor-script-editor-title">
          <div className="mb-5">
            <h2 id="sensor-script-editor-title" className="text-lg font-semibold text-[var(--ink)]">Create a Sensor Script</h2>
            <p className="mt-1 text-sm leading-5 text-[var(--muted)]">A successful run stores one typed value per device. The script source is encrypted at rest.</p>
          </div>
          <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); createMutation.mutate() }}>
            {isSuperAdmin && (
              <label className="label" htmlFor="sensor-script-tenant">
                Workspace
                <select
                  id="sensor-script-tenant"
                  className="field"
                  value={selectedTenantId}
                  onChange={(event) => {
                    setTenantId(event.target.value)
                    setEndpointId('')
                    setGroupId('')
                  }}
                  required
                >
                  <option value="">Choose a workspace</option>
                  {(tenantsQuery.data ?? []).map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.name}</option>)}
                </select>
              </label>
            )}
            <label className="label" htmlFor="sensor-script-name">
              Sensor name
              <input id="sensor-script-name" className="field" value={name} maxLength={120} onChange={(event) => setName(event.target.value)} required />
            </label>
            <label className="label" htmlFor="sensor-script-key">
              Sensor key
              <input
                id="sensor-script-key"
                className="field font-mono"
                value={sensorKey}
                onChange={(event) => setSensorKey(event.target.value)}
                minLength={2}
                maxLength={64}
                pattern="[a-z][a-z0-9_]{1,63}"
                placeholder="bios_version"
                required
              />
              <span className="text-xs font-normal text-[var(--muted)]">Unique within this workspace; lowercase letters, numbers, and underscores.</span>
            </label>
            <label className="label" htmlFor="sensor-script-description">
              Description
              <input id="sensor-script-description" className="field" value={description} maxLength={255} onChange={(event) => setDescription(event.target.value)} />
            </label>
            <label className="label" htmlFor="sensor-script-value-type">
              Value type
              <select id="sensor-script-value-type" className="field" value={valueType} onChange={(event) => setValueType(event.target.value as SensorValueType)}>
                <option value="string">Text</option>
                <option value="integer">Whole number</option>
                <option value="boolean">True or false</option>
                <option value="datetime">Date and time</option>
              </select>
            </label>
            <fieldset className="space-y-2">
              <legend className="label">Target</legend>
              <label className="flex items-start gap-2 text-sm">
                <input type="radio" name="sensor-script-target" checked={targetMode === 'endpoint'} onChange={() => setTargetMode('endpoint')} />
                <span><strong>One device</strong><small className="block text-[var(--muted)]">Collect only from the selected endpoint.</small></span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input type="radio" name="sensor-script-target" checked={targetMode === 'group'} onChange={() => setTargetMode('group')} />
                <span><strong>Smart Group</strong><small className="block text-[var(--muted)]">Collect from current members; repeating scripts reevaluate membership.</small></span>
              </label>
            </fieldset>
            {targetMode === 'endpoint' ? (
              <label className="label" htmlFor="sensor-script-endpoint">
                Device
                <select id="sensor-script-endpoint" className="field" value={endpointId} onChange={(event) => setEndpointId(event.target.value)} required>
                  <option value="">Choose an enrolled device</option>
                  {endpoints.map((endpoint) => {
                    const ready = isAgentReady(endpoint.agent_version)
                    return (
                      <option key={endpoint.id} value={endpoint.id} disabled={!ready}>
                        {endpoint.display_name || endpoint.hostname} · {endpoint.platform} · {ready ? `agent ${endpoint.agent_version}` : 'update agent to 0.1.10+'}
                      </option>
                    )
                  })}
                </select>
              </label>
            ) : (
              <label className="label" htmlFor="sensor-script-group">
                Smart Group
                <select id="sensor-script-group" className="field" value={groupId} onChange={(event) => setGroupId(event.target.value)} required>
                  <option value="">Choose a Smart Group</option>
                  {groups.map((group) => (
                    <option key={group.id} value={group.id} disabled={group.script_eligible_count_capped}>
                      {group.name} · {group.script_eligible_count_capped ? 'more than 500 ready devices' : `${group.script_eligible_endpoint_count} ready devices`}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {targetMode === 'endpoint' && selectedEndpoint && !endpointReady && (
              <p className="text-sm text-[var(--copper)]" role="status">Update this device to agent 0.1.10 or later before scheduling.</p>
            )}
            {targetMode === 'group' && selectedGroup && (
              <p className="panel-muted p-3 text-sm">
                {selectedGroup.matching_endpoint_count} members · {selectedGroup.script_eligible_count_capped ? 'more than 500' : selectedGroup.script_eligible_endpoint_count} script-ready.
                {selectedGroup.script_eligible_count_capped ? ' Narrow the group before creating this Sensor Script.' : ''}
                {scheduleMode === 'once' && !groupReady && !selectedGroup.script_eligible_count_capped ? ' A one-time collection needs at least one script-ready member.' : ''}
              </p>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="label" htmlFor="sensor-script-language">
                Script language
                <select id="sensor-script-language" className="field" value={language} onChange={(event) => setLanguage(event.target.value as 'powershell' | 'python')}>
                  <option value="powershell">PowerShell</option>
                  <option value="python">Python 3</option>
                </select>
              </label>
              <label className="label" htmlFor="sensor-script-timeout">
                Time limit
                <select id="sensor-script-timeout" className="field" value={timeoutSeconds} onChange={(event) => setTimeoutSeconds(Number(event.target.value))}>
                  <option value={30}>30 seconds</option>
                  <option value={60}>1 minute</option>
                  <option value={300}>5 minutes</option>
                  <option value={600}>10 minutes</option>
                </select>
              </label>
            </div>
            <div className="label">
              <label htmlFor="sensor-script-code">Script</label>
              <textarea
                id="sensor-script-code"
                className="field min-h-48 font-mono text-sm leading-6"
                value={script}
                onChange={(event) => setScript(event.target.value)}
                maxLength={32 * 1024}
                spellCheck={false}
                autoComplete="off"
                required
              />
              <span className="text-xs font-normal text-[var(--muted)]">{new TextEncoder().encode(script).length.toLocaleString()} / 32,768 bytes</span>
              <span className="block pt-1 text-xs font-normal text-[var(--muted)]">Write exactly one non-empty value to stdout: text (512 characters max), a 64-bit integer, true/false, or an ISO-8601 date-time.</span>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="label" htmlFor="sensor-script-schedule">
                Schedule
                <select id="sensor-script-schedule" className="field" value={scheduleMode} onChange={(event) => setScheduleMode(event.target.value as 'once' | 'interval')}>
                  <option value="once">Run once now</option>
                  <option value="interval">Repeat</option>
                </select>
              </label>
              {scheduleMode === 'interval' && (
                <label className="label" htmlFor="sensor-script-interval">
                  Repeat every
                  <select id="sensor-script-interval" className="field" value={intervalMinutes} onChange={(event) => setIntervalMinutes(Number(event.target.value))}>
                    <option value={15}>15 minutes</option>
                    <option value={30}>30 minutes</option>
                    <option value={60}>1 hour</option>
                    <option value={360}>6 hours</option>
                    <option value={1440}>1 day</option>
                    <option value={10080}>7 days</option>
                  </select>
                </label>
              )}
            </div>
            {scheduleMode === 'interval' && (
              <p className="text-xs leading-5 text-[var(--muted)]">The first collection is queued now when targets match. Devices must check in within 24 hours to claim queued work.</p>
            )}
            <label className="flex items-start gap-3 rounded-md border border-[var(--line)] p-3 text-sm leading-5 text-[var(--muted)]">
              <input
                type="checkbox"
                className="mt-1 size-4 accent-[var(--leaf)]"
                checked={executionAcknowledged}
                onChange={(event) => setExecutionAcknowledged(event.target.checked)}
                required
              />
              <span>I reviewed this code and authorize it to run with {targetMode === 'group' ? 'each eligible group member’s' : 'the selected device agent’s'} permissions.</span>
            </label>
            <button
              type="submit"
              className="btn-primary w-full"
              disabled={createMutation.isPending || !name.trim() || !sensorKey.trim() || !script.trim() || !executionAcknowledged
                || (targetMode === 'endpoint' ? !endpointReady : !selectedGroup || selectedGroup.script_eligible_count_capped || (scheduleMode === 'once' && !groupReady))
                || (isSuperAdmin && !selectedTenantId)}
            >
              <Activity size={16} aria-hidden="true" />
              {createMutation.isPending ? 'Queueing collection…' : 'Create and queue Sensor Script'}
            </button>
          </form>
        </section>

        <section className="space-y-5" aria-label="Sensor Scripts and run history">
          <div className="panel overflow-hidden">
            <div className="border-b border-[var(--line)] p-5">
              <h2 className="text-lg font-semibold text-[var(--ink)]">Sensor Scripts</h2>
              <p className="mt-1 text-sm text-[var(--muted)]">Each run records its status and bounded output; only valid successful output updates the endpoint value.</p>
            </div>
            {(tasksQuery.data ?? []).length === 0
              ? <p className="p-6 text-sm text-[var(--muted)]">No Sensor Scripts yet. Create one to collect an endpoint attribute.</p>
              : <ul className="divide-y divide-[var(--line)]">
                {(tasksQuery.data ?? []).map((task) => (
                  <li key={task.id} className={`p-4 sm:p-5 ${selectedTaskId === task.id ? 'bg-[var(--surface-muted)]' : ''}`}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <button
                        type="button"
                        className="min-w-0 flex-1 text-left"
                        aria-pressed={selectedTaskId === task.id}
                        onClick={() => {
                          setSelectedTaskId(task.id)
                          setSelectedRunId(task.latest_run?.id ?? null)
                        }}
                      >
                        <span className="block truncate font-semibold text-[var(--ink)]">{task.name}</span>
                        <span className="mt-1 block text-sm text-[var(--muted)]">
                          {task.sensor_key} · {task.sensor_value_type} · {task.target_type === 'group'
                            ? `${task.group_name ?? 'Smart Group'} · ${task.script_eligible_count_capped ? '500+' : task.script_eligible_endpoint_count} ready`
                            : `${task.endpoint_name ?? 'Removed device'} · ${task.platform ?? 'Unknown platform'}`}
                        </span>
                        <span className={`mt-1 inline-flex text-xs font-medium capitalize ${statusStyle(task.latest_run?.status ?? 'queued')}`}>
                          Latest run: {statusLabel(task.latest_run?.status ?? 'queued')}
                        </span>
                        <span className="ml-2 text-xs text-[var(--muted)]">
                          {task.schedule_mode === 'interval' ? intervalLabel(task.interval_minutes) : 'One time'} · {task.enabled ? 'Enabled' : 'Paused'}
                        </span>
                      </button>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={runMutation.isPending || (task.target_type === 'endpoint' && ACTIVE_RUNS.has(task.latest_run?.status ?? '')) || (task.target_type === 'group' && (task.script_eligible_endpoint_count === 0 || task.script_eligible_count_capped))}
                          onClick={() => runMutation.mutate(task.id)}
                        >
                          <Play size={14} aria-hidden="true" />Run now
                        </button>
                        {task.schedule_mode === 'interval' && (
                          <button type="button" className="btn-secondary" disabled={enabledMutation.isPending} onClick={() => enabledMutation.mutate({ task, enabled: !task.enabled })}>
                            {task.enabled ? 'Pause' : 'Resume'}
                          </button>
                        )}
                        <button type="button" className="btn-secondary" aria-label={`Delete ${task.name}`} onClick={() => setDeletingTaskId(task.id)}>
                          <Trash2 size={14} aria-hidden="true" />Delete
                        </button>
                      </div>
                    </div>
                    {deletingTaskId === task.id && (
                      <div className="alert error mt-4 flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
                        <span>Delete this Sensor Script and its history? Remove its filter from Smart Groups first.</span>
                        <div className="flex gap-2">
                          <button type="button" className="btn-secondary px-3 py-2 text-xs" onClick={() => setDeletingTaskId(null)}>Keep Sensor Script</button>
                          <button type="button" className="danger-btn small-btn" disabled={deleteMutation.isPending} onClick={() => deleteMutation.mutate(task.id)}>
                            {deleteMutation.isPending ? 'Deleting…' : 'Delete Sensor Script'}
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ul>}
          </div>

          {selectedTask && (
            <section className="panel overflow-hidden" aria-labelledby="sensor-run-history-title">
              <div className="border-b border-[var(--line)] p-5">
                <h2 id="sensor-run-history-title" className="text-lg font-semibold text-[var(--ink)]">Runs · {selectedTask.name}</h2>
                <p className="mt-1 text-sm text-[var(--muted)]">Recent per-device status and collected output.</p>
              </div>
              {runsQuery.error && <div className="p-4"><ErrorCard message={runsQuery.error.message} /></div>}
              {(runsQuery.data ?? []).length === 0
                ? <p className="p-5 text-sm text-[var(--muted)]">No runs are available yet.</p>
                : <ul className="divide-y divide-[var(--line)]">
                  {(runsQuery.data ?? []).map((run) => {
                    const endpoint = endpointById.get(run.endpoint_id)
                    return (
                      <li key={run.id} className={`p-4 ${selectedRun?.id === run.id ? 'bg-[var(--surface-muted)]' : ''}`}>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <button type="button" className="min-w-0 text-left" aria-pressed={selectedRun?.id === run.id} onClick={() => setSelectedRunId(run.id)}>
                            <span className="block truncate font-medium text-[var(--ink)]">{endpoint?.display_name || endpoint?.hostname || 'Device'} · run {run.run_number}</span>
                            <span className={`text-xs capitalize ${statusStyle(run.status)}`}>{statusLabel(run.status)} · {run.output_bytes.toLocaleString()} output bytes</span>
                          </button>
                          {ACTIVE_RUNS.has(run.status) && (
                            <button type="button" className="btn-secondary" disabled={cancelMutation.isPending} onClick={() => cancelMutation.mutate(run.id)}>Stop run</button>
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ul>}
              {selectedRun && (
                <div className="border-t border-[var(--line)] p-4">
                  {outputQuery.error && <ErrorCard message={outputQuery.error.message} />}
                  <h3 className="mb-2 text-sm font-semibold text-[var(--ink)]">Captured output</h3>
                  {outputQuery.data?.length
                    ? <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[var(--surface-muted)] p-3 font-mono text-xs leading-5 text-[var(--ink)]">{outputQuery.data.map((chunk) => chunk.content).join('')}</pre>
                    : <p className="text-sm text-[var(--muted)]">{ACTIVE_RUNS.has(selectedRun.status) ? 'Waiting for device output…' : 'This run did not capture output.'}</p>}
                  {selectedRun.error && <p className="mt-2 text-sm text-[var(--copper)]">{selectedRun.error}</p>}
                </div>
              )}
            </section>
          )}
        </section>
      </div>
    </div>
  )
}
