#!/usr/bin/env node
// Owner-run launcher for the official JupyterLab (OpenSpec change jupyterlab-local-sync).
// Starts JupyterLab on loopback with a per-launch token and records a connection file that the
// local site server reads. It never installs anything. See docs/JUPYTERLAB.md.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const home = homedir()
const configDir = join(home, '.beatrix-notebooks')
const connectionFile = join(configDir, 'jupyter.json')
const root = resolve(process.env.BEATRIX_NOTEBOOK_DIR || join(home, 'BeatrixNotebooks'))
const port = Number.parseInt(process.env.BEATRIX_JUPYTER_PORT || '8899', 10)

const INSTALL_MESSAGE = [
  'JupyterLab was not found on this machine.',
  'Install the official JupyterLab yourself, then run this again:',
  '  pip install jupyterlab',
  'or, to keep it isolated:',
  '  pipx install jupyterlab',
  'This launcher never installs anything.',
].join('\n')

function fail(message, code = 1) {
  console.error(message)
  process.exit(code)
}

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  fail(`BEATRIX_JUPYTER_PORT must be a port number from 1 to 65535 (got "${process.env.BEATRIX_JUPYTER_PORT}").`)
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

// Returns the command and leading arguments that run JupyterLab, or null.
function findJupyter() {
  const candidates = [
    { cmd: 'jupyter', pre: ['lab'] },
    { cmd: 'python3', pre: ['-m', 'jupyterlab'] },
    { cmd: 'python', pre: ['-m', 'jupyterlab'] },
  ]
  for (const candidate of candidates) {
    const result = spawnSync(candidate.cmd, [...candidate.pre, '--version'], { encoding: 'utf8' })
    if (!result.error && result.status === 0) {
      const version = (result.stdout || '').trim().split('\n').pop() || ''
      return { ...candidate, version }
    }
  }
  return null
}

function refuseWhenRunning() {
  if (!existsSync(connectionFile)) return
  let recorded = null
  try {
    recorded = JSON.parse(readFileSync(connectionFile, 'utf8'))
  } catch {
    recorded = null
  }
  if (recorded && pidAlive(recorded.pid)) {
    const where = typeof recorded.url === 'string' ? ` at ${recorded.url}` : ''
    fail(
      `JupyterLab is already running${where} (process ${recorded.pid}).\n` +
        'Use that one: open a notebook from the site (Notebooks > Open in JupyterLab).\n' +
        `Stop it first if you want a fresh launch. Connection file: ${connectionFile}`,
    )
  }
  rmSync(connectionFile, { force: true })
  console.log('Removed a stale connection file (its JupyterLab is no longer running).')
}

const jupyter = findJupyter()
if (!jupyter) fail(INSTALL_MESSAGE)

refuseWhenRunning()

mkdirSync(root, { recursive: true })
mkdirSync(configDir, { recursive: true, mode: 0o700 })
try {
  chmodSync(configDir, 0o700)
} catch {
  // best effort (Windows)
}

const token = randomBytes(32).toString('base64url')
const args = [
  ...jupyter.pre,
  '--ServerApp.ip=127.0.0.1',
  `--ServerApp.port=${port}`,
  '--ServerApp.port_retries=0',
  `--ServerApp.token=${token}`,
  `--ServerApp.root_dir=${root}`,
  '--ServerApp.password=',
  '--ServerApp.open_browser=True',
]

let cleaned = false
function cleanup() {
  if (cleaned) return
  cleaned = true
  rmSync(connectionFile, { force: true })
}

const child = spawn(jupyter.cmd, args, { stdio: 'inherit' })

child.on('error', (error) => {
  console.error(`Could not start JupyterLab: ${error.message}`)
  cleanup()
  process.exit(1)
})

if (child.pid) {
  const record = {
    url: `http://localhost:${port}`,
    token,
    pid: child.pid,
    root,
    startedAt: new Date().toISOString(),
  }
  writeFileSync(connectionFile, JSON.stringify(record, null, 2) + '\n', { mode: 0o600 })
  try {
    chmodSync(connectionFile, 0o600)
  } catch {
    // best effort (Windows)
  }
  console.log(`JupyterLab ${jupyter.version || '(version unknown)'} starting on http://localhost:${port}`)
  console.log(`Notebook folder: ${root}`)
  console.log(`If your browser does not open, use: http://localhost:${port}/lab?token=${token}`)
  console.log('Open a notebook from the site: Notebooks > Open in JupyterLab')
  console.log('Press Ctrl+C here to stop JupyterLab.')
}

function stop() {
  cleanup()
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGTERM')
    setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      process.exit(0)
    }, 5000).unref()
  } else {
    process.exit(0)
  }
}

process.on('SIGINT', stop)
process.on('SIGTERM', stop)
process.on('SIGHUP', stop)
process.on('exit', cleanup)

child.on('exit', (code) => {
  cleanup()
  process.exit(code ?? 0)
})
