// The owner-entered JupyterLab endpoint, kept only in the owner's own browser (OpenSpec change
// `jupyterlab-endpoint`, design D1): `localStorage` key `jupyter-endpoint` with an in-memory fallback when
// storage is blocked. This module is the only place that touches storage for the endpoint. The token is
// sent only as a request header to this site's own loopback routes (see store/api.ts) and is never put in
// Redux state, a query argument or the DOM.
import { useSyncExternalStore } from 'react'
import { endpointFromParts } from './jupyterAddress.ts'

export interface JupyterEndpoint {
  base: string
  token: string
}

export const JUPYTER_ENDPOINT_KEY = 'jupyter-endpoint'

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** The store over a storage getter (a fake one in the contract script); the app uses the default instance below. */
export function createEndpointStore(getStorage: () => StorageLike | null) {
  let memory: JupyterEndpoint | null = null
  let snapshot: JupyterEndpoint | null = null
  const listeners = new Set<() => void>()

  const storage = (): StorageLike | null => {
    try {
      return getStorage()
    } catch {
      return null
    }
  }

  function read(): JupyterEndpoint | null {
    const s = storage()
    if (!s) return memory
    try {
      const raw = s.getItem(JUPYTER_ENDPOINT_KEY)
      if (raw === null) return memory
      const value: unknown = JSON.parse(raw)
      if (typeof value === 'object' && value !== null) {
        const { base, token } = value as Record<string, unknown>
        const parsed = endpointFromParts(base, token)
        if (parsed.ok) return { base: parsed.base, token: parsed.token }
      }
      return null // corrupt or no longer valid: ignored
    } catch {
      return memory // blocked or unparsable
    }
  }

  /** Keeps the same object while the value is unchanged (a stable snapshot for React). */
  function get(): JupyterEndpoint | null {
    const next = read()
    if (snapshot?.base !== next?.base || snapshot?.token !== next?.token) snapshot = next
    return snapshot
  }

  const notify = () => listeners.forEach((l) => l())

  return {
    get,
    set(endpoint: JupyterEndpoint): boolean {
      const parsed = endpointFromParts(endpoint.base, endpoint.token)
      if (!parsed.ok) return false
      memory = { base: parsed.base, token: parsed.token }
      try {
        storage()?.setItem(JUPYTER_ENDPOINT_KEY, JSON.stringify(memory))
      } catch {
        // blocked or full: the in-memory copy still works for this page
      }
      notify()
      return true
    },
    clear(): void {
      memory = null
      try {
        storage()?.removeItem(JUPYTER_ENDPOINT_KEY)
      } catch {
        // nothing to remove
      }
      notify()
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

const store = createEndpointStore(() => (typeof window === 'undefined' ? null : window.localStorage))

export const getJupyterEndpoint = store.get
export const setJupyterEndpoint = store.set
export const clearJupyterEndpoint = store.clear

/** The stored endpoint, or null (also on the server render). Never render `token`. */
export function useJupyterEndpoint(): JupyterEndpoint | null {
  return useSyncExternalStore(store.subscribe, store.get, () => null)
}
