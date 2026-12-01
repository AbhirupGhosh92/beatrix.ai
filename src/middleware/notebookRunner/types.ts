// The runner interface (OpenSpec change `notebooks`, design D7). The routes only know this; a future
// server-side runner is a second implementation. No imports with side effects: a contract script loads it.
import type { RunResult } from '../../lib/notebookDoc.ts'

/** Whose kernel: the verified email and the notebook (or client-generated draft) id. */
export interface RunContext {
  email: string
  notebookId: string
}

/** Output caps the kernel applies before anything is stored (a subset of NotebookConfig). */
export interface RunLimits {
  maxOutputTextBytes: number
  maxImageBytes: number
  maxImagesPerCell: number
  maxTableRows: number
  maxTableColumns: number
}

export interface RunRequest {
  cellId: string
  code: string
  timeoutMs: number
  limits: RunLimits
  /** Most kernel processes alive at once (`maxKernels`); defaults to 2. */
  maxKernels?: number
}

export interface RunnerStatus {
  /** A kernel process exists for the context. */
  running: boolean
  /** A cell is executing. */
  busy: boolean
}

export interface NotebookRunner {
  kind: 'local'
  run(ctx: RunContext, request: RunRequest): Promise<RunResult>
  /** Stops the running cell and keeps the state; kills and restarts when the kernel does not answer. */
  interrupt(ctx: RunContext): Promise<void>
  /** Kills the kernel; the next run starts a fresh one. */
  restart(ctx: RunContext): Promise<void>
  status(ctx: RunContext): RunnerStatus
}

/** A refusal with the HTTP status the route should answer. */
export class RunnerError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'RunnerError'
    this.status = status
  }
}
