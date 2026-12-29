import { useState, type FormEvent } from 'react'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { apiFetch } from '../../shared/api'
import { ErrorCard, LoadingCard, PageHeader } from '../../shared/components'
import { useSession } from '../../shared/hooks'
import type { AdvancedSystemSettings } from '../../shared/types'

const queryKey = ['advanced-settings']

export function TurnstileSettingsPage() {
  const { data: user, isLoading: sessionLoading } = useSession()
  const queryClient = useQueryClient()
  const [siteKeyDraft, setSiteKeyDraft] = useState<{ snapshot: string; value: string } | null>(null)
  const [secretKey, setSecretKey] = useState('')
  const [statusMessage, setStatusMessage] = useState('')
  const settingsQuery = useQuery({
    queryKey,
    queryFn: () => apiFetch<AdvancedSystemSettings>('/api/v1/admin/advanced-settings'),
    enabled: user?.role === 'super_admin',
  })

  const saveMutation = useMutation({
    mutationFn: (payload: { site_key: string; secret_key?: string }) =>
      apiFetch<AdvancedSystemSettings>('/api/v1/admin/advanced-settings/turnstile', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    onSuccess: (settings) => {
      queryClient.setQueryData(queryKey, settings)
      setSiteKeyDraft(null)
      setSecretKey('')
      setStatusMessage('Sign-up protection settings saved.')
    },
  })

  const deleteMutation = useMutation({
    mutationFn: () => apiFetch<void>('/api/v1/admin/advanced-settings/turnstile', { method: 'DELETE' }),
    onSuccess: async () => {
      setSiteKeyDraft(null)
      setSecretKey('')
      setStatusMessage('Saved Turnstile keys removed. Deployment settings will be used if available.')
      await queryClient.invalidateQueries({ queryKey })
    },
  })

  if (sessionLoading) return <LoadingCard />
  if (!user) return <ErrorCard message="Your account could not be loaded." />
  if (user.role !== 'super_admin') {
    return <ErrorCard message="Only a Super Admin can manage sign-up protection." />
  }
  if (settingsQuery.isLoading) return <LoadingCard />
  if (settingsQuery.error) return <ErrorCard message={settingsQuery.error.message} />
  if (!settingsQuery.data) return <ErrorCard message="The advanced settings request returned no data." />

  const settings = settingsQuery.data.turnstile
  const snapshot = JSON.stringify(settings)
  const siteKey = siteKeyDraft?.snapshot === snapshot ? siteKeyDraft.value : settings.site_key
  const isBusy = saveMutation.isPending || deleteMutation.isPending
  const siteKeyChanged = siteKey.trim() !== settings.site_key
  const secretRequired = !settings.secret_configured || siteKeyChanged
  const isDirty = siteKey.trim() !== settings.site_key || secretKey.length > 0
  const sourceDescription = {
    database: 'Saved in ChargePilot and active for new human-verification challenges.',
    environment: 'Using the deployment-provided keys until a Super Admin saves an override.',
    none: 'No keys are configured. Public account registration remains disabled.',
  }[settings.source]
  const mutationError = saveMutation.error ?? deleteMutation.error

  const submitSettings = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setStatusMessage('')
    saveMutation.mutate({
      site_key: siteKey.trim(),
      ...(secretKey ? { secret_key: secretKey } : {}),
    })
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Advanced settings"
        title="Sign-up protection"
        description="Manage the Cloudflare Turnstile keys used to protect public account registration and verification-link requests."
      />

      <section className="panel space-y-4 p-5" aria-labelledby="turnstile-status-heading">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 id="turnstile-status-heading" className="text-lg font-semibold text-[var(--ink)]">
              Human verification
            </h2>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-[var(--muted)]">{sourceDescription}</p>
          </div>
          <span className={`connector-status-pill ${settings.configured ? 'is-online' : 'is-offline'}`}>
            {settings.configured ? 'Active' : 'Not configured'}
          </span>
        </div>
        <div className="panel-muted p-4 text-sm leading-6">
          The site key is public and appears in the registration challenge. The secret key is encrypted with
          ChargePilot's existing encryption key and is never returned by the API. Verification remains
          server-side and checks the configured frontend hostname and registration action.
        </div>
      </section>

      <section className="panel space-y-5 p-5" aria-labelledby="turnstile-settings-heading">
        <div>
          <h2 id="turnstile-settings-heading" className="text-lg font-semibold text-[var(--ink)]">
            Cloudflare keys
          </h2>
          <p className="mt-1 text-sm leading-6 text-[var(--muted)]">
            Use keys from a Turnstile widget configured for the ChargePilot frontend hostname.
          </p>
        </div>
        <form className="space-y-5" onSubmit={submitSettings}>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="label space-y-2" htmlFor="turnstile-site-key">
              Site key
              <input
                id="turnstile-site-key"
                className="field w-full"
                autoComplete="off"
                value={siteKey}
                onChange={(event) => {
                  setSiteKeyDraft({ snapshot, value: event.target.value })
                  setStatusMessage('')
                }}
                required
              />
            </label>
            <label className="label space-y-2" htmlFor="turnstile-secret-key">
              Secret key
              <input
                id="turnstile-secret-key"
                className="field w-full"
                type="password"
                autoComplete="new-password"
                value={secretKey}
                onChange={(event) => {
                  setSecretKey(event.target.value)
                  setStatusMessage('')
                }}
                placeholder={
                  settings.configuration_saved
                    ? 'Saved secret is not shown'
                    : settings.secret_configured
                      ? 'Deployment secret is not shown'
                      : 'Enter Cloudflare secret key'
                }
                required={secretRequired}
              />
              <span className="block text-xs font-normal leading-5 text-[var(--muted)]">
                {settings.configuration_saved && !siteKeyChanged
                  ? 'Leave blank to keep the saved secret.'
                  : settings.secret_configured && !siteKeyChanged
                    ? 'Leave blank to keep using the deployment secret.'
                    : 'Required when saving for the first time or changing the site key.'}
              </span>
            </label>
          </div>

          {mutationError && <p className="text-sm text-red-700" role="alert">{mutationError.message}</p>}
          {statusMessage && <p className="text-sm text-[var(--leaf)]" role="status">{statusMessage}</p>}

          <div className="flex flex-wrap gap-3 border-t border-[var(--line)] pt-5">
            <button
              className="btn-primary"
              type="submit"
              disabled={isBusy || !isDirty || !siteKey.trim() || (secretRequired && !secretKey)}
            >
              {saveMutation.isPending ? 'Saving…' : 'Save keys'}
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
                {deleteMutation.isPending ? 'Removing…' : 'Remove saved keys'}
              </button>
            )}
          </div>
          <p className="text-xs leading-5 text-[var(--muted)]">
            Removing saved keys restores deployment-provided keys, if configured. If neither source has a
            complete key pair, public registration stays blocked.
          </p>
        </form>
      </section>
    </div>
  )
}
