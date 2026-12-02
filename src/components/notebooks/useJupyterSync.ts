'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useJupyterEndpoint } from '../../lib/jupyterEndpointStore.ts'
import type { SyncRecord } from '../../lib/jupyterSyncDecision.ts'
import { decideSync, readSyncRecord, rebaselineRecord, renameNotice, writeSyncRecord } from '../../lib/jupyterSyncDecision.ts'
import type { ApiError } from '../../store/api.ts'
import { useGetJupyterSyncStatusQuery, usePullFromJupyterMutation, usePushToJupyterMutation } from '../../store/api.ts'

export type SyncState =
  | { kind: 'not-running' }
  | { kind: 'ready' }
  | { kind: 'syncing' }
  | { kind: 'synced'; at: string }
  | { kind: 'rejected'; message: string }
  | { kind: 'conflict' }

const POLL_MS = 3000

/**
 * Keeps one site notebook and its JupyterLab file in step while the page is open: one check on open, a
 * poll every 3 s and a check on window focus; pulls automatically only when the site has not moved since
 * the last sync. The record of the last sync is a per-browser convenience in localStorage.
 */
export function useJupyterSync(id: string, siteVersion: number, refreshVersion: () => Promise<number>, effectiveName: string | null = null) {
  const [record, setRecord] = useState<SyncRecord | null>(() => (typeof window === 'undefined' ? null : readSyncRecord(id)))
  const [busy, setBusy] = useState(false)
  const [rejectedRaw, setRejected] = useState<{ message: string; modified: string | null } | null>(null)
  const [conflict, setConflict] = useState(false)
  const busyRef = useRef(false)
  const status = useGetJupyterSyncStatusQuery({ id, since: record?.lastModified ?? null }, { pollingInterval: POLL_MS, refetchOnMountOrArgChange: true })
  const [pull] = usePullFromJupyterMutation()
  const [push] = usePushToJupyterMutation()
  const { refetch } = status
  const endpoint = useJupyterEndpoint()
  const firstEndpoint = useRef(true)
  // The query's cache key does not include the endpoint headers: check again against the new JupyterLab.
  useEffect(() => {
    if (firstEndpoint.current) {
      firstEndpoint.current = false
      return
    }
    queueMicrotask(() => {
      setConflict(false)
      setRejected(null)
      void refetch()
    })
  }, [endpoint, refetch])

  // A record written by a sync or a push carries the file name that sync used.
  const remember = useCallback(
    (next: SyncRecord) => {
      const withName = effectiveName ? { ...next, fileName: effectiveName } : next
      setRecord(withName)
      writeSyncRecord(id, withName)
    },
    [id, effectiveName],
  )

  useEffect(() => {
    const onFocus = () => void refetch()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [refetch])

  const doPull = useCallback(
    async (baseVersion: number, modifiedHint: string | null) => {
      if (busyRef.current) return
      busyRef.current = true
      setBusy(true)
      try {
        const result = await pull({ id, baseVersion }).unwrap()
        setRejected(null)
        setConflict(false)
        remember({ lastModified: result.lastModified, version: result.notebook.version })
      } catch (err) {
        const error = err as ApiError | undefined
        if (error?.status === 409 && /changed on the site/i.test(error.message)) setConflict(true)
        else if (error?.status === 400 || error?.status === 413) setRejected({ message: error.message, modified: modifiedHint })
        // Anything else was reported by the error snackbar; the next poll tries again.
      } finally {
        busyRef.current = false
        setBusy(false)
      }
    },
    [id, pull, remember],
  )

  const data = status.data
  const lastModified = data?.lastModified ?? null
  // A newer file clears an old rejection.
  const rejected = rejectedRaw && rejectedRaw.modified === lastModified ? rejectedRaw : null
  const decision = data
    ? decideSync({
        running: data.running,
        exists: data.exists,
        changed: data.changed,
        lastModified,
        lastSynced: record?.lastModified ?? null,
        siteVersion,
        lastSyncedVersion: record?.version ?? null,
        rejectedModified: rejected?.modified ?? null,
      })
    : 'idle'

  useEffect(() => {
    if (busyRef.current) return
    // Started after the effect body: the pull sets state when it starts.
    if (decision === 'pull') queueMicrotask(() => void doPull(siteVersion, lastModified))
  }, [decision, siteVersion, lastModified, doPull])

  let state: SyncState
  if (data && !data.running) state = { kind: 'not-running' }
  else if (busy) state = { kind: 'syncing' }
  else if (conflict || decision === 'conflict') state = { kind: 'conflict' }
  else if (rejected) state = { kind: 'rejected', message: rejected.message }
  else if (record) state = { kind: 'synced', at: record.lastModified }
  else state = { kind: 'ready' }

  const syncNow = () => {
    setConflict(false)
    void refetch()
    void doPull(siteVersion, lastModified)
  }
  /** Take the file's content over the site's, against the fresh site version. */
  const takeJupyterVersion = async () => {
    const fresh = await refreshVersion()
    setConflict(false)
    await doPull(fresh, lastModified)
  }
  /** Replace the local file with the site version. */
  const overwriteJupyter = async () => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      const fresh = await refreshVersion()
      const result = await push({ id, force: true }).unwrap()
      setConflict(false)
      setRejected(null)
      remember({ lastModified: result.lastModified, version: fresh })
    } catch {
      // Reported by the error snackbar.
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }
  /** Record a push done by the Open button. */
  const recordPush = (modified: string) => remember({ lastModified: modified, version: siteVersion })

  /** A metadata save moved the site version: keep an in-sync record in sync (no false conflict). */
  const rebaseline = (sentVersion: number, newVersion: number) => {
    const next = rebaselineRecord(record, sentVersion, newVersion)
    if (!next) return
    setRecord(next)
    writeSyncRecord(id, next)
  }

  const rename = renameNotice(record, effectiveName)
  const [pushing, setPushing] = useState(false)
  /** Push the notebook under its new file name (the old file is left alone); asks before replacing an existing file. */
  const pushRenamed = async () => {
    if (busyRef.current) return
    busyRef.current = true
    setPushing(true)
    try {
      let result
      try {
        result = await push({ id }).unwrap()
      } catch (err) {
        const error = err as ApiError | undefined
        if (error?.status !== 409 || !/exists/i.test(error.message)) throw err
        if (!window.confirm('A file with this name already exists in JupyterLab and may hold changes that are not on the site. OK replaces it with the site version; Cancel keeps it.')) return
        result = await push({ id, force: true }).unwrap()
      }
      setConflict(false)
      setRejected(null)
      remember({ lastModified: result.lastModified, version: siteVersion })
    } catch {
      // Reported by the error snackbar.
    } finally {
      busyRef.current = false
      setPushing(false)
    }
  }

  return { state, syncNow, takeJupyterVersion, overwriteJupyter, recordPush, rebaseline, rename, pushRenamed, pushing }
}
