'use client'

import { ExternalLink, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import type { ApiError } from '../../store/api.ts'
import { useGetJupyterStatusQuery, usePushToJupyterMutation } from '../../store/api.ts'
import { useAppDispatch } from '../../store/hooks.ts'
import { notify } from '../../store/notifications.ts'
import type { SyncState } from './useJupyterSync.ts'
import { useJupyterSync } from './useJupyterSync.ts'

export const START_COMMAND = 'npm run jupyterlab'

interface ViewProps {
  state: SyncState
  opening: boolean
  onOpen: () => void
  onSyncNow: () => void
  onUseJupyter: () => void
  onOverwrite: () => void
}

/** The panel's markup for one state, without hooks (server-rendered in the UI check). */
export function JupyterPanelView({ state, opening, onOpen, onSyncNow, onUseJupyter, onOverwrite }: ViewProps) {
  const notRunning = state.kind === 'not-running'
  return (
    <section className="surface rounded-box jupyter-panel flex flex-col gap-3 p-4" aria-label="JupyterLab" data-state={state.kind}>
      <p className="text-meta-strong font-semibold">JupyterLab</p>
      <p className="text-meta">Edit this notebook in your own JupyterLab. Saving there brings it back to the site while this page is open. The site never runs notebook code.</p>
      {notRunning ? (
        <p role="status" className="jupyter-state">
          JupyterLab is not running: start it with <code>{START_COMMAND}</code>
        </p>
      ) : (
        <p role="status" className="jupyter-state" data-kind={state.kind}>
          {state.kind === 'ready' && 'Ready.'}
          {state.kind === 'syncing' && 'Changes in JupyterLab: syncing...'}
          {state.kind === 'synced' && `Synced ${new Date(state.at).toLocaleTimeString()}`}
          {state.kind === 'rejected' && `Rejected: ${state.message} The site content was kept.`}
          {state.kind === 'conflict' && 'This notebook changed both on the site and in JupyterLab. Choose which version to keep.'}
        </p>
      )}
      {state.kind === 'conflict' && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="button-primary" onClick={onUseJupyter}>
            Use JupyterLab&apos;s version
          </button>
          <button type="button" className="button-secondary" onClick={onOverwrite}>
            Overwrite JupyterLab with the site version
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="button-primary flex items-center gap-2" disabled={notRunning || opening} onClick={onOpen}>
          <ExternalLink size={16} aria-hidden="true" /> Open in JupyterLab
        </button>
        <button type="button" className="button-secondary flex items-center gap-2" disabled={notRunning || state.kind === 'syncing'} onClick={onSyncNow}>
          <RefreshCw size={16} aria-hidden="true" /> Sync now
        </button>
      </div>
    </section>
  )
}

/**
 * Opens a notebook in JupyterLab from a click: the blank tab is opened synchronously (popup blockers),
 * then the site pushes the file and the tab is pointed at JupyterLab. Used by the panel and by the
 * New notebook dialog. Resolves false when nothing was opened.
 */
export function useOpenInJupyter(base: string, recordPush?: (id: string, modified: string, version: number) => void) {
  const [push] = usePushToJupyterMutation()
  const dispatch = useAppDispatch()
  const [opening, setOpening] = useState(false)

  const open = async (getTarget: () => Promise<{ id: string; version: number }>): Promise<boolean> => {
    const win = window.open('', '_blank')
    if (win) win.opener = null
    setOpening(true)
    try {
      const { id, version } = await getTarget()
      let url: string
      try {
        const pushed = await push({ id }).unwrap()
        recordPush?.(id, pushed.lastModified, version)
        url = pushed.openUrl
      } catch (err) {
        const error = err as ApiError | undefined
        if (error?.status !== 409 || !/exists/i.test(error.message)) throw err
        if (window.confirm('A copy of this notebook already exists in JupyterLab and may hold changes that are not on the site. OK replaces it with the site version; Cancel opens the existing copy.')) {
          const pushed = await push({ id, force: true }).unwrap()
          recordPush?.(id, pushed.lastModified, version)
          url = pushed.openUrl
        } else {
          url = `${base.replace(/\/$/, '')}/lab`
        }
      }
      if (win) win.location.href = url
      else dispatch(notify('error', 'The browser blocked the new tab. Allow pop-ups for this site and try again.'))
      return true
    } catch {
      // The failure was reported by the error snackbar.
      win?.close()
      return false
    } finally {
      setOpening(false)
    }
  }
  return { open, opening }
}

interface Props {
  id: string
  siteVersion: number
  refreshVersion: () => Promise<number>
}

function ActivePanel({ id, siteVersion, refreshVersion, base }: Props & { base: string }) {
  const sync = useJupyterSync(id, siteVersion, refreshVersion)
  const { open, opening } = useOpenInJupyter(base, (_id, modified) => sync.recordPush(modified))
  return (
    <JupyterPanelView
      state={sync.state}
      opening={opening}
      onOpen={() => void open(() => Promise.resolve({ id, version: siteVersion }))}
      onSyncNow={sync.syncNow}
      onUseJupyter={() => void sync.takeJupyterVersion()}
      onOverwrite={() => {
        if (window.confirm('Replace the notebook in JupyterLab with the site version? Changes saved there that are not on the site are lost.')) void sync.overwriteJupyter()
      }}
    />
  )
}

// Renders nothing unless the local hand-off is available (never on a deployed site).
export default function JupyterPanel(props: Props) {
  const status = useGetJupyterStatusQuery()
  if (!status.data?.available) return null
  return <ActivePanel {...props} base={status.data.url ?? ''} />
}
