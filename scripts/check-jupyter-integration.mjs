// Integration check: the connection file written by the launcher (scripts/jupyterlab/start.mjs, run with a
// fake `jupyter`) is accepted by the site server's parser (src/lib/jupyterLocal.ts). Run:
// node --experimental-strip-types --no-warnings scripts/check-jupyter-integration.mjs
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CONNECTION_DIR, CONNECTION_FILE, parseConnectionFile } from '../src/lib/jupyterLocal.ts'

const home = mkdtempSync(join(tmpdir(), 'jl-int-'))
const bin = join(home, 'bin')
mkdirSync(bin)
writeFileSync(join(bin, 'jupyter'), '#!/bin/sh\ncase " $* " in *" --version "*) echo 9.9.9; exit 0;; esac\nexec sleep 30\n')
chmodSync(join(bin, 'jupyter'), 0o755)
const file = join(home, CONNECTION_DIR, CONNECTION_FILE)

const child = spawn(process.execPath, ['scripts/jupyterlab/start.mjs'], {
  env: { ...process.env, HOME: home, USERPROFILE: home, PATH: `${bin}:${process.env.PATH}`, BEATRIX_NOTEBOOK_DIR: join(home, 'nb') },
  stdio: 'ignore',
})
try {
  for (let i = 0; i < 100 && !existsSync(file); i++) await new Promise((r) => setTimeout(r, 100))
  assert.ok(existsSync(file), 'the launcher wrote the connection file')
  const parsed = parseConnectionFile(readFileSync(file, 'utf8'))
  assert.ok(parsed, "the site server's parser accepts the launcher's connection file")
  assert.match(parsed.url, /^http:\/\/localhost:\d+$/)
  console.log('launcher connection file is accepted by the site parser')
} finally {
  child.kill('SIGTERM')
  await new Promise((r) => setTimeout(r, 500))
  rmSync(home, { recursive: true, force: true })
}
