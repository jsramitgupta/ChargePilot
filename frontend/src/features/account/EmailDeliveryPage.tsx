import { useState, type FormEvent } from 'react'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { apiFetch } from '../../shared/api'
import { ErrorCard, LoadingCard, PageHeader } from '../../shared/components'
import { useSession } from '../../shared/hooks'
import type { SmtpSettings } from '../../shared/types'
import { SupportInboxSettings } from './SupportInboxSettings'

type SmtpDraft = Pick<
  SmtpSettings,
  | 'smtp_host'
  | 'smtp_port'
  | 'smtp_username'
  | 'smtp_from_email'
  | 'smtp_from_name'
  | 'smtp_use_starttls'
  | 'smtp_use_ssl'
>

function draftFromSettings(settings: SmtpSettings): SmtpDraft {
  return {
    smtp_host: settings.smtp_host,
    smtp_port: settings.smtp_port,
    smtp_username: settings.smtp_username,
    smtp_from_email: settings.smtp_from_email,
    smtp_from_name: settings.smtp_from_name,
    smtp_use_starttls: settings.smtp_use_starttls,
    smtp_use_ssl: settings.smtp_use_ssl,
  }
}

export function EmailDeliveryPage() {
  const { data: user, isLoading: sessionLoading } = useSession()
  const queryClient = useQueryClient()
  const [draftState, setDraftState] = useState<{
    settingsSnapshot: string
    draft: SmtpDraft
  } | null>(null)
  const [password, setPassword] = useState('')
  const [statusMessage, setStatusMessage] = useState('')
  const isSuperAdmin = user?.role === 'super_admin'
  const canManage = isSuperAdmin || user?.role === 'tenant_admin'
  const queryKey = ['smtp-settings', isSuperAdmin ? 'global' : user?.tenant_id]

  const settingsQuery = useQuery({
    queryKey,
    queryFn: () => apiFetch<SmtpSettings>('/api/v1/admin/smtp-settings'),
    enabled: Boolean(user && canManage),
  })

  const saveMutation = useMutation({
    mutationFn: (payload: SmtpDraft & { smtp_password?: string }) =>
      apiFetch<SmtpSettings>('/api/v1/admin/smtp-settings', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    onSuccess: (settings) => {
      queryClient.setQueryData(queryKey, settings)
      setPassword('')
      setStatusMessage('SMTP settings saved.')
    },
  })

  const deleteMutation = useMutation({
    mutationFn: () => apiFetch<void>('/api/v1/admin/smtp-settings', { method: 'DELETE' }),
    onSuccess: async () => {
      setPassword('')
      setStatusMessage('Saved SMTP settings removed.')
      await queryClient.invalidateQueries({ queryKey })
    },
  })

  const testMutation = useMutation({
    mutationFn: () => apiFetch<{ message: string }>('/api/v1/admin/smtp-settings/test', { method: 'POST' }),
    onSuccess: (result) => setStatusMessage(result.message),
  })

  if (sessionLoading) return <LoadingCard />
  if (!user) return <ErrorCard message="Your account could not be loaded." />

  if (!canManage) {
    return (
      <div className="space-y-6">
        <PageHeader eyebrow="Advanced settings" title="Email delivery" description="Configure the mail server used by this workspace." />
        <ErrorCard message="Only tenant administrators and Super Admins can manage email delivery." />
      </div>
    )
  }

  if (settingsQuery.isLoading) return <LoadingCard />
  if (settingsQuery.error) return <ErrorCard message={settingsQuery.error.message} />
  if (!settingsQuery.data) return <ErrorCard message="The email settings request returned no data." />

  const settings = settingsQuery.data
  const settingsSnapshot = JSON.stringify(settings)
  const draft = draftState?.settingsSnapshot === settingsSnapshot
    ? draftState.draft
    : draftFromSettings(settings)
  const isBusy = saveMutation.isPending || deleteMutation.isPending || testMutation.isPending
  const passwordRequired = !settings.password_configured && password.length === 0
  const effectiveSourceText = {
    tenant: 'This workspace uses its own SMTP settings.',
    global: 'This workspace uses the global SMTP settings.',
    environment: 'This workspace uses the SMTP settings supplied by deployment.',
    none: 'No SMTP server is active for this workspace.',
  }[settings.effective_source]
  const securityMode = draft.smtp_use_ssl ? 'ssl' : draft.smtp_use_starttls ? 'starttls' : 'none'
  const mutationError = saveMutation.error ?? deleteMutation.error ?? testMutation.error

  const updateDraft = <Key extends keyof SmtpDraft>(key: Key, value: SmtpDraft[Key]) => {
    setDraftState({
      settingsSnapshot,
      draft: { ...draft, [key]: value },
    })
    setStatusMessage('')
  }

  const submitSettings = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setStatusMessage('')
    saveMutation.mutate({
      ...draft,
      ...(password ? { smtp_password: password } : {}),
    })
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Advanced settings"
        title="Email delivery"
        description="Choose which mail server sends account verification, invitations, and support messages."
      />

      <section className="panel space-y-5 p-5" aria-labelledby="email-delivery-status">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 id="email-delivery-status" className="text-lg font-semibold text-slate-900">Active delivery</h2>
            <p className="mt-1 text-sm text-slate-600">{effectiveSourceText}</p>
          </div>
          <span className={`connector-status-pill ${settings.effective_configured ? 'is-online' : 'is-offline'}`}>
            {settings.effective_configured ? 'Available' : 'Not configured'}
          </span>
        </div>
        {isSuperAdmin && (
          <p className="border-t border-slate-200 pt-4 text-sm text-slate-600">
            Tenant SMTP settings take priority for that tenant. Global settings apply to tenants without an override.
            Deployment environment settings remain the fallback when no saved global settings exist.
          </p>
        )}
        {!isSuperAdmin && settings.effective_source !== 'tenant' && (
          <p className="border-t border-slate-200 pt-4 text-sm text-slate-600">
            Saving settings here creates an override for this workspace only. It will not change global settings.
          </p>
        )}
      </section>

      <details className="panel p-5" open>
        <summary className="cursor-pointer text-lg font-semibold text-slate-900">
          {settings.configuration_saved ? 'SMTP server settings' : 'Configure an SMTP server'}
        </summary>
        <form className="mt-5 space-y-5" onSubmit={submitSettings}>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-2 text-sm font-medium text-slate-700" htmlFor="smtp-host">
              SMTP host
              <input
                id="smtp-host"
                className="field w-full"
                value={draft.smtp_host}
                onChange={(event) => updateDraft('smtp_host', event.target.value)}
                autoComplete="off"
                placeholder="smtp.example.com"
                required
              />
            </label>
            <label className="block space-y-2 text-sm font-medium text-slate-700" htmlFor="smtp-port">
              Port
              <input
                id="smtp-port"
                className="field w-full"
                type="number"
                min={1}
                max={65535}
                value={draft.smtp_port}
                onChange={(event) => updateDraft('smtp_port', Number(event.target.value))}
                required
              />
            </label>
            <label className="block space-y-2 text-sm font-medium text-slate-700" htmlFor="smtp-username">
              SMTP username
              <input
                id="smtp-username"
                className="field w-full"
                value={draft.smtp_username}
                onChange={(event) => updateDraft('smtp_username', event.target.value)}
                autoComplete="off"
                required
              />
            </label>
            <label className="block space-y-2 text-sm font-medium text-slate-700" htmlFor="smtp-password">
              SMTP password
              <input
                id="smtp-password"
                className="field w-full"
                type="password"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value)
                  setStatusMessage('')
                }}
                autoComplete="new-password"
                placeholder={
                  settings.configuration_saved
                    ? 'Saved password is not shown'
                    : settings.password_configured
                      ? 'Deployment password is not shown'
                      : 'Enter SMTP password'
                }
                required={passwordRequired}
              />
              <span className="block text-xs font-normal text-slate-500">
                {settings.configuration_saved
                  ? 'Leave blank to keep the saved password. It is encrypted and never displayed.'
                  : settings.password_configured
                    ? 'Leave blank to reuse the deployment password. It is never displayed.'
                    : 'Required for a new configuration. The password is encrypted and never displayed.'}
              </span>
            </label>
            <label className="block space-y-2 text-sm font-medium text-slate-700" htmlFor="smtp-from-email">
              Sender email
              <input
                id="smtp-from-email"
                className="field w-full"
                type="email"
                value={draft.smtp_from_email}
                onChange={(event) => updateDraft('smtp_from_email', event.target.value)}
                autoComplete="email"
                required
              />
            </label>
            <label className="block space-y-2 text-sm font-medium text-slate-700" htmlFor="smtp-from-name">
              Sender name
              <input
                id="smtp-from-name"
                className="field w-full"
                value={draft.smtp_from_name}
                onChange={(event) => updateDraft('smtp_from_name', event.target.value)}
                required
              />
            </label>
          </div>

          <label className="block max-w-sm space-y-2 text-sm font-medium text-slate-700" htmlFor="smtp-security">
            Connection security
            <select
              id="smtp-security"
              className="field w-full"
              value={securityMode}
              onChange={(event) => {
                const mode = event.target.value
                setDraftState({
                  settingsSnapshot,
                  draft: {
                    ...draft,
                    smtp_use_starttls: mode === 'starttls',
                    smtp_use_ssl: mode === 'ssl',
                  },
                })
                setStatusMessage('')
              }}
            >
              <option value="starttls">STARTTLS (recommended)</option>
              <option value="ssl">Implicit SSL/TLS</option>
              <option value="none">None</option>
            </select>
          </label>

          {mutationError && (
            <p className="text-sm text-red-700" role="alert">{mutationError.message}</p>
          )}
          {statusMessage && (
            <p className="text-sm text-emerald-800" role="status">{statusMessage}</p>
          )}

          <div className="flex flex-wrap gap-3 border-t border-slate-200 pt-5">
            <button className="btn-primary" type="submit" disabled={isBusy || passwordRequired}>
              {saveMutation.isPending ? 'Saving...' : 'Save SMTP settings'}
            </button>
            {settings.configuration_saved && (
              <button
                className="btn-secondary"
                type="button"
                disabled={isBusy}
                onClick={() => {
                  setStatusMessage('')
                  deleteMutation.mutate()
                }}
              >
                {deleteMutation.isPending ? 'Removing...' : 'Remove saved settings'}
              </button>
            )}
            <button
              className="btn-secondary"
              type="button"
              disabled={isBusy || !settings.effective_configured || !user.email || !user.email_verified}
              onClick={() => {
                setStatusMessage('')
                testMutation.mutate()
              }}
              title={!user.email_verified ? 'Verify your account email before sending a test.' : undefined}
            >
              {testMutation.isPending ? 'Sending...' : 'Send test to my account'}
            </button>
          </div>
          <p className="text-xs text-slate-500">
            Test messages use the active saved configuration and go only to your verified account email
            {settings.support_recipient ? ` (${settings.support_recipient} receives support requests).` : '.'}
          </p>
        </form>
      </details>
      {isSuperAdmin && <SupportInboxSettings />}
    </div>
  )
}
