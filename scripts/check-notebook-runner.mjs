// Contract check for the notebook runner (OpenSpec change `notebooks`, tasks 4.1 to 4.3).
// Run: node --experimental-strip-types --no-warnings scripts/check-notebook-runner.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { localRunnerAvailable, isLoopbackHost, isSameOrigin } from '../src/lib/notebookRunnerEnv.ts'
import { createLocalRunner } from '../src/middleware/notebookRunner/local.ts'

let failures = 0
const check = async (name, fn) => {
  try {
    await fn()
    console.log(`ok   ${name}`)
  } catch (err) {
    failures++
    console.log(`FAIL ${name}\n     ${err instanceof Error ? err.message : err}`)
  }
}

// ---- availability matrix (pure) ----
await check('availability matrix', () => {
  assert.equal(localRunnerAvailable({ NODE_ENV: 'development' }, 'darwin'), true)
  assert.equal(localRunnerAvailable({ NODE_ENV: 'development' }, 'linux'), true)
  for (const env of [{ NODE_ENV: 'production' }, { NODE_ENV: 'test' }, {}, { NODE_ENV: '' }, { NODE_ENV: 'Development' }]) {
    assert.equal(localRunnerAvailable(env, 'darwin'), false, JSON.stringify(env))
  }
  for (const marker of ['K_SERVICE', 'K_REVISION', 'K_CONFIGURATION']) {
    assert.equal(localRunnerAvailable({ NODE_ENV: 'development', [marker]: 'x' }, 'linux'), false, marker)
  }
  assert.equal(localRunnerAvailable({ NODE_ENV: 'development' }, 'win32'), false)
  assert.equal(localRunnerAvailable({ NODE_ENV: 'production', K_SERVICE: 'x' }, 'linux'), false)
})

await check('loopback host matrix', () => {
  for (const h of ['localhost', 'localhost:3000', '127.0.0.1', '127.0.0.1:3000', '[::1]:3000', '[::1]']) {
    assert.equal(isLoopbackHost(h), true, h)
  }
  for (const h of ['example.com', 'localhost.evil.com', '127.0.0.1.evil.com', '192.168.1.5:3000', '0.0.0.0:3000', '', null, undefined, 'evil.com/localhost', 'localhost:abc']) {
    assert.equal(isLoopbackHost(h), false, String(h))
  }
})

await check('same-origin matrix', () => {
  assert.equal(isSameOrigin(null, 'localhost:3000'), true)
  assert.equal(isSameOrigin('http://localhost:3000', 'localhost:3000'), true)
  assert.equal(isSameOrigin('http://evil.com', 'localhost:3000'), false)
  assert.equal(isSameOrigin('http://localhost:3001', 'localhost:3000'), false)
  assert.equal(isSameOrigin('null', 'localhost:3000'), false)
})

// ---- the kernel, through the local runner ----
const py = spawnSync('python3', ['--version'])
if (py.error || py.status !== 0) {
  console.log('SKIP kernel checks: python3 is not installed')
  process.exit(failures ? 1 : 0)
}

process.env.FUNCTIONS_CALLER_SERVICE_ACCOUNT = 'secret@example.iam.gserviceaccount.com'
process.env.GOOGLE_APPLICATION_CREDENTIALS = '/secret/path.json'
const runner = createLocalRunner({ kernelPath: new URL('./notebook-kernel/kernel.py', import.meta.url).pathname })
const limits = { maxOutputTextBytes: 200_000, maxImageBytes: 1_000_000, maxImagesPerCell: 10, maxTableRows: 200, maxTableColumns: 50 }
const ctx = { email: 'a@example.com', notebookId: 'draft-check' }
let n = 0
const run = (code, extra = {}, c = ctx) =>
  runner.run(c, { cellId: `c${++n}`, code, timeoutMs: 20_000, limits, maxKernels: 2, ...extra })
const text = (res, type) => res.outputs.filter((o) => o.type === type)

try {
  await check('print(1 + 1) -> 2', async () => {
    const r = await run('print(1 + 1)')
    assert.equal(r.status, 'ok')
    assert.deepEqual(text(r, 'stream').map((o) => o.text), ['2\n'])
    assert.equal(typeof r.executionCount, 'number')
  })

  await check('state is kept between cells and last expression is a result', async () => {
    await run('x = 3')
    const r = await run('print(x)\nx * 2')
    assert.deepEqual(text(r, 'stream').map((o) => o.text), ['3\n'])
    assert.deepEqual(text(r, 'result').map((o) => o.text), ['6'])
  })

  await check('error then the next cell still runs, without kernel frames', async () => {
    const r = await run('1/0')
    assert.equal(r.status, 'error')
    const e = text(r, 'error')[0]
    assert.equal(e.name, 'ZeroDivisionError')
    assert.ok(!e.traceback.includes('kernel.py'), e.traceback)
    const r2 = await run('print("still alive", x)')
    assert.equal(r2.status, 'ok')
    assert.match(text(r2, 'stream')[0].text, /still alive 3/)
  })

  await check('syntax error is an error output', async () => {
    const r = await run('def (')
    assert.equal(r.status, 'error')
    assert.equal(text(r, 'error')[0].name, 'SyntaxError')
  })

  await check('os.system and stdout noise do not corrupt the protocol', async () => {
    const r = await run('import os, sys\nos.system("echo hi")\nsys.__stdout__.write("raw\\n")\nos.write(1, b"fd1\\n")\nprint("after")')
    assert.equal(r.status, 'ok')
    const all = text(r, 'stream').map((o) => o.text).join('')
    assert.match(all, /hi/)
    assert.match(all, /after/)
    const r2 = await run('print("next")')
    assert.deepEqual(text(r2, 'stream').map((o) => o.text), ['next\n'])
  })

  await check('user code cannot read the request stream', async () => {
    const r = await run('import os\nos.system("cat > /dev/null")\nprint("ok")')
    assert.equal(r.status, 'ok')
  })

  await check('large output is cut with a notice', async () => {
    const r = await run('print("x" * 10**6)')
    assert.equal(r.status, 'ok')
    const s = text(r, 'stream')[0]
    assert.ok(Buffer.byteLength(s.text) <= limits.maxOutputTextBytes)
    assert.match(text(r, 'notice')[0].text, /cut/i)
  })

  await check('script text stays a plain stream output', async () => {
    const r = await run('print("<script>alert(1)</script>")')
    assert.deepEqual(r.outputs, [{ type: 'stream', name: 'stdout', text: '<script>alert(1)</script>\n' }])
  })

  await check('objects with _repr_html_ show their plain repr', async () => {
    const r = await run('class H:\n    def _repr_html_(self): return "<script>1</script>"\n    def __repr__(self): return "H()"\nH()')
    assert.deepEqual(text(r, 'result').map((o) => o.text), ['H()'])
    assert.ok(r.outputs.every((o) => ['stream', 'result', 'error', 'table', 'image', 'notice'].includes(o.type)))
  })

  await check('environment is scrubbed', async () => {
    const r = await run('import os\nprint(sorted(os.environ))')
    const keys = text(r, 'stream')[0].text
    assert.ok(!keys.includes('FUNCTIONS_CALLER_SERVICE_ACCOUNT'), keys)
    assert.ok(!keys.includes('GOOGLE_APPLICATION_CREDENTIALS'), keys)
    assert.ok(keys.includes('MPLBACKEND'))
  })

  await check('interrupt of while True stops within 3 s and keeps state', async () => {
    const pending = run('y = 41\nwhile True: pass')
    await new Promise((r) => setTimeout(r, 800))
    const started = Date.now()
    await runner.interrupt(ctx)
    const r = await pending
    assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`)
    assert.equal(r.status, 'interrupted')
    const r2 = await run('print(y + 1, x)')
    assert.match(text(r2, 'stream')[0].text, /42 3/)
  })

  await check('a second run on a busy kernel is a 409', async () => {
    const pending = run('import time; time.sleep(1.5)')
    await new Promise((r) => setTimeout(r, 300))
    await assert.rejects(run('1'), (e) => e.status === 409)
    await pending
  })

  await check('timeout returns "timeout" and the kernel is reusable', async () => {
    const started = Date.now()
    const r = await run('while True: pass', { timeoutMs: 2000 })
    assert.equal(r.status, 'timeout')
    assert.ok(Date.now() - started < 5000)
    const r2 = await run('print(x)')
    assert.match(text(r2, 'stream')[0].text, /3/)
  })

  await check('restart drops state', async () => {
    await runner.restart(ctx)
    const r = await run('print(x)')
    assert.equal(r.status, 'error')
    assert.equal(text(r, 'error')[0].name, 'NameError')
  })

  await check('maxKernels is enforced (idle kernel evicted, all busy refused)', async () => {
    const a = { email: 'a@example.com', notebookId: 'draft-a' }
    const b = { email: 'a@example.com', notebookId: 'draft-b' }
    const c = { email: 'a@example.com', notebookId: 'draft-c' }
    for (const k of [ctx, a, b, c]) await runner.restart(k)
    const pa = run('import time; time.sleep(1.5)', {}, a)
    const pb = run('import time; time.sleep(1.5)', {}, b)
    await new Promise((r) => setTimeout(r, 300))
    await assert.rejects(run('1', {}, c), (e) => e.status === 429)
    await Promise.all([pa, pb])
    const r = await run('print("evicted ok")', {}, c)
    assert.equal(r.status, 'ok')
  })

  await check('a different user with the same notebook id has a separate kernel', async () => {
    await run('who = "a"', {}, ctx)
    const r = await run('print("who" in globals())', {}, { email: 'b@example.com', notebookId: ctx.notebookId })
    assert.match(text(r, 'stream')[0].text, /False/)
  })
} finally {
  for (const id of ['draft-check', 'draft-a', 'draft-b', 'draft-c']) {
    await runner.restart({ email: 'a@example.com', notebookId: id })
  }
  await runner.restart({ email: 'b@example.com', notebookId: 'draft-check' })
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll notebook runner checks passed')
process.exit(failures ? 1 : 0)
