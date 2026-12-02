// Contract check for scripts/jupyterlab/start.mjs using a fake `jupyter` (no real JupyterLab is run).
// Run: node --experimental-strip-types --no-warnings scripts/check-jupyter-launcher.mjs
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const launcher = join(dirname(fileURLToPath(import.meta.url)), 'jupyterlab', 'start.mjs')
let failures = 0
function ok(condition, label) {
  if (condition) console.log(`ok   ${label}`)
  else {
    failures += 1
    console.log(`FAIL ${label}`)
  }
}

const base = mkdtempSync(join(tmpdir(), 'beatrix-launcher-'))
const fakeHome = join(base, 'home')
const bin = join(base, 'bin')
const emptyBin = join(base, 'empty')
const argsFile = join(base, 'args.txt')
const workspace = join(base, 'ws')
for (const dir of [fakeHome, bin, emptyBin]) mkdirSync(dir, { recursive: true })
const fake = join(bin, 'jupyter')
writeFileSync(
  fake,
  `#!/bin/sh\nfor a in "$@"; do if [ "$a" = "--version" ]; then echo 4.9.9; exit 0; fi; done\nprintf '%s\\n' "$@" > "${argsFile}"\nexec /bin/sleep 600\n`,
)
chmodSync(fake, 0o755)

const port = String(20000 + Math.floor(Math.random() * 20000))
const connFile = join(fakeHome, '.beatrix-notebooks', 'jupyter.json')
const baseEnv = { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome, BEATRIX_NOTEBOOK_DIR: workspace, BEATRIX_JUPYTER_PORT: port }

function launch(pathValue) {
  const child = spawn(process.execPath, [launcher], { env: { ...baseEnv, PATH: pathValue }, stdio: ['ignore', 'pipe', 'pipe'] })
  const out = { text: '' }
  child.stdout.on('data', (d) => (out.text += d))
  child.stderr.on('data', (d) => (out.text += d))
  const exited = new Promise((res) => child.on('exit', (code) => res(code)))
  return { child, out, exited }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function waitFor(fn, ms = 8000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (fn()) return true
    await sleep(50)
  }
  return false
}
function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

try {
  // 1. no Jupyter on PATH
  const none = launch(emptyBin)
  const noneCode = await none.exited
  ok(noneCode !== 0, 'no Jupyter: exit code is non-zero')
  ok(/pip install jupyterlab/.test(none.out.text) && /pipx install jupyterlab/.test(none.out.text), 'no Jupyter: install message printed')
  ok(!existsSync(connFile), 'no Jupyter: no connection file written')

  // 2. normal launch
  const first = launch(bin)
  const up = await waitFor(() => existsSync(connFile) && existsSync(argsFile))
  ok(up, 'launch: connection file and fake jupyter arguments appear')
  const record = JSON.parse(readFileSync(connFile, 'utf8'))
  const args = readFileSync(argsFile, 'utf8').split('\n').filter(Boolean)
  ok(args[0] === 'lab', 'launch: runs `jupyter lab`')
  ok(args.includes('--ServerApp.ip=127.0.0.1'), 'launch: bound to 127.0.0.1')
  ok(args.includes(`--ServerApp.port=${port}`), 'launch: port argument')
  ok(args.includes('--ServerApp.port_retries=0'), 'launch: no port retries')
  ok(args.includes(`--ServerApp.root_dir=${workspace}`), 'launch: root dir argument')
  ok(existsSync(workspace), 'launch: workspace folder created')
  ok(args.includes('--ServerApp.password='), 'launch: empty password argument')
  ok(!args.some((a) => /allow_origin|cors|allow_credentials/i.test(a)), 'launch: no CORS or allow_origin argument')
  ok(!args.includes('--no-browser'), 'launch: browser not suppressed')
  const tokenArg = args.find((a) => a.startsWith('--ServerApp.token='))?.slice('--ServerApp.token='.length)
  ok(typeof tokenArg === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(tokenArg), 'launch: token argument matches charset and length')
  ok(tokenArg === record.token, 'launch: token argument equals the connection file token')
  ok(first.out.text.includes(record.token), 'launch: tokenised URL line printed')
  ok(JSON.stringify(Object.keys(record).sort()) === JSON.stringify(['pid', 'root', 'startedAt', 'token', 'url']), 'file: exactly url, token, pid, root, startedAt')
  ok(record.url === `http://localhost:${port}`, 'file: url')
  ok(Number.isInteger(record.pid) && record.pid > 0 && alive(record.pid), 'file: pid is the live child')
  ok(record.root === workspace && typeof record.startedAt === 'string' && !Number.isNaN(Date.parse(record.startedAt)), 'file: root and startedAt')
  ok((statSync(connFile).mode & 0o777) === 0o600, 'file: mode 0600')
  ok((statSync(dirname(connFile)).mode & 0o777) === 0o700, 'dir: mode 0700')
  ok(/Notebooks > Open in JupyterLab/.test(first.out.text) && /4\.9\.9/.test(first.out.text), 'launch: prints version and next step')

  // 3. second launch refuses
  const second = launch(bin)
  const secondCode = await second.exited
  ok(secondCode !== 0 && /already running/.test(second.out.text), 'second launch: refuses with a message')
  ok(!second.out.text.includes(record.token), 'second launch: message does not contain the token')
  ok(existsSync(connFile) && JSON.parse(readFileSync(connFile, 'utf8')).token === record.token, 'second launch: first file left intact')

  // 4. SIGTERM cleans up
  first.child.kill('SIGTERM')
  await first.exited
  ok(!existsSync(connFile), 'SIGTERM: connection file removed')
  ok(await waitFor(() => !alive(record.pid), 5000), 'SIGTERM: child stopped')

  // 5. stale file replaced
  const staleToken = 'a'.repeat(32)
  writeFileSync(connFile, JSON.stringify({ url: `http://localhost:${port}`, token: staleToken, pid: 2147483646, root: workspace, startedAt: new Date().toISOString() }), { mode: 0o600 })
  rmSync(argsFile, { force: true })
  const third = launch(bin)
  const replaced = await waitFor(() => existsSync(argsFile) && existsSync(connFile) && JSON.parse(readFileSync(connFile, 'utf8')).token !== staleToken)
  ok(replaced, 'stale file: replaced by a fresh launch')
  const fresh = JSON.parse(readFileSync(connFile, 'utf8'))
  third.child.kill('SIGTERM')
  await third.exited
  await waitFor(() => !alive(fresh.pid), 5000)
  ok(!existsSync(connFile), 'stale file: removed again after exit')
} finally {
  rmSync(base, { recursive: true, force: true })
}

if (failures) {
  console.log(`\n${failures} check(s) failed`)
  process.exit(1)
}
console.log('\nall launcher checks passed (fake jupyter only; no real JupyterLab was run)')
