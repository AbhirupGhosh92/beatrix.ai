// What the notebook page does with the latest JupyterLab status (pure, no React). The page drives the
// sync: there is no background process.

export type SyncDecision = 'idle' | 'pull' | 'conflict' | 'not-running'

export interface SyncInput {
  running: boolean
  exists: boolean
  /** The local file changed since the last synced `lastModified` (answered by the status route). */
  changed: boolean
  /** The local file's current modification time. */
  lastModified: string | null
  /** The modification time recorded at the last sync of this notebook in this browser, if any. */
  lastSynced: string | null
  /** The site version now. */
  siteVersion: number
  /** The site version recorded at the last sync, if any. */
  lastSyncedVersion: number | null
  /** A file version the sanitiser refused: not tried again until the file changes. */
  rejectedModified?: string | null
}

export function decideSync(input: SyncInput): SyncDecision {
  if (!input.running) return 'not-running'
  if (!input.exists || !input.changed) return 'idle'
  if (input.lastModified !== null && input.lastModified === input.lastSynced) return 'idle'
  if (input.rejectedModified != null && input.rejectedModified === input.lastModified) return 'idle'
  // Nothing recorded: there is no baseline to compare, so the owner chooses with Sync now.
  if (input.lastSyncedVersion === null) return 'idle'
  return input.siteVersion === input.lastSyncedVersion ? 'pull' : 'conflict'
}

export interface SyncRecord {
  lastModified: string
  version: number
}

const key = (id: string) => `notebook-jupyter-sync:${id}`

/** Per-browser convenience; never required for correctness. */
export function readSyncRecord(id: string): SyncRecord | null {
  try {
    const raw = window.localStorage.getItem(key(id))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<SyncRecord>
    return typeof parsed.lastModified === 'string' && typeof parsed.version === 'number' ? { lastModified: parsed.lastModified, version: parsed.version } : null
  } catch {
    return null
  }
}

export function writeSyncRecord(id: string, record: SyncRecord): void {
  try {
    window.localStorage.setItem(key(id), JSON.stringify(record))
  } catch {
    // Storage blocked or full: the next open does one extra pull.
  }
}
