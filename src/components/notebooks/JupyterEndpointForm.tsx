import type { FormEvent } from 'react'
import { useId } from 'react'

export type EndpointSource = 'entered' | 'launcher' | null

export interface EndpointFormProps {
  /** Which JupyterLab the site is using now (from the status route). */
  source: EndpointSource
  /** The base address in use (never the token). */
  base?: string
  /** False when the JupyterLab in use does not answer. */
  running: boolean
  /** A fixed failure message to show under the field. */
  error: string | null
  busy: boolean
  /** Receives the pasted text and resolves true when it was accepted (the field is then cleared). The field is uncontrolled so no state ever holds the token. */
  onConnect: (text: string) => Promise<boolean>
  onForget: () => void
}

/** The JupyterLab address form, without hooks of its own beyond an id (server-rendered in the UI check). */
export function JupyterEndpointForm({ source, base, running, error, busy, onConnect, onForget }: EndpointFormProps) {
  const fieldId = useId()
  const errorId = `${fieldId}-error`

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const text = String(new FormData(form).get('address') ?? '')
    void onConnect(text).then((accepted) => {
      if (accepted) form.reset()
    })
  }

  return (
    <form className="jupyter-endpoint flex flex-col gap-2" onSubmit={submit} data-source={source ?? 'none'}>
      <label htmlFor={fieldId} className="text-meta-strong font-semibold">
        JupyterLab address
      </label>
      {source === 'entered' && (
        <p className="jupyter-source text-meta">
          Using <code>{base}</code> (address you entered)
        </p>
      )}
      {source === 'launcher' && <p className="jupyter-source text-meta">Using the launcher&apos;s JupyterLab</p>}
      {source === 'entered' && !running && (
        <p role="status" className="jupyter-state" data-kind="rejected">
          Cannot reach the JupyterLab you entered. The launcher&apos;s JupyterLab is not used instead: start yours again, or choose Forget.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input
          id={fieldId}
          name="address"
          type="password"
          className="input jupyter-endpoint-input"
          placeholder="Paste your JupyterLab URL with its token"
          autoComplete="off"
          spellCheck={false}
          aria-describedby={error ? errorId : undefined}
          aria-invalid={error ? true : undefined}
          disabled={busy}
        />
        <button type="submit" className="button-primary" disabled={busy}>
          {busy ? 'Checking...' : 'Connect'}
        </button>
        {source === 'entered' && (
          <button type="button" className="button-secondary" onClick={onForget} disabled={busy}>
            Forget
          </button>
        )}
      </div>
      {error && (
        <p id={errorId} role="alert" className="jupyter-error">
          {error}
        </p>
      )}
      <p className="text-meta">Only a JupyterLab on this computer is accepted. The token stays in this browser and is never shown.</p>
    </form>
  )
}
