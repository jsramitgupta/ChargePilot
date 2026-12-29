import { useState, type FormEvent } from 'react'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { apiFetch } from '../../shared/api'
import { ErrorCard, LoadingCard } from '../../shared/components'
import type { AdvancedSystemSettings } from '../../shared/types'

const queryKey = ['advanced-settings']

export function SupportInboxSettings() {
  const queryClient = useQueryClient()
  const [draftState, setDraftState] = useState<{ snapshot: string; value: string } | null>(null)
  const [statusMessage, setStatusMessage] = useState('')
  const settingsQuery = useQuery({
    queryKey,
    queryFn: () => apiFetch<AdvancedSystemSettings>('/api/v1/admin/advanced-settings'),
  })
  const saveMutation = useMutation({
    mutationFn: (support_recipient: string) =>
      apiFetch<AdvancedSystemSettings>('/api/v1/admin/advanced-settings/support-recipient', {
        method: 'PUT',
        body: JSON.stringify({ support_recipient }),
      }),
    onSuccess: (settings) => {
      queryClient.setQueryData(queryKey, settings)
      setDraftState(null)
      setStatusMessage('Support inbox saved.')
    },
  })
  const resetMutation = useMutation({
    mutationFn: () => apiFetch<void>('/api/v1/admin/advanced-settings/support-recipient', { method: 'DELETE' }),
    onSuccess: async () => {
      setDraftState(null)
      setStatusMessage('Saved support inbox removed. The deployment default is active.')
      await queryClient.invalidateQueries({ queryKey })
    },
  })

  if (settingsQuery.isLoading) return <LoadingCard />
  if (settingsQuery.error) return <ErrorCard message={settingsQuery.error.message} />
  if (!settingsQuery.data) return <ErrorCard message="The support inbox settings request returned no data." />

  const settings = settingsQuery.data
  const snapshot = JSON.stringify(settings)
  const recipient = draftState?.snapshot === snapshot ? draftState.value : settings.support_recipient
  const isBusy = saveMutation.isPending || resetMutation.isPending
  const mutationError = saveMutation.error ?? resetMutation.error
  const sourceDescription = settings.support_recipient_source === 'database'
    ? 'ChargePilot is using the saved support inbox.'
    : 'ChargePilot is using the deployment-provided support inbox.'

  const saveRecipient = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setStatusMessage('')
    saveMutation.mutate(recipient.trim())
  }

  return (
    <section className="panel space-y-4 p-5" aria-labelledby="support-inbox-heading">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 id="support-inbox-heading" className="text-lg font-semibold text-[var(--ink)]">Support inbox</h2>
          <p className="mt-1 text-sm leading-6 text-[var(--muted)]">
            {sourceDescription} This destination is separate from the SMTP server and applies to all workspaces.
          </p>
        </div>
        <span className="connector-status-pill is-online">
          {settings.support_recipient_source === 'database' ? 'Saved in ChargePilot' : 'Deployment default'}
        </span>
      </div>
      <form className="flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={saveRecipient}>
        <label className="label min-w-0 flex-1 space-y-2" htmlFor="support-recipient">
          Support inbox email
          <input
            id="support-recipient"
            className="field w-full"
            type="email"
            autoComplete="email"
            maxLength={254}
            value={recipient}
            onChange={(event) => {
              setDraftState({ snapshot, value: event.target.value })
              setStatusMessage('')
            }}
            required
          />
        </label>
        <button
          className="btn-primary"
          type="submit"
          disabled={isBusy || recipient.trim() === settings.support_recipient}
        >
          {saveMutation.isPending ? 'Saving…' : 'Save support inbox'}
        </button>
        {settings.support_recipient_source === 'database' && (
          <button
            className="btn-secondary"
            type="button"
            disabled={isBusy}
            onClick={() => {
              setStatusMessage('')
              resetMutation.mutate()
            }}
          >
            {resetMutation.isPending ? 'Restoring…' : 'Restore deployment default'}
          </button>
        )}
      </form>
      {mutationError && <p className="text-sm text-red-700" role="alert">{mutationError.message}</p>}
      {statusMessage && <p className="text-sm text-[var(--leaf)]" role="status">{statusMessage}</p>}
      <p className="text-xs leading-5 text-[var(--muted)]">
        Support form submissions are sent to this address. Users cannot choose or change the recipient.
      </p>
    </section>
  )
}
