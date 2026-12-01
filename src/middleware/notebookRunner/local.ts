// The local runner (OpenSpec change `notebooks`, design D7): one stdlib-only Python kernel process per
// (email, notebookId), kept on globalThis so it survives dev hot reloads. Loaded only through a dynamic
// import in index.ts after localRunnerAvailable() passed; it has no `server-only` import so the contract
// script can drive it directly.
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Readable } from 'node:stream'
import type { Output, RunResult } from '../../lib/notebookDoc.ts'
import { RunnerError, type NotebookRunner, type RunContext, type RunRequest } from './types.ts'

export const IDLE_REAP_MS = 30 * 60 * 1000
export const KILL_AFTER_INTERRUPT_MS = 5000
const READY_TIMEOUT_MS = 10_000
const DEFAULT_MAX_KERNELS = 2

interface Pending {
  id: string
  resolve: (result: RunResult) => void
  timedOut: boolean
  timers: NodeJS.Timeout[]
}

interface Kernel {
  key: string
  proc: ChildProcess
  dir: string
  ready: Promise<boolean>
  buffer: string
  current: Pending | null
  lastUsed: number
  dead: boolean
}

interface Registry {
  kernels: Map<string, Kernel>
  hooked: boolean
}

const REGISTRY_KEY = '__beatrixNotebookKernels'

function registry(): Registry {
  const g = globalThis as unknown as Record<string, Registry | undefined>
  let r = g[REGISTRY_KEY]
  if (!r) {
    r = { kernels: new Map(), hooked: false }
    g[REGISTRY_KEY] = r
  }
  return r
}

export interface LocalRunnerOptions {
  /** The interpreter; defaults to NOTEBOOK_PYTHON, then python3. */
  python?: string
  /** The kernel script; defaults to scripts/notebook-kernel/kernel.py under the working directory. */
  kernelPath?: string
  /** Environment values the child may inherit PATH, HOME and LANG from. */
  parentEnv?: Record<string, string | undefined>
}

/** Nothing from the server environment but these keys reaches user code (no Google, Firebase or token variables). */
export function scrubbedEnv(parent: Record<string, string | undefined>): Record<string, string> {
  const env: Record<string, string> = {
    PATH: parent.PATH ?? '/usr/local/bin:/usr/bin:/bin',
    HOME: parent.HOME ?? tmpdir(),
    LANG: parent.LANG ?? 'C.UTF-8',
    PYTHONIOENCODING: 'utf-8',
    PYTHONUNBUFFERED: '1',
    MPLBACKEND: 'Agg',
    PYTHONDONTWRITEBYTECODE: '1',
  }
  return env
}

function killGroup(proc: ChildProcess, signal: NodeJS.Signals): void {
  if (!proc.pid) return
  try {
    process.kill(-proc.pid, signal)
  } catch {
    try {
      proc.kill(signal)
    } catch {
      // already gone
    }
  }
}

const restartedNotice = (text: string): Output => ({ type: 'notice', text })

function finish(kernel: Kernel, result: RunResult): void {
  const pending = kernel.current
  if (!pending) return
  kernel.current = null
  kernel.lastUsed = Date.now()
  pending.timers.forEach(clearTimeout)
  pending.resolve(result)
}

function onExit(kernel: Kernel): void {
  if (kernel.dead) return
  kernel.dead = true
  const reg = registry()
  if (reg.kernels.get(kernel.key) === kernel) reg.kernels.delete(kernel.key)
  try {
    rmSync(kernel.dir, { recursive: true, force: true })
  } catch {
    // best effort
  }
  const pending = kernel.current
  if (pending) {
    finish(kernel, {
      status: pending.timedOut ? 'timeout' : 'interrupted',
      executionCount: null,
      outputs: [restartedNotice('Kernel restarted, state lost.')],
    })
  }
}

function hookProcessExit(): void {
  const reg = registry()
  if (reg.hooked) return
  reg.hooked = true
  const killAll = () => {
    for (const kernel of reg.kernels.values()) killGroup(kernel.proc, 'SIGKILL')
  }
  process.on('exit', killAll)
  const timer = setInterval(() => {
    const now = Date.now()
    for (const kernel of reg.kernels.values()) {
      if (!kernel.current && now - kernel.lastUsed > IDLE_REAP_MS) killGroup(kernel.proc, 'SIGKILL')
    }
  }, 60_000)
  timer.unref()
}

export function createLocalRunner(options: LocalRunnerOptions = {}): NotebookRunner {
  const python = options.python ?? process.env.NOTEBOOK_PYTHON ?? 'python3'
  const kernelPath = options.kernelPath ?? path.join(process.cwd(), 'scripts', 'notebook-kernel', 'kernel.py')
  const parentEnv = options.parentEnv ?? process.env
  const keyOf = (ctx: RunContext) => `${ctx.email}\n${ctx.notebookId}`
  let counter = 0

  function startKernel(key: string): Kernel {
    const dir = mkdtempSync(path.join(tmpdir(), 'beatrix-nb-'))
    const spawnOptions: SpawnOptions = {
      cwd: dir,
      env: scrubbedEnv(parentEnv) as NodeJS.ProcessEnv,
      detached: true,
      stdio: ['pipe', 'ignore', 'ignore', 'pipe'],
    }
    const proc: ChildProcess = spawn(python, ['-u', kernelPath], spawnOptions)
    let readyResolve: (ok: boolean) => void = () => {}
    const ready = new Promise<boolean>((resolve) => {
      readyResolve = resolve
    })
    const kernel: Kernel = { key, proc, dir, ready, buffer: '', current: null, lastUsed: Date.now(), dead: false }
    const channel = proc.stdio[3] as Readable
    channel.setEncoding('utf8')
    channel.on('data', (chunk: string) => {
      kernel.buffer += chunk
      let nl: number
      while ((nl = kernel.buffer.indexOf('\n')) >= 0) {
        const line = kernel.buffer.slice(0, nl)
        kernel.buffer = kernel.buffer.slice(nl + 1)
        let msg: Record<string, unknown>
        try {
          msg = JSON.parse(line) as Record<string, unknown>
        } catch {
          continue
        }
        if (msg.event === 'ready') {
          readyResolve(true)
        } else if (kernel.current && msg.id === kernel.current.id) {
          const reported = msg.status === 'ok' || msg.status === 'error' || msg.status === 'interrupted' ? msg.status : 'error'
          finish(kernel, {
            status: reported === 'interrupted' && kernel.current.timedOut ? 'timeout' : reported,
            executionCount: typeof msg.executionCount === 'number' ? msg.executionCount : null,
            outputs: Array.isArray(msg.outputs) ? (msg.outputs as Output[]) : [],
          })
        }
      }
    })
    channel.on('error', () => {})
    proc.stdin?.on('error', () => {})
    proc.on('error', () => {
      readyResolve(false)
      onExit(kernel)
    })
    proc.on('exit', () => {
      readyResolve(false)
      onExit(kernel)
    })
    registry().kernels.set(key, kernel)
    hookProcessExit()
    return kernel
  }

  function kernelFor(ctx: RunContext, maxKernels: number): Kernel {
    const reg = registry()
    const key = keyOf(ctx)
    const existing = reg.kernels.get(key)
    if (existing && !existing.dead) return existing
    if (reg.kernels.size >= maxKernels) {
      // Make room by stopping the longest-idle kernel; refuse when every kernel is running a cell.
      const idle = [...reg.kernels.values()].filter((k) => !k.current).sort((a, b) => a.lastUsed - b.lastUsed)[0]
      if (!idle) throw new RunnerError(429, `At most ${maxKernels} notebooks can run at once. Wait for one to finish.`)
      killGroup(idle.proc, 'SIGKILL')
      onExit(idle)
    }
    return startKernel(key)
  }

  function stopCell(kernel: Kernel): void {
    const pending = kernel.current
    if (!pending) return
    try {
      kernel.proc.kill('SIGINT')
    } catch {
      // already gone
    }
    pending.timers.push(
      setTimeout(() => {
        if (kernel.current === pending) killGroup(kernel.proc, 'SIGKILL')
      }, KILL_AFTER_INTERRUPT_MS),
    )
  }

  return {
    kind: 'local',

    async run(ctx, request: RunRequest) {
      const kernel = kernelFor(ctx, request.maxKernels ?? DEFAULT_MAX_KERNELS)
      if (kernel.current) throw new RunnerError(409, 'A cell of this notebook is still running.')
      const id = `r${++counter}`
      // Reserve the kernel before awaiting so a parallel request sees it busy.
      let resolveResult: (result: RunResult) => void = () => {}
      const result = new Promise<RunResult>((resolve) => {
        resolveResult = resolve
      })
      const pending: Pending = { id, resolve: resolveResult, timedOut: false, timers: [] }
      kernel.current = pending
      const readyTimer = setTimeout(() => killGroup(kernel.proc, 'SIGKILL'), READY_TIMEOUT_MS)
      const ok = await kernel.ready
      clearTimeout(readyTimer)
      if (!ok || kernel.dead) {
        if (kernel.current === pending) kernel.current = null
        throw new RunnerError(500, 'The Python kernel could not start. Is python3 installed?')
      }
      if (kernel.current !== pending) return result
      pending.timers.push(
        setTimeout(() => {
          pending.timedOut = true
          stopCell(kernel)
        }, request.timeoutMs),
      )
      const line = JSON.stringify({ id, op: 'run', code: request.code, limits: request.limits }) + '\n'
      kernel.proc.stdin?.write(line)
      return result
    },

    async interrupt(ctx) {
      const kernel = registry().kernels.get(keyOf(ctx))
      if (kernel && !kernel.dead) stopCell(kernel)
    },

    async restart(ctx) {
      const kernel = registry().kernels.get(keyOf(ctx))
      if (!kernel) return
      killGroup(kernel.proc, 'SIGKILL')
      onExit(kernel)
    },

    status(ctx) {
      const kernel = registry().kernels.get(keyOf(ctx))
      return { running: Boolean(kernel && !kernel.dead), busy: Boolean(kernel?.current) }
    },
  }
}
