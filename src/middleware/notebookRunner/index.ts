// The one place that decides whether code can run. `local.ts` is imported dynamically and only after the
// availability check passes, so on a deployed site the runner module is never loaded and nothing can start.
import 'server-only'
import { localRunnerAvailable } from '../../lib/notebookRunnerEnv.ts'
import type { NotebookRunner } from './types.ts'

let cached: NotebookRunner | null = null

/** The runner for this server, or null when running code is not allowed here (decided from the server's own environment). */
export async function getRunner(): Promise<NotebookRunner | null> {
  if (!localRunnerAvailable(process.env, process.platform)) return null
  if (!cached) {
    const { createLocalRunner } = await import('./local.ts')
    cached = createLocalRunner()
  }
  return cached
}
