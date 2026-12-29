import { useEffect, useMemo, useState } from 'react'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { CircleStop, Clock3, Play, RotateCw, TerminalSquare, Trash2 } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'

import { apiFetch } from '../../shared/api'
import { backendUrl } from '../../shared/config'
import { ErrorCard, LoadingCard, PageHeader } from '../../shared/components'
import { useSession } from '../../shared/hooks'
import {
  type Endpoint,
  type RemoteScriptOutput,
  type RemoteScriptRun,
  type RemoteScriptTask,
  type SmartGroup,
  type SmartGroupTenant,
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
  if (!minutes) return 'Every interval'
  if (minutes % 1440 === 0) return `Every ${minutes / 1440} day${minutes === 1440 ? '' : 's'}`
  if (minutes % 60 === 0) return `Every ${minutes / 60} hour${minutes === 60 ? '' : 's'}`
  return `Every ${minutes} minutes`
}

function dateLabel(value: string | null) {
  return value ? new Date(value).toLocaleString() : 'Not scheduled'
}

function statusLabel(status: string) {
  return status.replaceAll('_', ' ')
}

function statusStyle(status: string) {
  if (status === 'succeeded') return 'text-[var(--leaf)]'
  if (status === 'failed' || status === 'timed_out') return 'text-[var(--copper)]'
  return 'text-slate-600'
}

export function ScriptTasksPage() {
  const { data: user } = useSession()
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const presetGroupId = searchParams.get('group_id') ?? ''
  const presetTenantId = searchParams.get('tenant_id') ?? ''
  const isSuperAdmin = user?.role === 'super_admin'
  const canManage = isSuperAdmin || user?.role === 'tenant_admin'
  const [tenantId, setTenantId] = useState(presetTenantId || '')
  const [name, setName] = useState('')
  const [endpointId, setEndpointId] = useState('')
  const [targetMode, setTargetMode] = useState<'endpoint' | 'group'>(() => presetGroupId ? 'group' : 'endpoint')
  const [groupId, setGroupId] = useState(presetGroupId)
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
  const [streamMessage, setStreamMessage] = useState('')

  const tenantsQuery = useQuery({
    queryKey: ['script-task-tenants'],
    queryFn: () => apiFetch<SmartGroupTenant[]>('/api/v1/smart-groups/tenants'),
    enabled: Boolean(isSuperAdmin && canManage),
  })
  const selectedTenantId = tenantId || user?.tenant_id || tenantsQuery.data?.[0]?.id || ''
  const tenantQuery = isSuperAdmin ? `?tenant_id=${encodeURIComponent(selectedTenantId)}` : ''
  const endpointsQuery = useQuery({
    queryKey: ['script-task-endpoints'],
    queryFn: () => apiFetch<Endpoint[]>('/api/v1/endpoints'),
    enabled: Boolean(canManage),
    refetchInterval: 30_000,
  })
  const tasksQuery = useQuery({
    queryKey: ['remote-script-tasks', selectedTenantId],
    queryFn: () => apiFetch<RemoteScriptTask[]>(`/api/v1/script-tasks${tenantQuery}`),
    enabled: Boolean(canManage && (!isSuperAdmin || selectedTenantId)),
    refetchInterval: 5_000,
  })
  const groupsQuery = useQuery({
    queryKey: ['smart-groups'],
    queryFn: () => apiFetch<SmartGroup[]>('/api/v1/smart-groups'),
    enabled: Boolean(canManage),
    refetchInterval: 15_000,
  })
  const groups = useMemo(() => (groupsQuery.data ?? []).filter((group) => (
    !isSuperAdmin || !selectedTenantId || group.tenant_id === selectedTenantId
  )), [groupsQuery.data, isSuperAdmin, selectedTenantId])
  const selectedGroup = groups.find((group) => group.id === groupId)
  const endpoints = useMemo(() => (endpointsQuery.data ?? []).filter((endpoint) => (
    (endpoint.platform === 'windows' || endpoint.platform === 'macos')
      && endpoint.credential_enrolled
      && endpoint.enabled
      && (!isSuperAdmin || !selectedTenantId || endpoint.tenant_id === selectedTenantId)
  )), [endpointsQuery.data, isSuperAdmin, selectedTenantId])
  const selectedEndpoint = endpoints.find((endpoint) => endpoint.id === endpointId)
  const endpointReady = selectedEndpoint ? isAgentReady(selectedEndpoint.agent_version) : false
  const groupReady = Boolean(
    selectedGroup
      && selectedGroup.script_eligible_endpoint_count > 0
      && !selectedGroup.script_eligible_count_capped,
  )
  const selectedTask = (tasksQuery.data ?? []).find((task) => task.id === selectedTaskId)

  const refreshTasks = async () => {
    await queryClient.invalidateQueries({ queryKey: ['remote-script-tasks'] })
    if (selectedTaskId) {
      await queryClient.invalidateQueries({ queryKey: ['remote-script-runs', selectedTaskId] })
    }
  }

  const createMutation = useMutation({
    mutationFn: () => {
      if (!executionAcknowledged) throw new Error('Confirm the execution warning before creating a task.')
      if (targetMode === 'endpoint' && !endpointReady) throw new Error('Update the selected device to agent version 0.1.10 or later.')
      if (targetMode === 'group' && !selectedGroup) throw new Error('Choose a Smart Group.')
      if (targetMode === 'group' && selectedGroup?.script_eligible_count_capped) throw new Error('Narrow the Smart Group to at most 500 script-ready devices.')
      if (targetMode === 'group' && scheduleMode === 'once' && !groupReady) throw new Error('No script-ready devices currently match this Smart Group.')
      if (new TextEncoder().encode(script).length > 32 * 1024) throw new Error('Script text cannot exceed 32 KiB.')
      const query = isSuperAdmin ? `?tenant_id=${encodeURIComponent(selectedTenantId)}` : ''
      return apiFetch<RemoteScriptTask>(`/api/v1/script-tasks${query}`, {
        method: 'POST',
        body: JSON.stringify({
          name,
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
        ? `Created “${task.name}”. Queued its first run for ${task.queued_endpoints} device${task.queued_endpoints === 1 ? '' : 's'}.`
        : `Created “${task.name}”. No devices match yet; the next scheduled check will evaluate the group again.`)
      setName('')
      setScript('')
      setExecutionAcknowledged(false)
      setSelectedTaskId(task.id)
      setSelectedRunId(task.created_run?.id ?? null)
      setSearchParams({}, { replace: true })
      await refreshTasks()
    },
  })
  const runMutation = useMutation({
    mutationFn: (taskId: string) => apiFetch<RemoteScriptRun & { queued_endpoints?: number }>(
      `/api/v1/script-tasks/${taskId}/run`,
      { method: 'POST' },
    ),
    onSuccess: async (run) => {
      setNotice(run.queued_endpoints === undefined
        ? `Run ${run.run_number} queued.`
        : `Queued runs for ${run.queued_endpoints} device${run.queued_endpoints === 1 ? '' : 's'}.`)
      await refreshTasks()
      setSelectedRunId(run.id)
    },
  })
  const enabledMutation = useMutation({
    mutationFn: ({ task, enabled }: { task: RemoteScriptTask; enabled: boolean }) =>
      apiFetch<RemoteScriptTask>(`/api/v1/script-tasks/${task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
      }),
    onSuccess: async (_task, variables) => {
      setNotice(variables.enabled ? 'Repeating task resumed.' : 'Repeating task paused.')
      await refreshTasks()
    },
  })
  const deleteMutation = useMutation({
    mutationFn: (taskId: string) => apiFetch<void>(`/api/v1/script-tasks/${taskId}`, { method: 'DELETE' }),
    onSuccess: async () => {
      setNotice('Script task and its run history deleted.')
      setDeletingTaskId(null)
      setSelectedTaskId(null)
      setSelectedRunId(null)
      await queryClient.invalidateQueries({ queryKey: ['remote-script-tasks'] })
    },
  })
  const cancelMutation = useMutation({
    mutationFn: (runId: string) => apiFetch<{ status: string }>(
      `/api/v1/script-tasks/runs/${runId}/cancel`,
      { method: 'POST' },
    ),
    onSuccess: async () => {
      setNotice('Stop requested. The device will stop the script at its next check.')
      await refreshTasks()
    },
  })

  const runsQuery = useQuery({
    queryKey: ['remote-script-runs', selectedTaskId],
    queryFn: () => apiFetch<RemoteScriptRun[]>(
      `/api/v1/script-tasks/${selectedTaskId}/runs?limit=50`,
    ),
    enabled: Boolean(canManage && selectedTaskId),
    refetchInterval: 5_000,
  })
  const selectedRun = (runsQuery.data ?? []).find((run) => run.id === selectedRunId)
    ?? runsQuery.data?.[0]
    ?? selectedTask?.latest_run
  const selectedRunIdValue = selectedRun?.id
  const selectedRunTaskId = selectedRun?.task_id
  const selectedRunStatus = selectedRun?.status
  const endpointById = useMemo(
    () => new Map((endpointsQuery.data ?? []).map((endpoint) => [endpoint.id, endpoint])),
    [endpointsQuery.data],
  )
  const outputQuery = useQuery({
    queryKey: ['remote-script-outputs', selectedRun?.id],
    queryFn: () => apiFetch<RemoteScriptOutput[]>(
      `/api/v1/script-tasks/${selectedRun?.task_id}/runs/${selectedRun?.id}/outputs`,
    ),
    enabled: Boolean(canManage && selectedRun),
    refetchInterval: selectedRun && ACTIVE_RUNS.has(selectedRun.status) ? 5_000 : false,
  })

  useEffect(() => {
    if (!selectedRunIdValue || !selectedRunTaskId || !ACTIVE_RUNS.has(selectedRunStatus ?? '')) return
    const outputKey = ['remote-script-outputs', selectedRunIdValue]
    const source = new EventSource(
      backendUrl(
        `/api/v1/script-tasks/${selectedRunTaskId}/runs/${selectedRunIdValue}/stream?after_sequence=0`,
      ),
      { withCredentials: true },
    )
    source.addEventListener('output', (rawEvent) => {
      const event = rawEvent as MessageEvent<string>
      const chunk = JSON.parse(event.data) as RemoteScriptOutput
      queryClient.setQueryData<RemoteScriptOutput[]>(outputKey, (current = []) => (
        current.some((item) => item.sequence === chunk.sequence)
          ? current
          : [...current, chunk].sort((left, right) => left.sequence - right.sequence)
      ))
    })
    source.addEventListener('status', (rawEvent) => {
      const event = rawEvent as MessageEvent<string>
      const run = JSON.parse(event.data) as RemoteScriptRun
      void queryClient.invalidateQueries({ queryKey: ['remote-script-runs', selectedTaskId] })
      void queryClient.invalidateQueries({ queryKey: ['remote-script-tasks'] })
      if (!ACTIVE_RUNS.has(run.status)) source.close()
    })
    source.onerror = () => setStreamMessage('Live output connection interrupted; reconnecting.')
    return () => source.close()
  }, [queryClient, selectedRunIdValue, selectedRunStatus, selectedRunTaskId, selectedTaskId])

  if (!canManage) {
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="Endpoint tasks" title="Scripts" description="Run trusted PowerShell or Python on an enrolled device." />
        <p className="panel-muted p-4 text-sm">Only a tenant administrator or Super Admin can create, run, or inspect device scripts.</p>
      </div>
    )
  }
  if (tasksQuery.isLoading || endpointsQuery.isLoading || groupsQuery.isLoading || (isSuperAdmin && tenantsQuery.isLoading)) return <LoadingCard />
  if (tasksQuery.error && !tasksQuery.data) return <ErrorCard message={tasksQuery.error.message} />
  if (endpointsQuery.error && !endpointsQuery.data) return <ErrorCard message={endpointsQuery.error.message} />
  if (groupsQuery.error && !groupsQuery.data) return <ErrorCard message={groupsQuery.error.message} />

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Endpoint tasks"
        title="Scripts"
        description="Run PowerShell or Python on a device or a live Smart Group, once or on a repeating schedule."
      />
      <section className="panel-muted border-l-4 border-[var(--copper)] p-4 text-sm leading-6" aria-label="Script execution warning">
        <h2 className="font-semibold text-slate-900">Scripts run as trusted device code</h2>
        <p className="mt-1">
          ChargePilot does not sandbox scripts. Windows runs them as the agent service account, normally LocalSystem with machine-wide access.
          macOS runs them as the signed-in user while the menu-bar app is open and reporting is active, or while the CLI is running. Review the code before you schedule it.
          Timeouts and stop requests terminate the detected process tree; scripts that deliberately detach child processes may continue running.
          Runs are limited to 10 minutes, captured output is capped at 256 KiB, and run history is kept for 30 days.
        </p>
      </section>
      {notice && <p className="panel-muted p-3 text-sm" role="status">{notice}</p>}
      {(tenantsQuery.error || tasksQuery.error || endpointsQuery.error || groupsQuery.error) && (
        <ErrorCard message={tenantsQuery.error?.message ?? tasksQuery.error?.message ?? endpointsQuery.error?.message ?? groupsQuery.error?.message ?? 'Could not load script task data.'} />
      )}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(20rem,0.82fr)_minmax(0,1.18fr)]">
        <section className="panel p-5 sm:p-6" aria-labelledby="script-editor-title">
          <div className="mb-5">
            <h2 id="script-editor-title" className="text-lg font-semibold text-slate-900">Create a script task</h2>
            <p className="mt-1 text-sm leading-5 text-slate-600">The task is encrypted at rest and sent only to its authorized targets.</p>
          </div>
          <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); createMutation.mutate() }}>
            {isSuperAdmin && (
              <label className="label" htmlFor="script-tenant">
                Workspace
                <select id="script-tenant" className="field" value={selectedTenantId} onChange={(event) => { setTenantId(event.target.value); setEndpointId(''); setGroupId('') }} required>
                  <option value="">Choose a workspace</option>
                  {(tenantsQuery.data ?? []).map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.name}</option>)}
                </select>
              </label>
            )}
            <label className="label" htmlFor="script-name">
              Task name
              <input id="script-name" className="field" value={name} maxLength={120} onChange={(event) => setName(event.target.value)} required />
            </label>
            <fieldset className="space-y-2">
              <legend className="label">Target</legend>
              <label className="flex items-start gap-2 text-sm">
                <input type="radio" name="script-target" checked={targetMode === 'endpoint'} onChange={() => setTargetMode('endpoint')} />
                <span><strong>One device</strong><small className="block text-slate-500">Run only on the selected endpoint.</small></span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input type="radio" name="script-target" checked={targetMode === 'group'} onChange={() => setTargetMode('group')} />
                <span><strong>Smart Group</strong><small className="block text-slate-500">Target current members; repeating tasks re-evaluate membership each interval.</small></span>
              </label>
            </fieldset>
            {targetMode === 'endpoint' ? (
              <>
                <label className="label" htmlFor="script-endpoint">
                  Device
                  <select id="script-endpoint" className="field" value={endpointId} onChange={(event) => setEndpointId(event.target.value)} required>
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
                {selectedEndpoint && !endpointReady && (
                  <p className="text-sm text-[var(--copper)]" role="status">Update this device to agent 0.1.10 or later to run scripts.</p>
                )}
                {endpoints.length === 0 && (
                  <p className="panel-muted p-3 text-sm">No enrolled Windows or macOS devices are available in this workspace.</p>
                )}
              </>
            ) : (
              <>
                <label className="label" htmlFor="script-group">
                  Smart Group
                  <select id="script-group" className="field" value={groupId} onChange={(event) => setGroupId(event.target.value)} required>
                    <option value="">Choose a Smart Group</option>
                    {groups.map((group) => (
                      <option key={group.id} value={group.id} disabled={group.script_eligible_count_capped}>
                        {group.name} · {group.script_eligible_count_capped ? 'more than 500 ready devices' : `${group.script_eligible_endpoint_count} ready devices`}
                      </option>
                    ))}
                  </select>
                </label>
                {selectedGroup && (
                  <div className="panel-muted space-y-1 p-3 text-sm">
                    <p>{selectedGroup.matching_endpoint_count} matching members · {selectedGroup.script_eligible_count_capped ? 'more than 500' : selectedGroup.script_eligible_endpoint_count} eligible for scripts.</p>
                    {selectedGroup.script_eligible_count_capped && <p className="text-[var(--copper)]">Narrow the group before creating a task; each run is limited to 500 devices.</p>}
                    {scheduleMode === 'once' && !groupReady && !selectedGroup.script_eligible_count_capped && <p className="text-[var(--copper)]">A one-time run needs at least one enabled, enrolled Windows or macOS agent at version 0.1.10 or later.</p>}
                    <Link className="text-[var(--leaf)] underline" to={`/smart-groups${isSuperAdmin ? `?tenant_id=${encodeURIComponent(selectedGroup.tenant_id)}` : ''}`}>Open Smart Groups</Link>
                  </div>
                )}
                {groups.length === 0 && <p className="panel-muted p-3 text-sm">Create a Smart Group before assigning a script to a group.</p>}
              </>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="label" htmlFor="script-language">
                Script language
                <select id="script-language" className="field" value={language} onChange={(event) => setLanguage(event.target.value as 'powershell' | 'python')}>
                  <option value="powershell">PowerShell</option>
                  <option value="python">Python 3</option>
                </select>
              </label>
              <label className="label" htmlFor="script-timeout">
                Time limit
                <select id="script-timeout" className="field" value={timeoutSeconds} onChange={(event) => setTimeoutSeconds(Number(event.target.value))}>
                  <option value={30}>30 seconds</option>
                  <option value={60}>1 minute</option>
                  <option value={300}>5 minutes</option>
                  <option value={600}>10 minutes</option>
                </select>
              </label>
            </div>
            <div className="label">
              <label htmlFor="script-code">Script</label>
              <textarea
                id="script-code"
                className="field min-h-56 font-mono text-sm leading-6"
                value={script}
                onChange={(event) => setScript(event.target.value)}
                maxLength={32 * 1024}
                spellCheck={false}
                autoComplete="off"
                required
              />
              <span className="text-xs font-normal text-slate-500">{new TextEncoder().encode(script).length.toLocaleString()} / 32,768 bytes</span>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="label" htmlFor="script-schedule">
                Schedule
                <select
                  id="script-schedule"
                  className="field"
                  value={scheduleMode}
                  onChange={(event) => setScheduleMode(event.target.value as 'once' | 'interval')}
                >
                  <option value="once">Run once now</option>
                  <option value="interval">Repeat</option>
                </select>
              </label>
              {scheduleMode === 'interval' && (
                <label className="label" htmlFor="script-interval">
                  Repeat every
                  <select id="script-interval" className="field" value={intervalMinutes} onChange={(event) => setIntervalMinutes(Number(event.target.value))}>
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
              <p className="text-xs leading-5 text-slate-500">
                The first run is queued now when targets match. Group membership is re-evaluated at every interval; a device must check in within 24 hours to claim its run.
              </p>
            )}
            <label className="flex items-start gap-3 rounded-md border border-[var(--line)] p-3 text-sm leading-5 text-slate-700">
              <input
                type="checkbox"
                className="mt-1 size-4 accent-[var(--leaf)]"
                checked={executionAcknowledged}
                onChange={(event) => setExecutionAcknowledged(event.target.checked)}
                required
              />
              <span>I reviewed this code and authorize it to run with {targetMode === 'group' ? 'each eligible group member’s' : 'the selected device agent’s'} permissions.</span>
            </label>
            {(createMutation.error || runMutation.error || enabledMutation.error || deleteMutation.error || cancelMutation.error) && (
              <ErrorCard message={
                createMutation.error?.message
                  ?? runMutation.error?.message
                  ?? enabledMutation.error?.message
                  ?? deleteMutation.error?.message
                  ?? cancelMutation.error?.message
                  ?? 'The script task action failed.'
              } />
            )}
            <button
              type="submit"
              className="btn-primary w-full"
              disabled={createMutation.isPending || !name.trim() || (targetMode === 'endpoint' ? !endpointReady : !selectedGroup || (scheduleMode === 'once' && !groupReady) || selectedGroup?.script_eligible_count_capped) || !script.trim() || !executionAcknowledged || (isSuperAdmin && !selectedTenantId)}
            >
              <TerminalSquare size={16} aria-hidden="true" />
              {createMutation.isPending ? 'Queueing task…' : targetMode === 'group' ? 'Create and queue for group' : 'Create and queue task'}
            </button>
          </form>
        </section>

        <section className="space-y-5" aria-label="Script tasks and run history">
          <div className="panel overflow-hidden">
            <div className="border-b border-[var(--line)] p-5">
              <h2 className="text-lg font-semibold text-slate-900">Script tasks</h2>
              <p className="mt-1 text-sm text-slate-600">Runs queued for offline devices expire after 24 hours.</p>
            </div>
            {(tasksQuery.data ?? []).length === 0
              ? <p className="p-6 text-sm text-slate-600">No script tasks yet. Create one for an enrolled device.</p>
              : <ul className="divide-y divide-[var(--line)]">
                {(tasksQuery.data ?? []).map((task) => (
                  <li key={task.id} className={`p-4 sm:p-5 ${selectedTaskId === task.id ? 'bg-[var(--surface-muted)]' : ''}`}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <button type="button" className="min-w-0 flex-1 text-left" onClick={() => { setSelectedTaskId(task.id); setSelectedRunId(task.latest_run?.id ?? null); setStreamMessage('') }}>
                        <span className="block truncate font-semibold text-slate-900">{task.name}</span>
                        <span className="mt-1 block text-sm text-slate-600">
                          {task.target_type === 'group'
                            ? `${task.group_name ?? 'Smart Group'} · ${task.script_eligible_count_capped ? '500+' : task.script_eligible_endpoint_count} eligible devices`
                            : `${task.endpoint_name ?? 'Removed device'} · ${task.platform ?? 'Unknown platform'}`}
                          {' · '}{task.language === 'python' ? 'Python 3' : 'PowerShell'} · {task.schedule_mode === 'interval' ? intervalLabel(task.interval_minutes) : 'One time'}
                        </span>
                        <span className={`mt-1 inline-flex text-xs font-medium capitalize ${statusStyle(task.latest_run?.status ?? 'queued')}`}>
                          Latest run: {statusLabel(task.latest_run?.status ?? 'queued')}
                        </span>
                      </button>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={runMutation.isPending || (task.target_type === 'endpoint' && ACTIVE_RUNS.has(task.latest_run?.status ?? '')) || (task.target_type === 'group' && task.script_eligible_endpoint_count === 0)}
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
                    <p className="mt-2 text-xs text-slate-500">
                      {task.schedule_mode === 'interval'
                        ? task.enabled ? `Next run: ${dateLabel(task.next_run_at)}` : 'Repeating schedule is paused.'
                        : `Created ${dateLabel(task.created_at)}`}
                    </p>
                    {task.schedule_error && <p className="mt-2 text-sm text-[var(--copper)]">{task.schedule_error}</p>}
                    {deletingTaskId === task.id && (
                      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-[var(--line)] p-3 text-sm">
                        <span className="mr-auto">Delete this task and its run history?</span>
                        <button type="button" className="btn-secondary" onClick={() => setDeletingTaskId(null)}>Keep task</button>
                        <button type="button" className="btn-primary" disabled={deleteMutation.isPending} onClick={() => deleteMutation.mutate(task.id)}>
                          {deleteMutation.isPending ? 'Deleting…' : 'Delete task'}
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>}
          </div>

          {selectedTask && (
            <div className="panel overflow-hidden">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--line)] p-5">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">Runs · {selectedTask.name}</h2>
                  <p className="mt-1 text-sm text-slate-600">Each run keeps its own status and captured output.</p>
                </div>
                <button type="button" className="btn-secondary" onClick={() => { void runsQuery.refetch(); void outputQuery.refetch() }}>
                  <RotateCw size={14} aria-hidden="true" />Refresh
                </button>
              </div>
              {runsQuery.error && <div className="p-4"><ErrorCard message={runsQuery.error.message} /></div>}
              {(runsQuery.data ?? []).length === 0
                ? <p className="p-5 text-sm text-slate-600">No runs have been recorded.</p>
                : <div className="grid lg:grid-cols-[minmax(12rem,0.7fr)_minmax(0,1.3fr)]">
                  <ul className="divide-y divide-[var(--line)] border-b border-[var(--line)] lg:border-b-0 lg:border-r">
                    {(runsQuery.data ?? []).map((run) => (
                      <li key={run.id}>
                        <button type="button" className={`w-full p-4 text-left ${selectedRun?.id === run.id ? 'bg-[var(--surface-muted)]' : ''}`} onClick={() => { setSelectedRunId(run.id); setStreamMessage('') }}>
                          <span className="flex items-center justify-between gap-2 font-medium text-slate-900">
                            Run {run.run_number}
                            <span className={`text-xs capitalize ${statusStyle(run.status)}`}>{statusLabel(run.status)}</span>
                          </span>
                          <span className="mt-1 block text-xs text-slate-500">
                            {endpointById.get(run.endpoint_id)?.display_name ?? endpointById.get(run.endpoint_id)?.hostname ?? `Device ${run.endpoint_id.slice(0, 8)}`} · {dateLabel(run.created_at)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  {selectedRun && (
                    <div className="min-w-0 p-4 sm:p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-sm text-slate-700">
                          <Clock3 size={15} aria-hidden="true" />
                          <span className="capitalize">{statusLabel(selectedRun.status)}</span>
                          {selectedRun.exit_code !== null && <span>· exit {selectedRun.exit_code}</span>}
                        </div>
                        {ACTIVE_RUNS.has(selectedRun.status) && (
                          <button type="button" className="btn-secondary" disabled={cancelMutation.isPending} onClick={() => cancelMutation.mutate(selectedRun.id)}>
                            <CircleStop size={14} aria-hidden="true" />Stop run
                          </button>
                        )}
                      </div>
                      {selectedRun.error && <p className="mt-3 text-sm text-[var(--copper)]">{selectedRun.error}</p>}
                      {streamMessage && <p className="mt-2 text-xs text-slate-500" role="status">{streamMessage}</p>}
                      {outputQuery.error && <div className="mt-3"><ErrorCard message={outputQuery.error.message} /></div>}
                      <pre className="mt-3 max-h-[28rem] min-h-36 overflow-auto rounded-md bg-slate-950 p-4 text-xs leading-5 text-slate-100" aria-label="Script output">
                        {(outputQuery.data ?? []).length
                          ? (outputQuery.data ?? []).map((chunk) => (
                            <span key={chunk.sequence} className={chunk.stream === 'stderr' ? 'text-rose-300' : ''}>
                              {chunk.stream === 'stderr' ? '[stderr] ' : ''}{chunk.content}
                            </span>
                          ))
                          : <span className="text-slate-400">{ACTIVE_RUNS.has(selectedRun.status) ? 'Waiting for device output…' : 'This run produced no output.'}</span>}
                      </pre>
                      <p className="mt-2 text-xs text-slate-500">
                        {selectedRun.output_bytes.toLocaleString()} / 262,144 output bytes
                      </p>
                    </div>
                  )}
                </div>}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
