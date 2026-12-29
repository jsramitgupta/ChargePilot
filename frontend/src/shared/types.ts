import { z } from 'zod'

export type User = {
  id: string
  username: string
  email?: string | null
  email_verified?: boolean
  role: string
  tenant_id?: string | null
  is_admin: boolean
  smartlife_user_code?: string | null
  timezone?: string
  tenant_name?: string | null
}

export type Endpoint = {
  id: string
  tenant_id?: string | null
  tenant_name?: string | null
  display_name?: string
  hostname: string
  hardware_uuid: string | null
  installation_id?: string | null
  platform: 'windows' | 'macos' | 'android' | 'ios'
  device_class?: 'laptop' | 'desktop' | 'phone' | 'tablet' | null
  os_version?: string | null
  ip_address: string | null
  battery: number
  charging: boolean
  ac_connected: boolean | null
  last_seen_at: string | null
  status: 'online' | 'offline'
  credential_enrolled: boolean
  enabled: boolean
  agent_version?: string | null
  mapped_device: string
  mapped_device_tenant?: string | null
  switch_state: boolean | null
  reporting_interval_minutes: number
}

export type SystemMetrics = {
  cpu_usage_percent: number | null
  gpu_usage_percent: number | null
  memory_used_bytes: number | null
  memory_total_bytes: number | null
  disks: Array<{ name: string; used_bytes: number; total_bytes: number }>
}

export type EndpointReading = {
  timestamp: string
  battery_percentage: number
  charging: boolean
  ac_connected: boolean
  system_metrics: SystemMetrics | null
}

export type EndpointDetails = {
  id: string
  tenant_id: string | null
  display_name: string
  hostname: string
  platform: Endpoint['platform']
  device_class: Endpoint['device_class']
  os_version: string | null
  hardware_uuid: string | null
  installation_id: string | null
  ip_address: string | null
  battery: number
  charging: boolean
  ac_connected: boolean | null
  last_seen_at: string | null
  status: 'online' | 'offline'
  agent_version: string | null
  enabled: boolean
  automation_enabled: boolean
  automation_available: boolean
  reporting_interval_minutes: number
  mappings: Array<{
    id: string
    name: string
    device_id: string
    channel_id: string | null
    channel_name: string | null
    switch_enabled: boolean
    enabled: boolean
    use_case: 'battery_cycle' | 'switch_off_only' | 'switch_and_shutdown'
    on_threshold: number
    off_threshold: number
    minimum_state_change_interval: number
    switch_state: boolean
    power_dp_id: string | null
    energy_dp_id: string | null
    meter_power_watts: number | null
    meter_power_sample_at: string | null
    meter_energy_month_kwh: number | null
    meter_energy_sample_at: string | null
    meter_month_key: string | null
  }>
  readings: EndpointReading[]
}

export type AgentReleaseAssets = {
  tag: string
  assets: Array<{ name: string; url: string }>
}

export type EndpointPageSize = 50 | 100

export type EndpointStatusFilter = 'all' | 'online' | 'offline'

export type TenantReportingSettings = {
  tenant_id: string
  tenant_name: string
  telemetry_interval_minutes: number
}

export type SmartGroupCriteria = {
  platforms: Array<'windows' | 'macos' | 'android' | 'ios'>
  device_classes?: Array<'laptop' | 'desktop' | 'phone' | 'tablet'>
  endpoint_ids?: string[] | null
  excluded_endpoint_ids?: string[]
  name_contains?: string | null
  os_version?: string | null
  os_version_operator?: 'eq' | 'gte' | 'lte'
  battery_min?: number | null
  battery_max?: number | null
  charging?: boolean | null
  sensor_filters?: SensorFilter[]
}

export type SensorValueType = 'string' | 'integer' | 'boolean' | 'datetime'

export type SensorFilter = {
  sensor_key: string
  operator: 'eq' | 'contains' | 'gt' | 'gte' | 'lt' | 'lte' | 'before' | 'after'
  value: string | number | boolean
}

export type SensorScriptCatalogItem = {
  sensor_key: string
  name: string
  description: string | null
  value_type: SensorValueType
}

export type SmartGroup = {
  id: string
  tenant_id: string
  tenant_name: string
  name: string
  criteria: SmartGroupCriteria
  matching_endpoint_count: number
  matching_endpoints_truncated: boolean
  script_eligible_endpoint_count: number
  script_eligible_count_capped: boolean
  matching_endpoints: Array<SmartGroupMember & { last_seen_at: string | null }>
  created_at: string
  updated_at: string
}

export type SmartGroupMember = {
  id: string
  name: string
  platform: 'windows' | 'macos' | 'android' | 'ios'
  device_class: string | null
  os_version: string | null
  agent_version: string | null
  status: 'online' | 'offline'
  script_eligible: boolean
}

export type SmartGroupPreview = Pick<
  SmartGroup,
  | 'matching_endpoint_count'
  | 'matching_endpoints_truncated'
  | 'script_eligible_endpoint_count'
  | 'script_eligible_count_capped'
> & {
  matching_endpoints: SmartGroupMember[]
  members_missing_os_version: number
  members_missing_sensor_values: number
}

export type SmartGroupTenant = { id: string; name: string }

export type TenantBranding = {
  tenant_id: string
  tenant_name: string
  light_mode_primary_color: string | null
  light_mode_text_color: string | null
}

export type SmtpSettings = {
  scope: 'global' | 'tenant'
  configuration_saved: boolean
  password_configured: boolean
  effective_configured: boolean
  effective_source: 'tenant' | 'global' | 'environment' | 'none'
  support_recipient: string
  smtp_host: string
  smtp_port: number
  smtp_username: string
  smtp_from_email: string
  smtp_from_name: string
  smtp_use_starttls: boolean
  smtp_use_ssl: boolean
}

export type AdvancedSystemSettings = {
  turnstile: {
    configuration_saved: boolean
    configured: boolean
    secret_configured: boolean
    site_key: string
    source: 'database' | 'environment' | 'none'
  }
  support_recipient: string
  support_recipient_source: 'database' | 'environment'
}

export type PublicAuthConfiguration = {
  turnstile_enabled: boolean
  turnstile_site_key: string
}

export type RemoteScriptRunStatus =
  | 'queued'
  | 'claimed'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'timed_out'
  | 'expired'

export type RemoteScriptRun = {
  id: string
  task_id: string
  endpoint_id: string
  run_number: number
  status: RemoteScriptRunStatus
  exit_code: number | null
  error: string | null
  output_bytes: number
  created_at: string
  started_at: string | null
  completed_at: string | null
}

export type RemoteScriptTask = {
  id: string
  tenant_id: string
  target_type: 'endpoint' | 'group'
  endpoint_id: string | null
  endpoint_name: string | null
  smart_group_id: string | null
  group_name: string | null
  platform: 'windows' | 'macos' | null
  script_eligible_endpoint_count: number
  script_eligible_count_capped: boolean
  name: string
  language: 'powershell' | 'python'
  schedule_mode: 'once' | 'interval'
  interval_minutes: number | null
  timeout_seconds: number
  enabled: boolean
  next_run_at: string | null
  schedule_error: string | null
  created_at: string
  latest_run: RemoteScriptRun | null
  created_run?: RemoteScriptRun | null
  queued_endpoints?: number
}

export type SensorScript = RemoteScriptTask & {
  sensor_key: string
  sensor_description: string | null
  sensor_value_type: SensorValueType
}

export type EndpointSensorValue = {
  sensor_key: string
  name: string
  description: string | null
  value_type: SensorValueType
  value: string | number | boolean | null
  last_success_at: string | null
  is_fresh: boolean
  assigned: boolean
  latest_run: RemoteScriptRun | null
  last_status: RemoteScriptRunStatus | 'not_run'
  last_error: string | null
}

export type RemoteScriptOutput = {
  sequence: number
  stream: 'stdout' | 'stderr' | 'system'
  content: string
  created_at: string
}

export type Device = {
  id: string
  tenant_id?: string | null
  tenant_name?: string | null
  device_id: string
  name: string
  ip_address?: string | null
  device_type?: string | null
  protocol_version?: string | null
  enabled?: boolean | null
  current_state?: boolean | null
  last_state_change_at?: string | null
  last_seen_at?: string | null
  power_dp_id?: string | null
  power_multiplier?: number
  energy_dp_id?: string | null
  energy_multiplier?: number
  energy_counter_type?: 'cumulative' | 'monthly'
  meter_power_watts?: number | null
  meter_power_sample_at?: string | null
  meter_energy_month_kwh?: number | null
  meter_energy_sample_at?: string | null
  meter_month_key?: string | null
  meter_last_sample_at?: string | null
  meter_tracking_since?: string | null
  channels?: DeviceChannel[]
  connector_id?: string | null
}

export type DeviceMeterSettings = {
  power_dp_id: string | null
  power_multiplier: number
  energy_dp_id: string | null
  energy_multiplier: number
  energy_counter_type: 'cumulative' | 'monthly'
}

export type MeterCandidate = {
  id: string
  label: string
  sample: number
  suggested_role: 'power' | 'energy' | null
}

export type MeterUnitScale = {
  unit: string
  multiplier: number
}

export type MeterScaleParts = {
  unit: string
  decimalPlaces: string
  customBaseScale: string
}

export type DeviceChannel = {
  id: string
  device_id: string
  channel_index: number
  name: string
  dp_id?: string | null
  enabled: boolean
  current_state: boolean
}

export type LanDevice = {
  name: string
  device_id: string
  ip_address: string
  protocol_version: string
  device_type: string
  already_added: boolean
}

export type Connector = {
  id: string
  name: string
  tenant_id: string | null
  tenant_name?: string | null
  is_active: boolean
  is_enrolled: boolean
  is_online: boolean
  last_seen_at?: string | null
}

export type DeviceStatusRefresh = {
  commands: Array<{ id: string; device_id: string; channel_id: string | null }>
  skipped_devices: Array<{ device_id: string; reason: string }>
}

export type ConnectorCommandStatus = {
  status: 'queued' | 'leased' | 'succeeded' | 'failed' | 'expired'
  result?: { error?: string; candidates?: MeterCandidate[] } | null
}

export type DevicesPageData = {
  devices: Device[]
}

export type AdminUser = {
  id: string
  username: string
  email?: string | null
  role: string
  tenant_id?: string | null
  tenant_name?: string | null
  created_at: string
}

export type TenantInfo = {
  id: string
  name: string
  slug: string
  agent_token: string
  created_at: string
}

export type AccountInvitationInfo = {
  id: string
  tenant_id: string
  tenant_name?: string | null
  username: string
  email: string
  role: string
  created_at: string
  expires_at: string
  used_at?: string | null
  revoked_at?: string | null
  is_active: boolean
}

export type EndpointEnrollment = {
  id: string
  tenant_name: string
  created_at: string
  expires_at: string
  enrollment_count: number
  last_used_at?: string | null
}

export type RevealedEndpointEnrollment = {
  id: string
  enrollment_code: string
  expires_at: string
}

export type SmartLifeDevice = {
  device_id: string
  local_key: string
}

export type Mapping = {
  id: string
  tenant_name?: string | null
  endpoint_id: string
  device_id: string
  channel_id?: string | null
  use_case: 'battery_cycle' | 'switch_off_only' | 'switch_and_shutdown'
  turn_on_enabled: boolean
  on_threshold: number
  off_threshold: number
  turn_off_when_charging_enabled: boolean
  charging_off_threshold: number
  minimum_state_change_interval: number
  enabled: boolean
}

export type MappingFormValues = {
  endpoint_id: string
  device_id: string
  channel_id: string
  use_case: 'battery_cycle' | 'switch_off_only' | 'switch_and_shutdown' | ''
  turn_on_enabled: boolean
  on_threshold: number
  off_threshold: number
  turn_off_when_charging_enabled: boolean
  charging_off_threshold: number
  minimum_state_change_interval: number
  enabled: boolean
}

export type EventItem = {
  id: string
  event_type: string
  success: boolean
  reason?: string | null
  endpoint_id?: string | null
  endpoint?: string
  battery?: string
  activity?: string
  device_id?: string | null
  channel_id?: string | null
  previous_state?: string | null
  new_state?: string | null
  created_at?: string | null
}

export type EventPage = {
  items: EventItem[]
  page: number
  per_page: number
  total_events: number
  total_pages: number
  first_row: number
  last_row: number
}

export const deviceSchema = z.object({
  name: z.string().min(1, 'Display name is required'),
  device_id: z.string().min(1, 'Device ID is required'),
  ip_address: z.string().default(''),
  device_type: z.string().default('switch'),
  protocol_version: z.string().default('3.5'),
  encrypted_local_key: z.string().min(1, 'Local key is required'),
  enabled: z.boolean().default(true),
  channel_count: z.number().int().min(1).max(8),
  connector_id: z.string().default(''),
})

export type DeviceFormInput = z.input<typeof deviceSchema>

export type DeviceFormValues = z.output<typeof deviceSchema>
