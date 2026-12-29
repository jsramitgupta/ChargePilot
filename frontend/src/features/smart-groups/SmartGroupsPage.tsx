import { useEffect, useMemo, useState } from 'react'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router-dom'

import { apiFetch } from '../../shared/api'
import { ENDPOINTS_REFRESH_INTERVAL } from '../../shared/lib'
import { ErrorCard, LoadingCard, PageHeader } from '../../shared/components'
import { useSession } from '../../shared/hooks'
import {
  type Endpoint,
  type SmartGroup,
  type SmartGroupCriteria,
  type SmartGroupPreview,
  type SmartGroupTenant,
  type SensorFilter,
  type SensorScriptCatalogItem,
  type SensorValueType,
} from '../../shared/types'

const PLATFORMS = [
  { value: 'windows', label: 'Windows' },
  { value: 'macos', label: 'macOS' },
  { value: 'android', label: 'Android' },
  { value: 'ios', label: 'iOS' },
] as const

const DEVICE_CLASSES = [
  { value: 'laptop', label: 'Laptop' },
  { value: 'desktop', label: 'Desktop' },
  { value: 'phone', label: 'Phone' },
  { value: 'tablet', label: 'Tablet' },
] as const

type Platform = typeof PLATFORMS[number]['value']
type DeviceClass = typeof DEVICE_CLASSES[number]['value']
type VersionOperator = NonNullable<SmartGroupCriteria['os_version_operator']>
type SensorFilterDraft = Pick<SensorFilter, 'sensor_key' | 'operator'> & { value: string }

function operatorsForSensor(type: SensorValueType): SensorFilter['operator'][] {
  if (type === 'string') return ['eq', 'contains']
  if (type === 'integer') return ['eq', 'gt', 'gte', 'lt', 'lte']
  if (type === 'datetime') return ['eq', 'before', 'after']
  return ['eq']
}

function parseSensorFilter(
  draft: SensorFilterDraft,
  catalog: SensorScriptCatalogItem[],
): SensorFilter | null {
  const definition = catalog.find((sensor) => sensor.sensor_key === draft.sensor_key)
  if (!definition || !operatorsForSensor(definition.value_type).includes(draft.operator)) return null
  if (definition.value_type === 'integer') {
    const value = draft.value.trim()
    if (!/^[+-]?\d+$/.test(value)) return null
    const integer = BigInt(value)
    if (integer < -9223372036854775808n || integer > 9223372036854775807n) return null
    return { sensor_key: draft.sensor_key, operator: draft.operator, value: integer.toString() }
  }
  if (definition.value_type === 'boolean') {
    return draft.value === 'true' || draft.value === 'false'
      ? { sensor_key: draft.sensor_key, operator: draft.operator, value: draft.value === 'true' }
      : null
  }
  if (definition.value_type === 'datetime') {
    const isoDateTime = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)?$/
    if (!isoDateTime.test(draft.value) || Number.isNaN(Date.parse(draft.value))) return null
  }
  return { sensor_key: draft.sensor_key, operator: draft.operator, value: draft.value }
}

function platformLabel(platform: Platform) {
  return PLATFORMS.find((item) => item.value === platform)?.label ?? platform
}

function classLabel(deviceClass: string | null) {
  return deviceClass ? deviceClass[0].toUpperCase() + deviceClass.slice(1) : 'Type unknown'
}

function endpointLabel(endpoint: Endpoint) {
  return endpoint.display_name || endpoint.hostname
}

export function SmartGroupsPage() {
  const { data: user } = useSession()
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const presetEndpointId = searchParams.get('endpoint_id') ?? ''
  const presetTenantId = searchParams.get('tenant_id') ?? ''
  const isSuperAdmin = user?.role === 'super_admin'
  const canManage = isSuperAdmin || user?.role === 'tenant_admin' || user?.role === 'manager'
  const [tenantId, setTenantId] = useState(presetTenantId || user?.tenant_id || '')
  const [name, setName] = useState('')
  const [nameEdited, setNameEdited] = useState(false)
  const [platforms, setPlatforms] = useState<Platform[]>(PLATFORMS.map(({ value }) => value))
  const [platformsEdited, setPlatformsEdited] = useState(false)
  const [deviceClasses, setDeviceClasses] = useState<DeviceClass[]>([])
  const [includedEndpointIds, setIncludedEndpointIds] = useState<string[]>(
    () => presetEndpointId ? [presetEndpointId] : [],
  )
  const [excludedEndpointIds, setExcludedEndpointIds] = useState<string[]>([])
  const [nameContains, setNameContains] = useState('')
  const [osVersion, setOsVersion] = useState('')
  const [osVersionOperator, setOsVersionOperator] = useState<VersionOperator>('eq')
  const [batteryMin, setBatteryMin] = useState('')
  const [batteryMax, setBatteryMax] = useState('')
  const [charging, setCharging] = useState<'any' | 'charging' | 'not_charging'>('any')
  const [sensorFilterDrafts, setSensorFilterDrafts] = useState<SensorFilterDraft[]>([])
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null)
  const [deletingGroupId, setDeletingGroupId] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState('')
  const [previewCriteria, setPreviewCriteria] = useState<SmartGroupCriteria>({
    platforms: PLATFORMS.map(({ value }) => value),
    device_classes: [],
    endpoint_ids: presetEndpointId ? [presetEndpointId] : null,
    excluded_endpoint_ids: [],
    name_contains: null,
    os_version: null,
    os_version_operator: 'eq',
    battery_min: null,
    battery_max: null,
    charging: null,
    sensor_filters: [],
  })

  const tenantsQuery = useQuery({
    queryKey: ['smart-group-tenants'],
    queryFn: () => apiFetch<SmartGroupTenant[]>('/api/v1/smart-groups/tenants'),
    enabled: Boolean(isSuperAdmin),
  })
  const selectedTenantId = tenantId || user?.tenant_id || tenantsQuery.data?.[0]?.id || ''
  const tenantQuery = isSuperAdmin ? `?tenant_id=${encodeURIComponent(selectedTenantId)}` : ''

  const groupsQuery = useQuery({
    queryKey: ['smart-groups'],
    queryFn: () => apiFetch<SmartGroup[]>('/api/v1/smart-groups'),
    refetchInterval: 15_000,
  })
  const endpointsQuery = useQuery({
    queryKey: ['smart-group-endpoints'],
    queryFn: () => apiFetch<Endpoint[]>('/api/v1/endpoints'),
    refetchInterval: ENDPOINTS_REFRESH_INTERVAL,
  })
  const sensorCatalogQuery = useQuery({
    queryKey: ['sensor-script-catalog', selectedTenantId],
    queryFn: () => apiFetch<SensorScriptCatalogItem[]>(`/api/v1/sensor-scripts/catalog${tenantQuery}`),
    enabled: Boolean(canManage && (!isSuperAdmin || selectedTenantId)),
  })

  const endpoints = useMemo(() => (endpointsQuery.data ?? []).filter((endpoint) => (
    endpoint.enabled
      && endpoint.credential_enrolled
      && (!isSuperAdmin || !selectedTenantId || endpoint.tenant_id === selectedTenantId)
  )), [endpointsQuery.data, isSuperAdmin, selectedTenantId])
  const presetEndpoint = endpoints.find((endpoint) => endpoint.id === presetEndpointId)
  const presetPlatform = presetEndpoint?.platform
  const effectiveName = nameEdited
    ? name
    : name || (presetEndpoint ? `Group for ${endpointLabel(presetEndpoint)}` : '')

  const criteria: SmartGroupCriteria = {
    platforms: !platformsEdited && presetPlatform ? [presetPlatform] : platforms,
    device_classes: deviceClasses,
    endpoint_ids: includedEndpointIds.length ? includedEndpointIds : null,
    excluded_endpoint_ids: excludedEndpointIds,
    name_contains: nameContains.trim() || null,
    os_version: osVersion.trim() || null,
    os_version_operator: osVersion.trim() ? osVersionOperator : 'eq',
    battery_min: batteryMin === '' ? null : Number(batteryMin),
    battery_max: batteryMax === '' ? null : Number(batteryMax),
    charging: charging === 'any' ? null : charging === 'charging',
    sensor_filters: sensorFilterDrafts
      .map((draft) => parseSensorFilter(draft, sensorCatalogQuery.data ?? []))
      .filter((filter): filter is SensorFilter => filter !== null),
  }
  const criteriaSnapshot = JSON.stringify(criteria)

  useEffect(() => {
    const nextCriteria = JSON.parse(criteriaSnapshot) as SmartGroupCriteria
    const timer = window.setTimeout(() => setPreviewCriteria(nextCriteria), 300)
    return () => window.clearTimeout(timer)
  }, [criteriaSnapshot])

  const previewQuery = useQuery({
    queryKey: ['smart-group-preview', selectedTenantId, previewCriteria],
    queryFn: () => apiFetch<SmartGroupPreview>(
      `/api/v1/smart-groups/preview${tenantQuery}`,
      { method: 'POST', body: JSON.stringify({ criteria: previewCriteria }) },
    ),
    enabled: Boolean(canManage && (!isSuperAdmin || selectedTenantId)),
    refetchInterval: 15_000,
  })

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!effectiveName.trim()) throw new Error('Enter a group name.')
      if (criteria.platforms.length === 0) throw new Error('Choose at least one operating system.')
      const payload = { name: effectiveName.trim(), criteria }
      const basePath = '/api/v1/smart-groups'
      if (editingGroupId) {
        return apiFetch<SmartGroup>(`${basePath}/${editingGroupId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        })
      }
      return apiFetch<SmartGroup>(`${basePath}${tenantQuery}`, {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    },
    onMutate: () => setStatusMessage(''),
    onSuccess: async (group) => {
      setStatusMessage(`Saved “${group.name}”. Membership updates as devices report.`)
      await queryClient.invalidateQueries({ queryKey: ['smart-groups'] })
      setEditingGroupId(null)
      resetEditor()
      setSearchParams({}, { replace: true })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (groupId: string) => apiFetch<void>(`/api/v1/smart-groups/${groupId}`, {
      method: 'DELETE',
    }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['smart-groups'] })
      setDeletingGroupId(null)
      if (editingGroupId === deletingGroupId) resetEditor()
    },
  })

  function resetEditor() {
    setEditingGroupId(null)
    setName('')
    setNameEdited(false)
    setPlatforms(PLATFORMS.map(({ value }) => value))
    setPlatformsEdited(false)
    setDeviceClasses([])
    setIncludedEndpointIds([])
    setExcludedEndpointIds([])
    setNameContains('')
    setOsVersion('')
    setOsVersionOperator('eq')
    setBatteryMin('')
    setBatteryMax('')
    setCharging('any')
    setSensorFilterDrafts([])
  }

  function editGroup(group: SmartGroup) {
    setEditingGroupId(group.id)
    setTenantId(group.tenant_id)
    setName(group.name)
    setNameEdited(true)
    setPlatforms(group.criteria.platforms)
    setPlatformsEdited(true)
    setDeviceClasses(group.criteria.device_classes ?? [])
    setIncludedEndpointIds(group.criteria.endpoint_ids ?? [])
    setExcludedEndpointIds(group.criteria.excluded_endpoint_ids ?? [])
    setNameContains(group.criteria.name_contains ?? '')
    setOsVersion(group.criteria.os_version ?? '')
    setOsVersionOperator(group.criteria.os_version_operator ?? 'eq')
    setBatteryMin(group.criteria.battery_min == null ? '' : String(group.criteria.battery_min))
    setBatteryMax(group.criteria.battery_max == null ? '' : String(group.criteria.battery_max))
    setCharging(group.criteria.charging == null ? 'any' : group.criteria.charging ? 'charging' : 'not_charging')
    setSensorFilterDrafts((group.criteria.sensor_filters ?? []).map((filter) => ({
      sensor_key: filter.sensor_key,
      operator: filter.operator,
      value: String(filter.value),
    })))
    window.scrollTo({
      top: 0,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    })
  }

  function togglePlatform(platform: Platform) {
    setPlatforms((current) => {
      const selected = !platformsEdited && presetPlatform ? [presetPlatform] : current
      return selected.includes(platform)
        ? selected.filter((value) => value !== platform)
        : [...selected, platform]
    })
    setPlatformsEdited(true)
  }

  function toggleDeviceClass(deviceClass: DeviceClass) {
    setDeviceClasses((current) => current.includes(deviceClass)
      ? current.filter((value) => value !== deviceClass)
      : [...current, deviceClass])
  }

  function toggleIncludedEndpoint(endpointId: string) {
    setIncludedEndpointIds((current) => current.includes(endpointId)
      ? current.filter((value) => value !== endpointId)
      : [...current, endpointId])
    setExcludedEndpointIds((current) => current.filter((value) => value !== endpointId))
  }

  function toggleExcludedEndpoint(endpointId: string) {
    setExcludedEndpointIds((current) => current.includes(endpointId)
      ? current.filter((value) => value !== endpointId)
      : [...current, endpointId])
    setIncludedEndpointIds((current) => current.filter((value) => value !== endpointId))
  }

  function addSensorFilter() {
    const usedKeys = new Set(sensorFilterDrafts.map(({ sensor_key }) => sensor_key))
    const sensor = (sensorCatalogQuery.data ?? []).find(({ sensor_key }) => !usedKeys.has(sensor_key))
    if (!sensor) return
    setSensorFilterDrafts((current) => [
      ...current,
      { sensor_key: sensor.sensor_key, operator: 'eq', value: '' },
    ])
  }

  function updateSensorFilter(index: number, update: Partial<SensorFilterDraft>) {
    setSensorFilterDrafts((current) => current.map((filter, filterIndex) => (
      filterIndex === index ? { ...filter, ...update } : filter
    )))
  }

  const hasInvalidSensorFilters = sensorFilterDrafts.some(
    (filter) => parseSensorFilter(filter, sensorCatalogQuery.data ?? []) === null,
  )

  if (groupsQuery.isLoading || endpointsQuery.isLoading) return <LoadingCard />
  if (groupsQuery.error && !groupsQuery.data) return <ErrorCard message={groupsQuery.error.message} />
  if (endpointsQuery.error && !endpointsQuery.data) return <ErrorCard message={endpointsQuery.error.message} />

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Device targeting"
        title="Smart Groups"
        description="Build a live device audience from reported characteristics, then target it with scripts."
      />
      <p className="panel-muted p-4 text-sm leading-6">
        Rules apply to enabled, enrolled devices in this workspace, including offline members. Each saved filter combines with the others; devices may match any selected platform or type. OS version rules require an updated agent to report the version.
      </p>
      {statusMessage && <p className="panel-muted p-3 text-sm" role="status">{statusMessage}</p>}
      {!canManage && (
        <p className="panel-muted p-4 text-sm">You can review Smart Groups. Ask a workspace manager to create or change a group.</p>
      )}
      {(tenantsQuery.error || groupsQuery.error || endpointsQuery.error || sensorCatalogQuery.error || previewQuery.error) && (
        <ErrorCard message={
          tenantsQuery.error?.message
            ?? groupsQuery.error?.message
            ?? endpointsQuery.error?.message
            ?? sensorCatalogQuery.error?.message
            ?? previewQuery.error?.message
            ?? 'Could not load Smart Group data.'
        } />
      )}
      {presetEndpointId && endpointsQuery.data && !presetEndpoint && (
        <ErrorCard message="The selected device is unavailable. Choose an enabled, enrolled device in this workspace." />
      )}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(20rem,0.82fr)_minmax(0,1.18fr)]">
        {canManage && (
          <section className="panel p-5 sm:p-6" aria-labelledby="group-editor-title">
            <div className="mb-5">
              <h2 id="group-editor-title" className="text-lg font-semibold text-slate-900">
                {editingGroupId ? 'Edit Smart Group' : 'Define a device group'}
              </h2>
              <p className="mt-1 text-sm leading-5 text-slate-600">
                {presetEndpoint ? `Start with ${endpointLabel(presetEndpoint)} and adjust its rules.` : 'Combine device characteristics to keep membership current.'}
              </p>
            </div>
            <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); saveMutation.mutate() }}>
              {isSuperAdmin && (
                <label className="label" htmlFor="group-tenant">
                  Workspace
                  <select
                    id="group-tenant"
                    className="field"
                    value={selectedTenantId}
                    onChange={(event) => {
                      setTenantId(event.target.value)
                      setIncludedEndpointIds([])
                      setExcludedEndpointIds([])
                      setSensorFilterDrafts([])
                    }}
                    required
                    disabled={Boolean(editingGroupId)}
                  >
                    <option value="">Choose a workspace</option>
                    {(tenantsQuery.data ?? []).map((tenant) => (
                      <option key={tenant.id} value={tenant.id}>{tenant.name}</option>
                    ))}
                  </select>
                </label>
              )}
              <label className="label" htmlFor="group-name">
                Group name
                <input
                  id="group-name"
                  className="field"
                  value={effectiveName}
                  onChange={(event) => {
                    setName(event.target.value)
                    setNameEdited(true)
                  }}
                  maxLength={120}
                  required
                  placeholder="Field laptops"
                />
              </label>

              <fieldset className="space-y-2">
                <legend className="label">Operating system</legend>
                <div className="grid grid-cols-2 gap-2">
                  {PLATFORMS.map(({ value, label }) => (
                    <label key={value} className="flex items-center gap-2 rounded-lg border border-[var(--line)] px-3 py-2 text-sm">
                      <input
                        type="checkbox"
                        checked={criteria.platforms.includes(value)}
                        onChange={() => togglePlatform(value)}
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>

              <fieldset className="space-y-2">
                <legend className="label">Device type <span className="font-normal text-slate-500">— any if none selected</span></legend>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {DEVICE_CLASSES.map(({ value, label }) => (
                    <label key={value} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={deviceClasses.includes(value)}
                        onChange={() => toggleDeviceClass(value)}
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>

              <div className="grid gap-3 sm:grid-cols-[minmax(8rem,0.7fr)_minmax(0,1fr)]">
                <label className="label" htmlFor="group-os-version-operator">
                  OS version
                  <select
                    id="group-os-version-operator"
                    className="field"
                    value={osVersionOperator}
                    onChange={(event) => setOsVersionOperator(event.target.value as VersionOperator)}
                  >
                    <option value="eq">Is</option>
                    <option value="gte">At least</option>
                    <option value="lte">At most</option>
                  </select>
                </label>
                <label className="label" htmlFor="group-os-version-value">
                  <span className="invisible">Version</span>
                  <input
                    id="group-os-version-value"
                    className="field"
                    value={osVersion}
                    onChange={(event) => setOsVersion(event.target.value)}
                    maxLength={64}
                    inputMode="decimal"
                    placeholder="For example, 15.6.1"
                  />
                </label>
              </div>
              <p className="-mt-2 text-xs leading-5 text-slate-500">Use numeric versions such as 10.0.26100 or 15.6.1.</p>

              <label className="label" htmlFor="group-name-contains">
                Device name contains
                <input
                  id="group-name-contains"
                  className="field"
                  value={nameContains}
                  onChange={(event) => setNameContains(event.target.value)}
                  maxLength={80}
                  placeholder="Optional"
                />
              </label>

              <fieldset className="space-y-3 rounded-lg border border-[var(--line)] p-3">
                <legend className="px-1 text-sm font-semibold">Battery level</legend>
                <div className="grid grid-cols-2 gap-3">
                  <label className="label" htmlFor="group-battery-min">
                    At least
                    <input
                      id="group-battery-min"
                      className="field"
                      inputMode="numeric"
                      type="number"
                      min={0}
                      max={100}
                      value={batteryMin}
                      onChange={(event) => setBatteryMin(event.target.value)}
                      placeholder="Any"
                    />
                  </label>
                  <label className="label" htmlFor="group-battery-max">
                    At most
                    <input
                      id="group-battery-max"
                      className="field"
                      inputMode="numeric"
                      type="number"
                      min={0}
                      max={100}
                      value={batteryMax}
                      onChange={(event) => setBatteryMax(event.target.value)}
                      placeholder="Any"
                    />
                  </label>
                </div>
                <label className="label" htmlFor="group-charging">
                  Power state
                  <select
                    id="group-charging"
                    className="field"
                    value={charging}
                    onChange={(event) => setCharging(event.target.value as typeof charging)}
                  >
                    <option value="any">Any</option>
                    <option value="charging">Charging</option>
                    <option value="not_charging">Not charging</option>
                  </select>
                </label>
              </fieldset>

              <fieldset className="space-y-3 rounded-lg border border-[var(--line)] p-3">
                <legend className="px-1 text-sm font-semibold">Sensor values</legend>
                <p className="text-xs leading-5 text-[var(--muted)]">Only recent successful values match. Repeating sensors stay fresh for twice their interval; one-time results are fresh for 24 hours.</p>
                {sensorFilterDrafts.map((filter, index) => {
                  const definition = sensorCatalogQuery.data?.find((sensor) => sensor.sensor_key === filter.sensor_key)
                  const operatorOptions: SensorFilter['operator'][] = definition
                    ? operatorsForSensor(definition.value_type)
                    : ['eq']
                  const keysUsedElsewhere = new Set(
                    sensorFilterDrafts
                      .filter((_item, filterIndex) => filterIndex !== index)
                      .map((item) => item.sensor_key),
                  )
                  return (
                    <div key={`${filter.sensor_key}-${index}`} className="grid gap-2 rounded-md border border-[var(--line)] p-3 sm:grid-cols-[minmax(0,1fr)_minmax(7rem,0.7fr)_minmax(0,1fr)_auto]">
                      <label className="label" htmlFor={`sensor-filter-key-${index}`}>
                        Sensor
                        <select
                          id={`sensor-filter-key-${index}`}
                          className="field"
                          value={filter.sensor_key}
                          onChange={(event) => {
                            const next = sensorCatalogQuery.data?.find((sensor) => sensor.sensor_key === event.target.value)
                            updateSensorFilter(index, {
                              sensor_key: event.target.value,
                              operator: 'eq',
                              value: next?.value_type === 'boolean' ? 'true' : '',
                            })
                          }}
                        >
                          {(sensorCatalogQuery.data ?? []).map((sensor) => (
                            <option key={sensor.sensor_key} value={sensor.sensor_key} disabled={keysUsedElsewhere.has(sensor.sensor_key)}>
                              {sensor.name} · {sensor.value_type}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="label" htmlFor={`sensor-filter-operator-${index}`}>
                        Comparison
                        <select
                          id={`sensor-filter-operator-${index}`}
                          className="field"
                          value={filter.operator}
                          onChange={(event) => updateSensorFilter(index, { operator: event.target.value as SensorFilter['operator'] })}
                        >
                          {operatorOptions.map((operator) => (
                            <option key={operator} value={operator}>
                              {{ eq: 'Is', contains: 'Contains', gt: 'Greater than', gte: 'At least', lt: 'Less than', lte: 'At most', before: 'Before', after: 'After' }[operator]}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="label" htmlFor={`sensor-filter-value-${index}`}>
                        Value
                        {definition?.value_type === 'boolean' ? (
                          <select
                            id={`sensor-filter-value-${index}`}
                            className="field"
                            value={filter.value}
                            onChange={(event) => updateSensorFilter(index, { value: event.target.value })}
                          >
                            <option value="true">True</option>
                            <option value="false">False</option>
                          </select>
                        ) : (
                          <input
                            id={`sensor-filter-value-${index}`}
                            className="field"
                            type="text"
                            inputMode={definition?.value_type === 'integer' ? 'decimal' : undefined}
                            value={filter.value}
                            onChange={(event) => updateSensorFilter(index, { value: event.target.value })}
                            maxLength={definition?.value_type === 'integer' ? 20 : 512}
                            pattern={definition?.value_type === 'integer' ? '[+-]?[0-9]+' : undefined}
                            placeholder={definition?.value_type === 'datetime' ? '2026-12-31T15:00:00Z' : 'Enter a value'}
                            required
                          />
                        )}
                      </label>
                      <button
                        type="button"
                        className="btn-secondary self-end"
                        aria-label={`Remove ${definition?.name ?? filter.sensor_key} filter`}
                        onClick={() => setSensorFilterDrafts((current) => current.filter((_item, filterIndex) => filterIndex !== index))}
                      >
                        Remove
                      </button>
                    </div>
                  )
                })}
                {sensorFilterDrafts.length === 0 && <p className="text-xs text-[var(--muted)]">No sensor filter. Create one or more Sensor Scripts to use collected attributes here.</p>}
                {hasInvalidSensorFilters && <p className="text-xs text-[var(--copper)]" role="status">Complete each sensor value with the correct type before saving.</p>}
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={!sensorCatalogQuery.data?.length || sensorFilterDrafts.length >= 10 || sensorFilterDrafts.length >= sensorCatalogQuery.data.length}
                  onClick={addSensorFilter}
                >
                  Add sensor filter
                </button>
              </fieldset>

              <details className="rounded-lg border border-[var(--line)]">
                <summary className="cursor-pointer px-3 py-3 text-sm font-semibold">Include or exclude specific devices</summary>
                <div className="grid gap-4 border-t border-[var(--line)] p-3 sm:grid-cols-2">
                  <fieldset className="space-y-2">
                    <legend className="text-sm font-medium">Include only these devices</legend>
                    <p className="text-xs text-slate-500">Leave empty to include every device matching the rules.</p>
                    <div className="max-h-48 space-y-1 overflow-y-auto">
                      {endpoints.map((endpoint) => (
                        <label key={`include-${endpoint.id}`} className="flex items-center gap-2 text-xs">
                          <input
                            type="checkbox"
                            checked={includedEndpointIds.includes(endpoint.id)}
                            onChange={() => toggleIncludedEndpoint(endpoint.id)}
                          />
                          <span className="min-w-0 truncate">{endpointLabel(endpoint)}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <fieldset className="space-y-2">
                    <legend className="text-sm font-medium">Exclude devices</legend>
                    <p className="text-xs text-slate-500">Excluded devices never match, even when their details fit.</p>
                    <div className="max-h-48 space-y-1 overflow-y-auto">
                      {endpoints.map((endpoint) => (
                        <label key={`exclude-${endpoint.id}`} className="flex items-center gap-2 text-xs">
                          <input
                            type="checkbox"
                            checked={excludedEndpointIds.includes(endpoint.id)}
                            onChange={() => toggleExcludedEndpoint(endpoint.id)}
                          />
                          <span className="min-w-0 truncate">{endpointLabel(endpoint)}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                </div>
              </details>

              {saveMutation.error && <ErrorCard message={saveMutation.error.message} />}
              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={saveMutation.isPending || !effectiveName.trim() || criteria.platforms.length === 0 || hasInvalidSensorFilters || (isSuperAdmin && !selectedTenantId)}
                >
                  {saveMutation.isPending ? 'Saving…' : editingGroupId ? 'Save changes' : 'Create group'}
                </button>
                {editingGroupId && <button type="button" className="btn-secondary" onClick={resetEditor}>Cancel</button>}
              </div>
            </form>
          </section>
        )}

        <div className="space-y-5">
          <section className="panel overflow-hidden" aria-labelledby="group-preview-title">
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--line)] px-5 py-4">
              <div>
                <h2 id="group-preview-title" className="text-lg font-semibold text-slate-900">Membership preview</h2>
                <p className="mt-1 text-sm text-slate-600">The server evaluates the same rules used for script delivery.</p>
              </div>
              {previewQuery.data && (
                <div className="flex gap-5 text-sm">
                  <p><strong className="block text-lg text-[var(--ink)]">{previewQuery.data.matching_endpoint_count}</strong><span className="text-xs text-[var(--muted)]">members</span></p>
                  <p><strong className="block text-lg text-[var(--leaf)]">{previewQuery.data.script_eligible_count_capped ? '500+' : previewQuery.data.script_eligible_endpoint_count}</strong><span className="text-xs text-[var(--muted)]">script-ready</span></p>
                </div>
              )}
            </div>
            {previewQuery.isFetching && !previewQuery.data && <p className="p-5 text-sm text-slate-500">Checking device membership…</p>}
            {previewQuery.data?.members_missing_os_version ? (
              <p className="border-b border-[var(--line)] bg-[var(--warning-surface)] px-5 py-3 text-xs leading-5 text-[var(--warning-ink)]">
                {previewQuery.data.members_missing_os_version} device{previewQuery.data.members_missing_os_version === 1 ? ' has' : 's have'} no OS version yet. Update its agent and wait for a report before using an OS version rule.
              </p>
            ) : null}
            {previewQuery.data?.members_missing_sensor_values ? (
              <p className="border-b border-[var(--line)] bg-[var(--warning-surface)] px-5 py-3 text-xs leading-5 text-[var(--warning-ink)]">
                {previewQuery.data.members_missing_sensor_values} otherwise-matching device{previewQuery.data.members_missing_sensor_values === 1 ? ' is' : 's are'} missing at least one fresh sensor value and will not match these rules.
              </p>
            ) : null}
            {previewQuery.error && <div className="p-5"><ErrorCard message={previewQuery.error.message} /></div>}
            {previewQuery.data && previewQuery.data.matching_endpoints.length === 0 ? (
              <p className="p-6 text-sm text-slate-600">No enrolled devices match yet. Adjust the rules or include a specific device.</p>
            ) : previewQuery.data && (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[38rem] text-left text-sm">
                    <thead className="bg-[var(--surface-muted)] text-xs text-[var(--muted)]">
                      <tr>
                        <th className="px-5 py-3 font-medium">Device</th>
                        <th className="px-3 py-3 font-medium">Operating system</th>
                        <th className="px-3 py-3 font-medium">OS version</th>
                        <th className="px-3 py-3 font-medium">Connection</th>
                        <th className="px-5 py-3 text-right font-medium">Scripts</th>
                      </tr>
                    </thead>
                    <tbody>
                      {previewQuery.data.matching_endpoints.map((endpoint) => (
                        <tr key={endpoint.id} className="border-t border-[var(--line)]">
                          <td className="px-5 py-3">
                            <span className="block max-w-56 truncate font-medium text-[var(--ink)]">{endpoint.name}</span>
                            <span className="text-xs text-[var(--muted)]">{classLabel(endpoint.device_class)}</span>
                          </td>
                          <td className="px-3 py-3 text-[var(--ink)]">{platformLabel(endpoint.platform)}</td>
                          <td className="px-3 py-3 text-[var(--ink)]">{endpoint.os_version ?? 'Not reported'}</td>
                          <td className="px-3 py-3 capitalize text-[var(--ink)]">{endpoint.status}</td>
                          <td className="px-5 py-3 text-right">
                            <span className={endpoint.script_eligible ? 'text-[var(--success-ink)]' : 'text-[var(--muted)]'}>
                              {endpoint.script_eligible ? 'Ready' : 'Not eligible'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {previewQuery.data.matching_endpoints_truncated && (
                  <p className="border-t border-[var(--line)] px-5 py-3 text-xs text-[var(--muted)]">
                    Showing the first 100 of {previewQuery.data.matching_endpoint_count} members.
                  </p>
                )}
                {previewQuery.data.script_eligible_count_capped && (
                  <p className="border-t border-[var(--line)] px-5 py-3 text-xs text-[var(--warning-ink)]">
                    This group exceeds the 500-device script safety limit. Narrow its rules before assigning a script.
                  </p>
                )}
              </>
            )}
          </section>

          <section className="panel overflow-hidden" aria-labelledby="saved-groups-title">
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--line)] px-5 py-4">
              <div>
                <h2 id="saved-groups-title" className="text-lg font-semibold text-slate-900">Saved groups</h2>
                <p className="mt-1 text-sm text-slate-600">Membership is recalculated from current device reports.</p>
              </div>
              <span className="rounded-full bg-[var(--surface-muted)] px-3 py-1 text-xs font-semibold">{groupsQuery.data?.length ?? 0} groups</span>
            </div>
            {!groupsQuery.data?.length ? (
              <p className="p-6 text-sm text-slate-600">{canManage ? 'Create a group to begin targeting devices.' : 'No Smart Groups have been created for this workspace.'}</p>
            ) : (
              <div className="divide-y divide-[var(--line)]">
                {groupsQuery.data.map((group) => (
                  <article key={group.id} className="p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="font-semibold text-slate-900">{group.name}</h3>
                        {isSuperAdmin && <p className="mt-1 text-xs text-slate-500">{group.tenant_name}</p>}
                        <p className="mt-1 text-sm text-slate-600">
                          {group.matching_endpoint_count} member{group.matching_endpoint_count === 1 ? '' : 's'} · {group.script_eligible_count_capped ? '500+' : group.script_eligible_endpoint_count} script-ready
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Link
                          className="btn-primary px-3 py-2 text-xs"
                          to={`/scripts?group_id=${encodeURIComponent(group.id)}${isSuperAdmin ? `&tenant_id=${encodeURIComponent(group.tenant_id)}` : ''}`}
                        >
                          Create script task
                        </Link>
                        {canManage && <button type="button" className="btn-secondary px-3 py-2 text-xs" onClick={() => editGroup(group)}>Edit</button>}
                        {canManage && <button type="button" className="btn-secondary px-3 py-2 text-xs" onClick={() => setDeletingGroupId(group.id)} disabled={deleteMutation.isPending}>Delete</button>}
                      </div>
                    </div>
                    {deletingGroupId === group.id && (
                      <div className="alert error mt-4 flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
                        <span>Delete this group? Remove its script tasks first. Archived check history is also removed.</span>
                        <div className="flex gap-2">
                          <button type="button" className="btn-secondary px-3 py-2 text-xs" onClick={() => setDeletingGroupId(null)}>Keep group</button>
                          <button type="button" className="danger-btn small-btn" disabled={deleteMutation.isPending} onClick={() => deleteMutation.mutate(group.id)}>
                            {deleteMutation.isPending ? 'Deleting…' : 'Delete group'}
                          </button>
                        </div>
                      </div>
                    )}
                    <div className="mt-3 flex flex-wrap gap-2">
                      {group.criteria.platforms.map((platform) => (
                        <span key={platform} className="rounded-full border border-[var(--line)] px-2.5 py-1 text-xs">{platformLabel(platform)}</span>
                      ))}
                      {group.criteria.device_classes?.map((deviceClass) => (
                        <span key={deviceClass} className="rounded-full border border-[var(--line)] px-2.5 py-1 text-xs">{classLabel(deviceClass)}</span>
                      ))}
                      {group.criteria.os_version && (
                        <span className="rounded-full border border-[var(--line)] px-2.5 py-1 text-xs">
                          OS {group.criteria.os_version_operator === 'gte' ? '≥' : group.criteria.os_version_operator === 'lte' ? '≤' : '='} {group.criteria.os_version}
                        </span>
                      )}
                      {(group.criteria.sensor_filters ?? []).map((filter) => (
                        <span key={filter.sensor_key} className="rounded-full border border-[var(--line)] px-2.5 py-1 text-xs">
                          {filter.sensor_key} {filter.operator} {String(filter.value)}
                        </span>
                      ))}
                    </div>
                    {!!group.matching_endpoints.length && (
                      <p className="mt-3 text-xs leading-5 text-slate-500">
                        {group.matching_endpoints.slice(0, 5).map((endpoint) => endpoint.name).join(', ')}
                        {group.matching_endpoints_truncated ? ` and ${group.matching_endpoint_count - 5} more` : ''}
                      </p>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>
          {saveMutation.error && <ErrorCard message={saveMutation.error.message} />}
          {deleteMutation.error && <ErrorCard message={deleteMutation.error.message} />}
        </div>
      </div>
    </div>
  )
}
