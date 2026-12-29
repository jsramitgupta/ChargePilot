import { useState, type FormEvent } from 'react'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { ChevronDown, RotateCcw } from 'lucide-react'

import { useSearchParams } from 'react-router-dom'

import { apiFetch } from '../../shared/api'
import { ErrorCard, LoadingCard, PageHeader } from '../../shared/components'
import { useSession } from '../../shared/hooks'
import type { SmartGroupTenant, TenantBranding } from '../../shared/types'

const DEFAULT_PRIMARY_COLOR = '#173f39'
const DEFAULT_TEXT_COLOR = '#193833'
const HEX_COLOR_PATTERN = /^#[\da-f]{6}$/i

function relativeLuminance(color: string) {
  const channels = [1, 3, 5].map((index) => Number.parseInt(color.slice(index, index + 2), 16) / 255)
  const linear = channels.map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  )
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}

function contrastRatio(color: string, background: string) {
  if (!HEX_COLOR_PATTERN.test(color) || !HEX_COLOR_PATTERN.test(background)) return 0
  const colorLuminance = relativeLuminance(color)
  const backgroundLuminance = relativeLuminance(background)
  const [lighter, darker] = [colorLuminance, backgroundLuminance].sort((first, second) => second - first)
  return (lighter + 0.05) / (darker + 0.05)
}

function ColorControl({
  id,
  label,
  value,
  fallbackColor,
  disabled,
  onChange,
}: {
  id: string
  label: string
  value: string
  fallbackColor: string
  disabled: boolean
  onChange: (value: string) => void
}) {
  const pickerValue = HEX_COLOR_PATTERN.test(value) ? value : fallbackColor

  return (
    <fieldset className="branding-color-field">
      <legend>{label}</legend>
      <div className="branding-color-controls">
        <input
          aria-label={`Choose ${label.toLowerCase()}`}
          className="branding-color-picker"
          type="color"
          value={pickerValue}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        />
        <label className="sr-only" htmlFor={id}>{label} hex value</label>
        <input
          id={id}
          aria-label={`${label} hex value`}
          className="field branding-hex-input"
          inputMode="text"
          maxLength={7}
          spellCheck={false}
          disabled={disabled}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
    </fieldset>
  )
}

export function BrandingPage() {
  const { data: user, isLoading: sessionLoading } = useSession()
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const [draft, setDraft] = useState<{
    tenantId: string
    primaryColor: string
    textColor: string
  } | null>(null)
  const [statusMessage, setStatusMessage] = useState('')
  const isSuperAdmin = user?.role === 'super_admin'
  const canManage = isSuperAdmin || user?.role === 'tenant_admin'

  const tenantsQuery = useQuery({
    queryKey: ['smart-group-tenants'],
    queryFn: () => apiFetch<SmartGroupTenant[]>('/api/v1/smart-groups/tenants'),
    enabled: Boolean(isSuperAdmin),
  })
  const selectedTenantId = isSuperAdmin
    ? searchParams.get('tenant_id') || tenantsQuery.data?.[0]?.id || ''
    : user?.tenant_id || ''
  const tenantQuery = selectedTenantId
    ? `?tenant_id=${encodeURIComponent(selectedTenantId)}`
    : ''
  const brandingQuery = useQuery({
    queryKey: ['tenant-branding', selectedTenantId],
    queryFn: () => apiFetch<TenantBranding>(`/api/v1/tenant/branding${tenantQuery}`),
    enabled: Boolean(user && selectedTenantId),
  })
  const activeDraft = draft?.tenantId === selectedTenantId ? draft : null
  const currentPrimaryColor = activeDraft?.primaryColor
    ?? brandingQuery.data?.light_mode_primary_color
    ?? DEFAULT_PRIMARY_COLOR
  const currentTextColor = activeDraft?.textColor
    ?? brandingQuery.data?.light_mode_text_color
    ?? DEFAULT_TEXT_COLOR

  const brandingMutation = useMutation({
    mutationFn: ({
      tenantId,
      colors,
    }: {
      tenantId: string
      colors: Partial<Pick<TenantBranding, 'light_mode_primary_color' | 'light_mode_text_color'>>
    }) =>
      apiFetch<TenantBranding>('/api/v1/tenant/branding', {
        method: 'PUT',
        body: JSON.stringify({
          ...colors,
          ...(isSuperAdmin ? { tenant_id: tenantId } : {}),
        }),
      }),
    onSuccess: (branding, variables) => {
      setDraft(null)
      queryClient.setQueryData(['tenant-branding', variables.tenantId], branding)
      setStatusMessage('Light-mode branding saved.')
    },
  })

  if (sessionLoading) return <LoadingCard />
  if (!user) return <ErrorCard message="Your account could not be loaded." />

  if (!canManage) {
    return (
      <div className="space-y-6">
        <PageHeader eyebrow="Workspace" title="Branding" description="Choose the light-mode colors used across this workspace." />
        <ErrorCard message="Only tenant administrators and Super Admins can change workspace branding." />
      </div>
    )
  }

  if (isSuperAdmin && tenantsQuery.isLoading) return <LoadingCard />
  if (isSuperAdmin && tenantsQuery.error) return <ErrorCard message={tenantsQuery.error.message} />
  if (isSuperAdmin && !selectedTenantId) {
    return (
      <div className="space-y-6">
        <PageHeader eyebrow="Workspace" title="Branding" description="Choose the light-mode colors used across a workspace." />
        <div className="panel p-5 text-sm text-slate-600">Create a tenant before configuring workspace branding.</div>
      </div>
    )
  }
  if (brandingQuery.isLoading) return <LoadingCard />
  if (brandingQuery.error) return <ErrorCard message={brandingQuery.error.message} />
  if (!brandingQuery.data) return <ErrorCard message="The workspace branding request returned no data." />

  const primaryContrast = contrastRatio(currentPrimaryColor, '#ffffff')
  const textContrast = Math.min(
    contrastRatio(currentTextColor, '#ffffff'),
    contrastRatio(currentTextColor, '#edf2ef'),
  )
  const hasValidContrast = primaryContrast >= 4.5 && textContrast >= 4.5
  const originalPrimary = brandingQuery.data.light_mode_primary_color ?? DEFAULT_PRIMARY_COLOR
  const originalText = brandingQuery.data.light_mode_text_color ?? DEFAULT_TEXT_COLOR
  const hasChanges = currentPrimaryColor.toLowerCase() !== originalPrimary
    || currentTextColor.toLowerCase() !== originalText
  const hasCustomColors = Boolean(
    brandingQuery.data.light_mode_primary_color || brandingQuery.data.light_mode_text_color,
  )

  const submitColors = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setStatusMessage('')
    const colors: Partial<Pick<TenantBranding, 'light_mode_primary_color' | 'light_mode_text_color'>> = {}
    if (currentPrimaryColor.toLowerCase() !== originalPrimary) {
      colors.light_mode_primary_color = currentPrimaryColor.toLowerCase() === DEFAULT_PRIMARY_COLOR
        ? null
        : currentPrimaryColor
    }
    if (currentTextColor.toLowerCase() !== originalText) {
      colors.light_mode_text_color = currentTextColor.toLowerCase() === DEFAULT_TEXT_COLOR
        ? null
        : currentTextColor
    }
    brandingMutation.mutate({
      tenantId: selectedTenantId,
      colors,
    })
  }

  const resetColors = () => {
    setStatusMessage('')
    brandingMutation.mutate({
      tenantId: selectedTenantId,
      colors: {
        light_mode_primary_color: null,
        light_mode_text_color: null,
      },
    })
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Workspace"
        title="Branding"
        description="Set the primary and text colors for light mode. Dark mode and status colors stay unchanged."
      />
      {isSuperAdmin && (
        <label className="label max-w-xl" htmlFor="branding-tenant">
          Workspace
          <select
            id="branding-tenant"
            className="field"
            value={selectedTenantId}
            disabled={brandingMutation.isPending}
            onChange={(event) => {
              const next = new URLSearchParams(searchParams)
              next.set('tenant_id', event.target.value)
              setDraft(null)
              setStatusMessage('')
              setSearchParams(next)
            }}
          >
            {(tenantsQuery.data ?? []).map((tenant) => (
              <option key={tenant.id} value={tenant.id}>{tenant.name}</option>
            ))}
          </select>
        </label>
      )}
      {brandingMutation.error && <ErrorCard message={brandingMutation.error.message} />}
      {statusMessage && <p className="branding-status" role="status">{statusMessage}</p>}
      <form className="space-y-5" onSubmit={submitColors}>
        <details className="panel branding-section" open>
          <summary className="branding-section-summary">
            <span>Light-mode colors</span>
            <ChevronDown size={18} aria-hidden="true" />
          </summary>
          <div className="branding-section-content">
            <p className="branding-section-copy">
              These colors apply to the main text and primary actions on light surfaces.
              Leave the existing dark theme and status colors intact.
            </p>
            <div className="branding-color-grid">
              <ColorControl
                id="branding-primary-color"
                label="Primary action color"
                value={currentPrimaryColor}
                fallbackColor={DEFAULT_PRIMARY_COLOR}
                disabled={brandingMutation.isPending}
                onChange={(value) => {
                  setDraft({
                    tenantId: selectedTenantId,
                    primaryColor: value,
                    textColor: currentTextColor,
                  })
                  setStatusMessage('')
                }}
              />
              <ColorControl
                id="branding-text-color"
                label="Text color"
                value={currentTextColor}
                fallbackColor={DEFAULT_TEXT_COLOR}
                disabled={brandingMutation.isPending}
                onChange={(value) => {
                  setDraft({
                    tenantId: selectedTenantId,
                    primaryColor: currentPrimaryColor,
                    textColor: value,
                  })
                  setStatusMessage('')
                }}
              />
            </div>
            <p className="branding-contrast-copy">
              Primary actions need 4.5:1 contrast with white text. Text needs 4.5:1 on white and the light page background.
            </p>
            {!hasValidContrast && (
              <p className="branding-contrast-warning" role="alert">
                Choose darker colors to meet the 4.5:1 contrast requirement.
              </p>
            )}
            <div className="branding-actions">
              <button
                className="btn-primary"
                type="submit"
                disabled={!hasChanges || !hasValidContrast || brandingMutation.isPending}
              >
                {brandingMutation.isPending ? 'Saving…' : 'Save light-mode colors'}
              </button>
              <button
                className="btn-secondary"
                type="button"
                disabled={!hasCustomColors || brandingMutation.isPending}
                onClick={resetColors}
              >
                <RotateCcw size={15} aria-hidden="true" />
                Use ChargePilot defaults
              </button>
            </div>
          </div>
        </details>
      </form>
      <details className="panel branding-section" open>
        <summary className="branding-section-summary">
          <span>Preview</span>
          <ChevronDown size={18} aria-hidden="true" />
        </summary>
        <div className="branding-section-content">
          <p className="branding-section-copy">
            This sample shows how your colors appear on a light workspace surface.
          </p>
          <article className="branding-preview" style={{ color: currentTextColor }}>
            <div className="branding-preview-heading">
              <div>
                <span className="branding-preview-kicker">Workspace</span>
                <h2>Endpoint health</h2>
              </div>
              <span className="branding-preview-status">Online</span>
            </div>
            <p>Review recent reports and take action on enrolled devices.</p>
            <button
              className="btn-primary"
              type="button"
              style={{ backgroundColor: currentPrimaryColor }}
            >
              Open endpoints
            </button>
          </article>
        </div>
      </details>
    </div>
  )
}
