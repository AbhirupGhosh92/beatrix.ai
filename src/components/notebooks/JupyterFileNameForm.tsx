import type { FormEvent } from 'react'
import { useId } from 'react'

export interface FileNameFormProps {
  /** The automatic name, shown as the placeholder (null when the id gives none). */
  automaticName: string | null
  /** The stored chosen name, or null when the automatic one is used. */
  chosenName: string | null
  /** A fixed refusal reason or the function's message, shown under the field. */
  error: string | null
  /** Shown when the answer did not carry the name that was sent (an old function ignores the field). */
  warning: string | null
  busy: boolean
  /** Set when a sync record names another file than the one now used; nothing was moved. */
  rename: { from: string; to: string } | null
  pushing: boolean
  /** Push needs a running JupyterLab. */
  canPush: boolean
  onSave: (text: string) => void
  onUseAutomatic: () => void
  onPush: () => void
}

/** The per-notebook "File name in JupyterLab" field, without hooks of its own beyond an id (server-rendered in the UI check). */
export function JupyterFileNameForm({ automaticName, chosenName, error, warning, busy, rename, pushing, canPush, onSave, onUseAutomatic, onPush }: FileNameFormProps) {
  const fieldId = useId()
  const messageId = `${fieldId}-message`

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    onSave(String(new FormData(event.currentTarget).get('fileName') ?? ''))
  }

  return (
    <form className="jupyter-filename flex flex-col gap-2" onSubmit={submit} data-chosen={chosenName ? 'true' : 'false'}>
      <label htmlFor={fieldId} className="text-meta-strong font-semibold">
        File name in JupyterLab
      </label>
      <div className="flex flex-wrap items-center gap-2">
        {/* Keyed by the stored name so a saved or cleared name is what the field shows. */}
        <input
          key={chosenName ?? ''}
          id={fieldId}
          name="fileName"
          type="text"
          className="input jupyter-filename-input"
          placeholder={automaticName ?? 'notebook.ipynb'}
          defaultValue={chosenName ?? ''}
          autoComplete="off"
          spellCheck={false}
          aria-describedby={error || warning ? messageId : undefined}
          aria-invalid={error ? true : undefined}
          disabled={busy}
        />
        <button type="submit" className="button-primary" disabled={busy}>
          {busy ? 'Saving...' : 'Save name'}
        </button>
        {chosenName && (
          <button type="button" className="button-secondary" onClick={onUseAutomatic} disabled={busy}>
            Use automatic name
          </button>
        )}
      </div>
      {error && (
        <p id={messageId} role="alert" className="jupyter-error">
          {error}
        </p>
      )}
      {warning && !error && (
        <p id={messageId} role="status" className="jupyter-state" data-kind="rejected">
          {warning}
        </p>
      )}
      <p className="text-meta">Letters, digits, spaces, dots, dashes and underscores; .ipynb is added when missing. Leave it empty for the automatic name.</p>
      {rename && (
        <div role="status" className="jupyter-state jupyter-rename" data-kind="conflict">
          <p>
            This notebook is now linked to <code>{rename.to}</code>. <code>{rename.from}</code> stays in JupyterLab untouched. It is not in JupyterLab under the new name yet.
          </p>
          <button type="button" className="button-primary" onClick={onPush} disabled={!canPush || pushing}>
            {pushing ? 'Pushing...' : 'Push'}
          </button>
        </div>
      )}
    </form>
  )
}
