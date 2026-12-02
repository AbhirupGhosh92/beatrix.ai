#!/usr/bin/env node
// Contract check for the local JupyterLab hand-off (OpenSpec change `jupyterlab-local-sync`, design D1/D4):
// availability, host and origin matrices, file names and connection-file parsing, and push / status / pull
// against a STUB Jupyter contents API server (random loopback port, token auth) with an in-memory notebook
// service that applies the real sanitiser. No real JupyterLab, no Next server and no signed-in session is used.
// Run: node --experimental-strip-types --no-warnings scripts/check-notebook-jupyter.mjs
import assert from 'node:assert/strict'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const lib = await import(path.join(root, 'src/lib/jupyterLocal.ts'))
const core = await import(path.join(root, 'src/middleware/jupyterLocal/client.ts'))
const { sanitizeNotebook, blankNotebook, DEFAULT_NB_LIMITS } = await import(path.join(root, 'src/lib/nbformat.ts'))

let passed = 0
const ok = (name) => {
  passed++
  console.log(`ok - ${name}`)
}

// ---- availability ---------------------------------------------------------------------------------
{
  const av = lib.localHandoffAvailable
  assert.equal(av({ NODE_ENV: 'development' }), true)
  for (const env of [
    {},
    { NODE_ENV: 'production' },
    { NODE_ENV: 'test' },
    { NODE_ENV: 'Development' },
    { NODE_ENV: 'development', K_SERVICE: 'beatrix-web' },
    { NODE_ENV: 'development', K_REVISION: 'r1' },
    { NODE_ENV: 'development', K_CONFIGURATION: 'c' },
    { NODE_ENV: 'production', K_SERVICE: 'x' },
  ]) {
    assert.equal(av(env), false, JSON.stringify(env))
  }
  ok('availability matrix')
}

// ---- host and origin ------------------------------------------------------------------------------
{
  for (const h of ['localhost', 'localhost:3000', '127.0.0.1:3000', '[::1]:3000', '127.0.0.1']) {
    assert.equal(lib.isLoopbackHost(h), true, h)
  }
  for (const h of ['example.com', 'localhost.evil.com', '127.0.0.1.evil.com', 'evil.com:3000', '', null, undefined, 'localhost:abc', '0.0.0.0:3000']) {
    assert.equal(lib.isLoopbackHost(h), false, String(h))
  }
  assert.equal(lib.isSameOrigin(null, 'localhost:3000'), true)
  assert.equal(lib.isSameOrigin('http://localhost:3000', 'localhost:3000'), true)
  assert.equal(lib.isSameOrigin('http://evil.com', 'localhost:3000'), false)
  assert.equal(lib.isSameOrigin('http://localhost:3001', 'localhost:3000'), false)
  assert.equal(lib.isSameOrigin('null', 'localhost:3000'), false)
  assert.equal(lib.isSameOrigin('http://localhost:3000', null), false)
  ok('host and origin matrices')
}

// ---- file names -----------------------------------------------------------------------------------
const ID = '0f8fad5b-d9cb-469f-a165-70867728950e'
const ID2 = '1f8fad5b-d9cb-469f-a165-70867728950f'
{
  const titles = ['../x', 'a/b', '..%2f', '..\\..\\etc', 'x'.repeat(500), '', '   ', 'Привет мир', 'Ünïcode ✓', 'My Notebook!', '\0', 42, null, 'con\nfig']
  for (const t of titles) {
    const name = lib.notebookFileName(t, ID)
    assert.ok(name && lib.isSafeNotebookFileName(name), `${String(t).slice(0, 20)} -> ${name}`)
    assert.ok(!/[\\/%.]{2}|\/|\\/.test(name.replace(/\.ipynb$/, '')), name)
    assert.ok(name.endsWith(`__${ID}.ipynb`))
    assert.ok(name.split('__')[0].length <= 40)
  }
  assert.equal(lib.notebookFileName('My Notebook!', ID), `my-notebook__${ID}.ipynb`)
  assert.equal(lib.notebookFileName('', ID), `notebook__${ID}.ipynb`)
  for (const bad of ['../x', 'a/b', '', 'not-a-uuid', ID.toUpperCase(), `${ID}/..`, `${ID}\n`, null, 5]) {
    assert.equal(lib.notebookFileName('t', bad), null, String(bad))
  }
  assert.equal(lib.isSafeNotebookFileName('../x.ipynb'), false)
  assert.equal(lib.isSafeNotebookFileName(`a/b__${ID}.ipynb`), false)
  ok('slug and traversal cases yield only safe single-segment names')
}

// ---- connection file ------------------------------------------------------------------------------
const TOKEN = 'abcDEF0123456789_-xyzTOKEN'
const goodFile = (over = {}) =>
  JSON.stringify({ url: 'http://localhost:8899', token: TOKEN, pid: 123, root: '/home/me/BeatrixNotebooks', startedAt: '2026-01-01T00:00:00Z', ...over })
{
  const parsed = lib.parseConnectionFile(goodFile())
  assert.deepEqual(parsed, { url: 'http://localhost:8899', token: TOKEN, pid: 123, root: '/home/me/BeatrixNotebooks', startedAt: '2026-01-01T00:00:00Z' })
  assert.equal(lib.parseConnectionFile(goodFile({ url: 'http://127.0.0.1:8899/' })).url, 'http://127.0.0.1:8899')
  const bad = [
    { url: 'https://localhost:8899' },
    { url: 'http://example.com:8899' },
    { url: 'http://localhost.evil.com:8899' },
    { url: 'http://localhost' },
    { url: 'http://localhost:0' },
    { url: 'http://localhost:99999' },
    { url: 'http://localhost:8899/lab' },
    { url: 'http://localhost:8899/?token=x' },
    { url: 'http://user:pw@localhost:8899' },
    { url: 'http://[::1]:8899' },
    { url: 7 },
    { token: 'short' },
    { token: 'a'.repeat(129) },
    { token: 'has space has space 1234' },
    { token: 12345678901234567 },
    { pid: '123' },
    { pid: 0 },
    { pid: 1.5 },
    { root: '' },
    { root: 5 },
    { startedAt: 5 },
  ]
  for (const over of bad) assert.equal(lib.parseConnectionFile(goodFile(over)), null, JSON.stringify(over))
  for (const text of ['', 'nope', '[]', 'null', '"x"', JSON.stringify({ url: 'http://localhost:8899', token: TOKEN })]) {
    assert.equal(lib.parseConnectionFile(text), null, text)
  }
  ok('connection file parser')
}

// ---- stub Jupyter contents API --------------------------------------------------------------------
let requests = 0
const seen = [] // [method, url, authorization]
const files = new Map() // name -> { content, last_modified }
let clock = 0
const stamp = () => `2026-01-01T00:00:${String(++clock).padStart(2, '0')}Z`
const jupyter = http.createServer((req, res) => {
  requests++
  seen.push([req.method, req.url, req.headers.authorization])
  const send = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  if (req.headers.authorization !== `token ${TOKEN}`) return send(403, { message: 'Forbidden' })
  const url = new URL(req.url, 'http://x')
  if (url.pathname === '/api/status') return send(200, { started: 'now', connections: 0, kernels: 0 })
  const m = /^\/api\/contents\/([^/]+)$/.exec(url.pathname)
  if (!m) return send(404, { message: 'no' })
  const name = m[1]
  if (req.method === 'GET') {
    const f = files.get(name)
    if (!f) return send(404, { message: 'not found' })
    const model = { name, path: name, type: 'notebook', last_modified: f.last_modified, format: url.searchParams.get('content') === '0' ? null : 'json', content: url.searchParams.get('content') === '0' ? null : f.content }
    return send(200, model)
  }
  if (req.method === 'PUT') {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const parsed = JSON.parse(body)
      assert.equal(parsed.type, 'notebook')
      assert.equal(parsed.format, 'json')
      const created = !files.has(name)
      files.set(name, { content: parsed.content, last_modified: stamp() })
      send(created ? 201 : 200, { name, path: name, type: 'notebook', last_modified: files.get(name).last_modified, content: null })
    })
    return
  }
  send(405, {})
})
await new Promise((resolve) => jupyter.listen(0, '127.0.0.1', resolve))
const port = jupyter.address().port
let jupyterUp = true
const connText = () => goodFile({ url: `http://127.0.0.1:${port}` })

// ---- in-memory notebook service (real sanitiser) --------------------------------------------------
const store = new Map() // id -> { id, title, version, legacy?, unreadable?, notebook }
const putNotebook = (id, extra = {}) => store.set(id, { id, title: 'Weekly Report', description: '', status: 'draft', cellCount: 1, version: 3, createdAt: 'x', updatedAt: 'x', publishedAt: null, notebook: blankNotebook(), ...extra })
let fileReads = 0
let replaceCalls = 0
const limits = { ...DEFAULT_NB_LIMITS, maxImportBytes: 10_000 }
const serviceError = (status, message) => Object.assign(new Error(message), { status })
const depsFor = (env, over = {}) => ({
  env,
  readConnectionFile: async () => {
    fileReads++
    return jupyterUp ? connText() : null
  },
  fetch: (url, init) => fetch(url, init),
  getNotebook: async (id) => {
    const n = store.get(id)
    if (!n) throw serviceError(404, 'Notebook not found.')
    return structuredClone(n)
  },
  replaceNotebook: async (id, { notebook, version }) => {
    replaceCalls++
    const n = store.get(id)
    if (!n) throw serviceError(404, 'Notebook not found.')
    if (n.version !== version) throw serviceError(409, 'version')
    let result
    try {
      result = sanitizeNotebook(notebook, limits)
    } catch (err) {
      throw serviceError(400, err.message)
    }
    n.notebook = result.notebook
    n.version++
    return { notebook: structuredClone(n), report: result.report }
  },
  maxImportBytes: async () => limits.maxImportBytes,
  ...over,
})
const DEV = { NODE_ENV: 'development' }
const dev = depsFor(DEV)
const rejects = async (promise, status, pattern) => {
  try {
    await promise
  } catch (err) {
    assert.equal(err.status, status, `${err.status} ${err.message}`)
    if (pattern) assert.match(err.message, pattern)
    return err
  }
  assert.fail(`expected status ${status}`)
}
const noToken = (value) => assert.ok(!JSON.stringify(value).includes(TOKEN), 'token appeared in output')

try {
  // ---- availability route logic -------------------------------------------------------------------
  {
    const a = await core.jupyterAvailability(dev)
    assert.deepEqual(a, { available: true, running: true, url: `http://127.0.0.1:${port}` })
    noToken(a)
    jupyterUp = false
    assert.deepEqual(await core.jupyterAvailability(dev), { available: true, running: false })
    jupyterUp = true
    // a stale file (nothing listens) is "not running"
    const stale = depsFor(DEV, { readConnectionFile: async () => goodFile({ url: 'http://127.0.0.1:1' }) })
    assert.deepEqual(await core.jupyterAvailability(stale), { available: true, running: false })
    // a wrong token is refused by the stub: not running
    const wrong = depsFor(DEV, { readConnectionFile: async () => goodFile({ url: `http://127.0.0.1:${port}`, token: 'x'.repeat(20) }) })
    assert.deepEqual(await core.jupyterAvailability(wrong), { available: true, running: false })
    // a malformed file is "not running"
    const bad = depsFor(DEV, { readConnectionFile: async () => '{"url":"http://evil.com:1"}' })
    assert.deepEqual(await core.jupyterAvailability(bad), { available: true, running: false })
    ok('availability route logic')
  }

  // ---- deployed environment: 403 before any read or request ----------------------------------------
  {
    putNotebook(ID)
    const beforeReq = requests
    const beforeReads = fileReads
    for (const env of [{ NODE_ENV: 'production' }, { NODE_ENV: 'development', K_SERVICE: 'beatrix-web' }, {}]) {
      const d = depsFor(env)
      assert.deepEqual(await core.jupyterAvailability(d), { available: false, running: false })
      await rejects(core.pushNotebook(d, ID, false), 403)
      await rejects(core.pushNotebook(d, ID, true), 403)
      await rejects(core.syncStatus(d, ID, null), 403)
      await rejects(core.pullNotebook(d, ID, 3), 403)
    }
    assert.equal(requests, beforeReq, 'a request reached the stub')
    assert.equal(fileReads, beforeReads, 'the connection file was read')
    ok('deployed environment: 403, no file read, no request')
  }

  // ---- not running --------------------------------------------------------------------------------
  {
    jupyterUp = false
    const msg = /JupyterLab is not running\. Start it with `npm run jupyterlab`\./
    await rejects(core.pushNotebook(dev, ID, false), 503, msg)
    await rejects(core.syncStatus(dev, ID, null), 503, msg)
    await rejects(core.pullNotebook(dev, ID, 3), 503, msg)
    jupyterUp = true
    ok('not running: 503 with the start instruction')
  }

  // ---- ownership and legacy -----------------------------------------------------------------------
  {
    await rejects(core.pushNotebook(dev, ID2, false), 404)
    await rejects(core.syncStatus(dev, ID2, null), 404)
    await rejects(core.pullNotebook(dev, ID2, 3), 404)
    putNotebook(ID2, { legacy: true, notebook: undefined })
    await rejects(core.pushNotebook(dev, ID2, false), 409, /Import a \.ipynb file first/)
    store.get(ID2).legacy = undefined
    store.get(ID2).unreadable = true
    await rejects(core.syncStatus(dev, ID2, null), 409)
    store.delete(ID2)
    ok("another author's id 404; legacy and unreadable 409")
  }

  // ---- push ---------------------------------------------------------------------------------------
  const FILE = `weekly-report__${ID}.ipynb`
  let pushedAt
  const seenBefore = seen.length
  {
    const out = await core.pushNotebook(dev, ID, false)
    assert.equal(out.file, FILE)
    assert.equal(out.openUrl, `http://127.0.0.1:${port}/lab/tree/${FILE}`)
    assert.ok(typeof out.lastModified === 'string')
    pushedAt = out.lastModified
    noToken(out)
    const content = files.get(FILE).content
    assert.equal(content.nbformat, 4)
    assert.ok(Array.isArray(content.cells[0].source), 'exported as line list')
    const err = await rejects(core.pushNotebook(dev, ID, false), 409, /^exists/)
    noToken(err.message)
    const forced = await core.pushNotebook(dev, ID, true)
    assert.notEqual(forced.lastModified, pushedAt)
    pushedAt = forced.lastModified
    // every call to the stub carried the token header and only paths of the one safe file
    for (const [, , auth] of seen.slice(seenBefore)) assert.equal(auth, `token ${TOKEN}`)
    for (const [, url] of seen.slice(seenBefore)) assert.ok(/^\/api\/(status|contents\/[a-z0-9-]+__[0-9a-f-]{36}\.ipynb(\?.*)?)$/.test(url), url)
    ok('push: new, refuse existing, force')
  }

  // ---- status -------------------------------------------------------------------------------------
  {
    const same = await core.syncStatus(dev, ID, pushedAt)
    assert.deepEqual(same, { running: true, exists: true, lastModified: pushedAt, changed: false })
    files.get(FILE).last_modified = stamp()
    const changed = await core.syncStatus(dev, ID, pushedAt)
    assert.equal(changed.changed, true)
    assert.equal(changed.exists, true)
    assert.equal((await core.syncStatus(dev, ID, null)).changed, true)
    files.delete(FILE)
    assert.deepEqual(await core.syncStatus(dev, ID, pushedAt), { running: true, exists: false, lastModified: null, changed: false })
    noToken(changed)
    ok('status: changed, unchanged, missing file')
  }

  // ---- pull ---------------------------------------------------------------------------------------
  const nb = (cells, extra = {}) => ({ nbformat: 4, nbformat_minor: 5, metadata: {}, cells, ...extra })
  function code(id, source, outputs = []) {
    return { cell_type: 'code', id, metadata: {}, source, execution_count: null, outputs }
  }
  {
    await rejects(core.pullNotebook(dev, ID, 3), 404, /not in JupyterLab yet/)
    await rejects(core.pullNotebook(dev, ID, 'x'), 400)
    await rejects(core.pullNotebook(dev, ID, undefined), 400)

    // valid notebook: cells replaced, version moves on
    files.set(FILE, { content: nb([code('a', 'print(1)\n'), code('b', ['x = 2\n', 'x'])]), last_modified: stamp() })
    const out = await core.pullNotebook(dev, ID, 3)
    assert.equal(out.notebook.version, 4)
    assert.equal(out.notebook.notebook.cells.length, 2)
    assert.equal(out.report.cells, 2)
    assert.equal(out.lastModified, files.get(FILE).last_modified)
    noToken(out)

    // version conflict: the site moved on, nothing replaced
    const calls = replaceCalls
    await rejects(core.pullNotebook(dev, ID, 3), 409, /changed on the site/)
    assert.equal(replaceCalls, calls)

    // hostile outputs dropped with notices
    files.set(FILE, {
      content: nb([
        code('h', 'x', [
          { output_type: 'display_data', data: { 'text/html': '<script>alert(1)</script>' }, metadata: {} },
          { output_type: 'display_data', data: { 'image/svg+xml': '<svg onload="alert(1)"/>' }, metadata: {} },
          { output_type: 'display_data', data: { 'application/javascript': 'alert(1)', 'text/plain': 'ok' }, metadata: {} },
        ]),
      ]),
      last_modified: stamp(),
    })
    const hostile = await core.pullNotebook(dev, ID, 4)
    assert.ok(hostile.report.outputsRemoved >= 1, JSON.stringify(hostile.report))
    const dumped = JSON.stringify(hostile.notebook.notebook)
    assert.ok(!dumped.includes('<script') && !dumped.includes('onload') && !dumped.includes('alert(1)'), dumped)

    // invalid file: rejected with the sanitiser's message, previous content and version kept
    const before = JSON.stringify(store.get(ID))
    files.set(FILE, { content: { nbformat: 3, cells: [] }, last_modified: stamp() })
    const e1 = await rejects(core.pullNotebook(dev, ID, 5), 400)
    assert.ok(e1.message.length > 0)
    files.set(FILE, { content: { cells: 'nope' }, last_modified: stamp() })
    await rejects(core.pullNotebook(dev, ID, 5), 400)
    assert.equal(JSON.stringify(store.get(ID)), before, 'previous content changed')

    // oversized: 413 naming the limit, nothing replaced
    const calls2 = replaceCalls
    files.set(FILE, { content: nb([code('big', 'y'.repeat(30_000))]), last_modified: stamp() })
    const big = await rejects(core.pullNotebook(dev, ID, 5), 413, /limit of 0\.0 MB|limit of .* MB \(maxImportBytes\)/)
    assert.ok(/maxImportBytes/.test(big.message))
    assert.equal(replaceCalls, calls2)
    assert.equal(JSON.stringify(store.get(ID)), before)
    ok('pull: valid, hostile outputs dropped, invalid kept, oversized 413, conflict 409')
  }
} finally {
  jupyter.close()
}

console.log(`\n${passed} groups passed`)
