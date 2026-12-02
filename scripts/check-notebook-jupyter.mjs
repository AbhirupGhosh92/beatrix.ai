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
const { endpointFromParts: endpointParts } = await import(path.join(root, 'src/lib/jupyterAddress.ts'))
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

// What Jupyter Server's ContentsHandler.get rejects with 400, so a call the real server would refuse fails here too:
// `type` must be absent or directory/file/notebook, `format` absent or text/base64 (NOT json: json is only the
// PUT body format of a notebook), `content` absent or 0/1.
const rejectLikeJupyter = (req, url, send) => {
  if (req.method !== 'GET' || !url.pathname.includes('/api/contents')) return false
  const q = url.searchParams
  const type = q.get('type')
  const format = q.get('format')
  const content = q.get('content')
  if (type !== null && !['directory', 'file', 'notebook'].includes(type)) return send(400, { message: `Unknown type specified: ${type}`, reason: null }) || true
  if (format !== null && !['text', 'base64'].includes(format)) return send(400, { message: `Format ${JSON.stringify(format)} is invalid`, reason: null }) || true
  if (content !== null && !['0', '1'].includes(content)) return send(400, { message: `Content ${JSON.stringify(content)} is invalid`, reason: null }) || true
  return false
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
  if (rejectLikeJupyter(req, url, send)) return
  if (url.pathname === '/api/status') return send(200, { started: 'now', connections: 0, kernels: 0 })
  const m = /^\/api\/contents\/([^/]+)$/.exec(url.pathname)
  if (!m) return send(404, { message: 'no' })
  const name = decodeURIComponent(m[1])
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
    assert.deepEqual(a, { available: true, running: true, source: 'launcher', url: `http://127.0.0.1:${port}` })
    noToken(a)
    jupyterUp = false
    assert.deepEqual(await core.jupyterAvailability(dev), { available: true, running: false, source: null })
    jupyterUp = true
    // a stale file (nothing listens) is "not running"
    const stale = depsFor(DEV, { readConnectionFile: async () => goodFile({ url: 'http://127.0.0.1:1' }) })
    assert.deepEqual(await core.jupyterAvailability(stale), { available: true, running: false, source: null })
    // a wrong token is refused by the stub: not running
    const wrong = depsFor(DEV, { readConnectionFile: async () => goodFile({ url: `http://127.0.0.1:${port}`, token: 'x'.repeat(20) }) })
    assert.deepEqual(await core.jupyterAvailability(wrong), { available: true, running: false, source: null })
    // a malformed file is "not running"
    const bad = depsFor(DEV, { readConnectionFile: async () => '{"url":"http://evil.com:1"}' })
    assert.deepEqual(await core.jupyterAvailability(bad), { available: true, running: false, source: null })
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

  // ---- chosen file names --------------------------------------------------------------------------
  {
    const ID3 = '2f8fad5b-d9cb-469f-a165-70867728950a'
    const base = `http://127.0.0.1:${port}`
    // name helpers
    assert.equal(lib.fileNameFor({ title: 'Weekly Report', id: ID }), `weekly-report__${ID}.ipynb`)
    for (const none of [undefined, null, '']) assert.equal(lib.fileNameFor({ title: 'Weekly Report', id: ID, fileName: none }), `weekly-report__${ID}.ipynb`)
    assert.equal(lib.fileNameFor({ title: 't', id: ID, fileName: 'agent_loop.ipynb' }), 'agent_loop.ipynb')
    const invalidNames = ['../x.ipynb', 'a/b.ipynb', '.hidden.ipynb', `x__${ID}.ipynb`, 'agent_loop', 'Agent.IPYNB', ' a.ipynb', 'a\\b.ipynb', 5, {}, ['a.ipynb']]
    for (const bad of invalidNames) assert.equal(lib.fileNameFor({ title: 't', id: ID, fileName: bad }), null, JSON.stringify(bad))
    assert.equal(lib.isSafeNotebookFileName('agent_loop.ipynb'), true)
    assert.equal(lib.isSafeNotebookFileName('Agent Loop 2.ipynb'), true)
    assert.equal(lib.isSafeNotebookFileName('../x.ipynb'), false)
    ok('fileNameFor: chosen, automatic, invalid')

    // chosen name used by push, status, pull and the open link
    putNotebook(ID3, { fileName: 'agent_loop.ipynb' })
    const out = await core.pushNotebook(dev, ID3, false)
    assert.equal(out.file, 'agent_loop.ipynb')
    assert.equal(out.openUrl, `${base}/lab/tree/agent_loop.ipynb`)
    assert.ok(files.has('agent_loop.ipynb'))
    assert.deepEqual(await core.syncStatus(dev, ID3, out.lastModified), { running: true, exists: true, lastModified: out.lastModified, changed: false })
    const pulled = await core.pullNotebook(dev, ID3, 3)
    assert.ok(pulled.lastModified)
    await rejects(core.pushNotebook(dev, ID3, false), 409, /^exists/)
    await core.pushNotebook(dev, ID3, true)
    ok('chosen name: push, status, pull, open link, existing file refused until force')

    // a name with spaces is percent-encoded in the request path and the link
    store.get(ID3).fileName = 'Agent Loop 2.ipynb'
    const from = seen.length
    const oldContent = files.get('agent_loop.ipynb')
    const spaced = await core.pushNotebook(dev, ID3, false)
    assert.equal(spaced.file, 'Agent Loop 2.ipynb')
    assert.equal(spaced.openUrl, `${base}/lab/tree/Agent%20Loop%202.ipynb`)
    assert.ok(files.has('Agent Loop 2.ipynb'), 'the stub got the decoded single segment')
    const mine = seen.slice(from).filter(([, url]) => url.startsWith('/api/contents/'))
    assert.ok(mine.length > 0)
    for (const [method, url] of mine) {
      assert.ok(url.startsWith('/api/contents/Agent%20Loop%202.ipynb'), url)
      assert.ok(!/\.\.|%2f|%5c/i.test(url) && url.split('?')[0].split('/').length === 4, url)
      assert.ok(method === 'GET' || method === 'PUT')
    }
    // rename: the old file is untouched (no request names it, same stored entry)
    assert.ok(mine.every(([, url]) => !url.includes('agent_loop')), 'a request touched the old file')
    assert.equal(files.get('agent_loop.ipynb'), oldContent, 'the old file was replaced')
    assert.deepEqual((await core.syncStatus(dev, ID3, spaced.lastModified)).exists, true)
    ok('name with spaces is percent-encoded; rename pushes a second file and leaves the old one untouched')

    // an invalid stored name: 409, zero requests, zero connection-file reads
    for (const bad of invalidNames) {
      store.get(ID3).fileName = bad
      const r0 = requests
      const f0 = fileReads
      for (const op of [() => core.pushNotebook(dev, ID3, true), () => core.syncStatus(dev, ID3, null), () => core.pullNotebook(dev, ID3, store.get(ID3).version)]) {
        await rejects(op(), 409, /^This notebook's file name is not valid\. Choose another\.$/)
      }
      assert.equal(requests, r0, `a request reached the stub for ${JSON.stringify(bad)}`)
      assert.equal(fileReads, f0, `the connection file was read for ${JSON.stringify(bad)}`)
    }
    files.delete('agent_loop.ipynb')
    files.delete('Agent Loop 2.ipynb')
    store.delete(ID3)
    ok('invalid stored names: 409 before any request or connection-file read')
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
  // ---- owner-entered address (OpenSpec change `jupyterlab-endpoint`) --------------------------------
  {
    const TOKEN2 = 'enteredTOKEN-2_secret.xyz'
    const BASE_PATH = '/jupyter'
    const stub2Files = new Map()
    let stub2Requests = 0
    const stub2Seen = []
    const stub2 = http.createServer((req, res) => {
      stub2Requests++
      stub2Seen.push([req.method, req.url, req.headers.authorization])
      const send = (status, body) => {
        res.writeHead(status, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(body))
      }
      if (req.headers.authorization !== `token ${TOKEN2}`) return send(403, { message: 'Forbidden' })
      const url = new URL(req.url, 'http://x')
  if (rejectLikeJupyter(req, url, send)) return
      if (!url.pathname.startsWith(`${BASE_PATH}/`)) return send(404, { message: 'no' })
      const sub = url.pathname.slice(BASE_PATH.length)
      if (sub === '/api/status') return send(200, { started: 'now' })
      const m = /^\/api\/contents\/([^/]+)$/.exec(sub)
      if (!m) return send(404, {})
      const name = m[1]
      if (req.method === 'GET') {
        const f = stub2Files.get(name)
        if (!f) return send(404, {})
        return send(200, { name, type: 'notebook', last_modified: f.last_modified, content: url.searchParams.get('content') === '0' ? null : f.content })
      }
      let body = ''
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        const parsed = JSON.parse(body)
        const created = !stub2Files.has(name)
        stub2Files.set(name, { content: parsed.content, last_modified: stamp() })
        send(created ? 201 : 200, { name, type: 'notebook', last_modified: stub2Files.get(name).last_modified, content: null })
      })
    })
    await new Promise((resolve) => stub2.listen(0, '127.0.0.1', resolve))
    const port2 = stub2.address().port
    // a stub that redirects everything (a redirect must be refused, not followed)
    let redirectHits = 0
    const redirector = http.createServer((req, res) => {
      redirectHits++
      res.writeHead(302, { Location: `http://127.0.0.1:${port}/api/status` })
      res.end()
    })
    await new Promise((resolve) => redirector.listen(0, '127.0.0.1', resolve))
    const portR = redirector.address().port

    try {
      const base2 = `http://127.0.0.1:${port2}${BASE_PATH}`
      const HOST = 'localhost:3000'
      const withEntered = (env, over = {}, base = base2, token = TOKEN2, host = HOST) =>
        core.applyEnteredEndpoint(depsFor(env, over), { base, token, host })
      const noSecrets = (value) => {
        const text = typeof value === 'string' ? value : JSON.stringify(value)
        assert.ok(!text.includes(TOKEN) && !text.includes(TOKEN2), 'a token appeared in output')
      }
      const FILE2 = `weekly-report__${ID}.ipynb`

      // entered headers take precedence over a launcher file that points at the other stub
      putNotebook(ID, { version: 3, notebook: blankNotebook() })
      jupyterUp = true
      const readsBefore = fileReads
      const entered = withEntered(DEV)
      assert.equal(fileReads, readsBefore, 'resolving the headers must not read the file')
      const a = await core.jupyterAvailability(entered)
      assert.deepEqual(a, { available: true, running: true, source: 'entered', url: base2 })
      noSecrets(a)
      assert.equal(fileReads, readsBefore, 'the launcher file was read although an address was entered')
      const stub1Before = requests
      const push = await core.pushNotebook(entered, ID, false)
      assert.equal(push.file, FILE2)
      assert.equal(push.openUrl, `${base2}/lab/tree/${FILE2}`)
      assert.ok(!push.openUrl.includes('token'))
      noSecrets(push)
      assert.ok(stub2Files.has(FILE2), 'file written to the entered JupyterLab')
      assert.equal(requests, stub1Before, 'the launcher stub was used although an address was entered')
      assert.equal(fileReads, readsBefore)
      for (const [, url, auth] of stub2Seen) {
        assert.equal(auth, `token ${TOKEN2}`)
        assert.ok(/^\/jupyter\/api\/(status|contents\/[a-z0-9-]+__[0-9a-f-]{36}\.ipynb(\?.*)?)$/.test(url), url)
      }
      const st = await core.syncStatus(entered, ID, push.lastModified)
      assert.deepEqual(st, { running: true, exists: true, lastModified: push.lastModified, changed: false })
      stub2Files.get(FILE2).last_modified = stamp()
      assert.equal((await core.syncStatus(entered, ID, push.lastModified)).changed, true)
      stub2Files.set(FILE2, { content: { nbformat: 4, nbformat_minor: 5, metadata: {}, cells: [{ cell_type: 'code', id: 'z', metadata: {}, source: 'print(2)\n', execution_count: null, outputs: [] }] }, last_modified: stamp() })
      const pulled = await core.pullNotebook(entered, ID, 3)
      assert.equal(pulled.notebook.notebook.cells.length, 1)
      noSecrets(pulled)
      ok('entered address wins over a launcher file; push, status, pull use its base path and token')

      // the launcher file alone still works when nothing is entered
      const noHeaders = core.applyEnteredEndpoint(dev, { base: null, token: null, host: HOST })
      assert.equal(noHeaders, dev)
      assert.equal((await core.jupyterAvailability(noHeaders)).source, 'launcher')
      ok('no headers: the launcher file as before')

      // no silent fallback when the entered one is down, wrong token or redirecting
      const down = withEntered(DEV, {}, 'http://127.0.0.1:1')
      const rb = fileReads
      const requestsBefore = requests
      const downAvail = await core.jupyterAvailability(down)
      assert.deepEqual(downAvail, { available: true, running: false, source: 'entered', url: 'http://127.0.0.1:1' })
      for (const op of [() => core.pushNotebook(down, ID, false), () => core.syncStatus(down, ID, null), () => core.pullNotebook(down, ID, 4)]) {
        const err = await rejects(op(), 503, /^Cannot reach the JupyterLab at http:\/\/127\.0\.0\.1:1$/)
        noSecrets(err.message)
      }
      assert.equal(fileReads, rb, 'fell back to the launcher file')
      assert.equal(requests, requestsBefore, 'fell back to the launcher stub')
      const wrongToken = withEntered(DEV, {}, base2, 'wrongTOKEN-xxxxxxxx')
      const err2 = await rejects(core.syncStatus(wrongToken, ID, null), 503, /^Cannot reach the JupyterLab at http:\/\/127\.0\.0\.1:\d+\/jupyter$/)
      assert.ok(!err2.message.includes('wrongTOKEN'))
      assert.equal(requests, requestsBefore)
      const redirected = withEntered(DEV, {}, `http://127.0.0.1:${portR}`)
      const err3 = await rejects(core.pushNotebook(redirected, ID, true), 503, /^Cannot reach the JupyterLab at /)
      noSecrets(err3.message)
      assert.equal(requests, requestsBefore, 'a redirect was followed')
      assert.ok(redirectHits >= 1)
      ok('entered address down, wrong token or redirecting: 503 naming only the base, no fallback, no redirect followed')

      // fetch errors never carry the token (a failing fetch whose message holds it)
      const leaky = withEntered(DEV, {
        fetch: async (url, init) => {
          throw new Error(`boom ${url} ${init?.headers?.Authorization}`)
        },
      })
      const err4 = await rejects(core.pushNotebook(leaky, ID, true), 503)
      noSecrets(err4.message)
      assert.ok(!/boom/.test(err4.message))
      ok('thrown fetch errors are replaced by a fixed message')

      // invalid headers: 400, a fixed reason, never the value
      const bad = [
        ['http://evil.com', TOKEN2],
        ['http://localhost.evil.com:9000', TOKEN2],
        ['http://localhost@evil.com', TOKEN2],
        ['http://localhost:9000/lab', TOKEN2],
        ['http://localhost:9000', 'short'],
        ['http://localhost:9000', 'a b c d e f g h i'],
        ['ftp://localhost:9000', TOKEN2],
        ['http://localhost:9000?token=aaaaaaaaaa', TOKEN2],
        ['http://localhost:9000', null],
        [null, TOKEN2],
      ]
      for (const [b, t] of bad) {
        let thrown
        try {
          core.applyEnteredEndpoint(depsFor(DEV), { base: b, token: t, host: HOST })
        } catch (err) {
          thrown = err
        }
        assert.ok(thrown instanceof core.JupyterError, `${b} ${t}`)
        assert.equal(thrown.status, 400)
        assert.match(thrown.message, /^The JupyterLab address is not valid\. /)
        if (b) assert.ok(!thrown.message.includes('evil') && !thrown.message.includes('aaaaaaaaaa'), thrown.message)
        if (t && t.length > 3) assert.ok(!thrown.message.includes(t), thrown.message)
      }
      ok('invalid headers: 400 with a fixed reason, never the value')

      // the site's own port is refused
      assert.throws(() => core.applyEnteredEndpoint(depsFor(DEV), { base: 'http://localhost:3000', token: TOKEN2, host: 'localhost:3000' }), (e) => e.status === 400 && /itself/.test(e.message))
      assert.throws(() => core.applyEnteredEndpoint(depsFor(DEV), { base: 'http://127.0.0.1:3000/jupyter', token: TOKEN2, host: '127.0.0.1:3000' }), (e) => e.status === 400)
      ok("the site's own port is refused")

      // deployed environment: 403 before any header parse, file read or request
      {
        let parses = 0
        const counting = (base, token) => {
          parses++
          return endpointParts(base, token)
        }
        const reqs = requests + stub2Requests
        const reads = fileReads
        for (const env of [{ NODE_ENV: 'production' }, { NODE_ENV: 'development', K_SERVICE: 'beatrix-web' }, {}]) {
          for (const input of [{ base: base2, token: TOKEN2, host: HOST }, { base: 'garbage', token: 'x', host: HOST }, { base: null, token: null, host: HOST }]) {
            assert.throws(() => core.applyEnteredEndpoint(depsFor(env, { parseEndpoint: counting }), input), (e) => e.status === 403)
          }
          const d = depsFor(env, { parseEndpoint: counting })
          await rejects(core.checkAddress(d, `${base2}/lab?token=${TOKEN2}`, HOST), 403)
          await rejects(core.pushNotebook(d, ID, true), 403)
        }
        assert.equal(parses, 0, 'a header was parsed on a deployed environment')
        assert.equal(fileReads, reads, 'the file was read on a deployed environment')
        assert.equal(requests + stub2Requests, reqs, 'a request was made on a deployed environment')
        ok('deployed environment: 403 before any header parse, file read or request')
      }

      // check route logic
      {
        const before2 = stub2Requests
        const r = await core.checkAddress(dev, `${base2}/lab/tree/x.ipynb?token=${TOKEN2}&other=1#frag`, HOST)
        assert.deepEqual(r, { ok: true, base: base2 })
        noSecrets(r)
        assert.equal(stub2Requests, before2 + 1)
        assert.equal(stub2Seen.at(-1)[1], '/jupyter/api/status')
        assert.equal(stub2Seen.at(-1)[2], `token ${TOKEN2}`)
        const e1 = await rejects(core.checkAddress(dev, `${base2}/lab?token=wrongTOKEN-xxxxxxxx`, HOST), 400, /did not accept the token/)
        assert.ok(!e1.message.includes('wrongTOKEN'))
        const e2 = await rejects(core.checkAddress(dev, `http://127.0.0.1:1/lab?token=${TOKEN2}`, HOST), 503, /^Cannot reach the JupyterLab at http:\/\/127\.0\.0\.1:1$/)
        noSecrets(e2.message)
        const e3 = await rejects(core.checkAddress(dev, `http://evil.com:9000/lab?token=${TOKEN2}`, HOST), 400, /^The JupyterLab address is not valid\. Only a JupyterLab on this computer/)
        noSecrets(e3.message)
        assert.ok(!e3.message.includes('evil'))
        await rejects(core.checkAddress(dev, `http://localhost:3000/lab?token=${TOKEN2}`, HOST), 400, /itself/)
        await rejects(core.checkAddress(dev, `http://127.0.0.1:${portR}/lab?token=${TOKEN2}`, HOST), 503)
        await rejects(core.checkAddress(dev, 'nope', HOST), 400)
        await rejects(core.checkAddress(dev, undefined, HOST), 400)
        const leakyFetch = async (u, i) => {
          throw new Error(`${u} ${i?.headers?.Authorization}`)
        }
        const e4 = await rejects(core.checkAddress(depsFor(DEV, { fetch: leakyFetch }), `${base2}/lab?token=${TOKEN2}`, HOST), 503)
        noSecrets(e4.message)
        ok('check route logic: ok, rejected token, unreachable, invalid, other host, own port, redirect; no token in any message')
      }

      // ---- what a real Jupyter Server can answer that the happy-path stub does not -----------------
      {
        let mode = 'ok'
        const seen3 = []
        const stub3 = http.createServer((req, res) => {
          seen3.push(`${req.method} ${req.url}`)
          const send = (status, body, headers = {}) => {
            res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
            res.end(typeof body === 'string' ? body : JSON.stringify(body))
          }
          const url = new URL(req.url, 'http://x')
  if (rejectLikeJupyter(req, url, send)) return
          if (url.pathname === '/api/status') return mode === 'no-status' ? send(404, {}) : send(200, { started: 'now' })
          if (url.pathname === '/api/contents' && mode === 'no-status') return send(200, { type: 'directory', content: [] })
          if (/^\/api\/contents\/[^/]+$/.test(url.pathname)) {
            if (mode === 'forbidden') return send(403, { message: `Forbidden: bad token ${TOKEN2} for this server` })
            if (mode === 'bad-request') return send(400, { message: `Format "json" is invalid`, reason: null })
            if (mode === 'long-reason') return send(400, { message: 'x'.repeat(500) })
            if (mode === 'odd-reason') return send(400, { message: ['not', 'a', 'string'], detail: 'secret-body-text' })
            if (mode === 'html-4xx') return send(404 + 5, '<html>secret-body-text</html>', { 'Content-Type': 'text/html' })
            if (mode === 'error') return send(500, { message: 'secret-body-text' })
            if (mode === 'html') return send(200, '<html>secret-body-text</html>', { 'Content-Type': 'text/html' })
            if (mode === 'directory') return send(200, { type: 'directory', last_modified: stamp() })
            if (mode === 'no-time') return send(200, { type: 'notebook' })
            if (mode === 'array') return send(200, '[1,2]')
            if (mode === 'put-forbidden' && req.method === 'PUT') return send(403, {})
            if (mode === 'missing') return send(404, {})
            if (req.method === 'PUT') {
              req.resume()
              return send(201, { type: 'notebook', last_modified: stamp() })
            }
            return send(200, { type: 'notebook', last_modified: stamp(), content: { nbformat: 4, nbformat_minor: 5, metadata: {}, cells: [] } })
          }
          return send(404, {})
        })
        await new Promise((resolve) => stub3.listen(0, '127.0.0.1', resolve))
        const base3 = `http://127.0.0.1:${stub3.address().port}`
        try {
          putNotebook(ID, { version: 3, notebook: blankNotebook() })
          const e = withEntered(DEV, {}, base3, TOKEN2)
          const FILE3 = `weekly-report__${ID}.ipynb`
          const diag = async (call, status, pattern, absent = []) => {
            const err = await rejects(call, status, pattern)
            noSecrets(err.message)
            assert.ok(!err.message.includes('secret-body-text'), 'a response body appeared in a message')
            assert.ok(!/npm run jupyterlab/.test(err.message), 'launcher advice for an entered address')
            for (const text of absent) assert.ok(!err.message.includes(text), text)
            return err
          }
          mode = 'forbidden'
          await diag(core.syncStatus(e, ID, null), 503, new RegExp(`^The JupyterLab at ${base3.replace(/[.]/g, '\\.')} answered HTTP 403 to GET /api/contents/${FILE3.replace(/[.]/g, '\\.')}, which the site cannot use\\.(?: JupyterLab said: "Forbidden: bad token +for this server"\\.)? It refused the request`))
          await diag(core.pullNotebook(e, ID, 3), 503, /answered HTTP 403 to GET \/api\/contents\//, ['?'])
          mode = 'error'
          await diag(core.syncStatus(e, ID, null), 503, /answered HTTP 500 to GET/)
          mode = 'html'
          await diag(core.syncStatus(e, ID, null), 503, /a response that is not JSON/)
          mode = 'array'
          await diag(core.syncStatus(e, ID, null), 503, /not a JSON object/)
          mode = 'directory'
          await diag(core.syncStatus(e, ID, null), 503, /not a notebook entry/)
          mode = 'no-time'
          await diag(core.syncStatus(e, ID, null), 503, /without a modification time/)
          mode = 'put-forbidden'
          await diag(core.pushNotebook(e, ID, true), 503, /answered HTTP 403 to PUT \/api\/contents\//)
          // Jupyter's own short reason from a 4xx JSON body is named; the token is stripped; nothing else is taken
          mode = 'forbidden'
          const f403 = await rejects(core.syncStatus(e, ID, null), 503, /JupyterLab said: "Forbidden: bad token +for this server"\./)
          assert.ok(!f403.message.includes(TOKEN2))
          mode = 'bad-request'
          await diag(core.pullNotebook(e, ID, 3), 503, /answered HTTP 400 to GET \/api\/contents\/.*JupyterLab said: "Format 'json' is invalid"\./)
          mode = 'long-reason'
          const long = await diag(core.syncStatus(e, ID, null), 503, /JupyterLab said: "x{200}"\./)
          assert.ok(!long.message.includes('x'.repeat(201)), 'reason cut at 200 characters')
          mode = 'odd-reason'
          const odd = await diag(core.syncStatus(e, ID, null), 503, /answered HTTP 400 to GET/)
          assert.ok(!odd.message.includes('JupyterLab said'), 'a non-string message is ignored')
          mode = 'error'
          const five = await diag(core.syncStatus(e, ID, null), 503, /answered HTTP 500 to GET/)
          assert.ok(!five.message.includes('JupyterLab said'), 'a 5xx body is never quoted')
          const sentBySite = seen3.slice()
          // negative control: the stub refuses exactly what the real server refuses (the bug that format=json was)
          mode = 'ok'
          for (const bad of ['type=notebook&content=1&format=json', 'type=bogus', 'content=2', 'format=nope']) {
            const r = await fetch(`${base3}/api/contents/x.ipynb?${bad}`)
            assert.equal(r.status, 400, bad)
          }
          for (const good of ['type=notebook&content=1', 'content=0', 'type=notebook&content=1&format=text']) {
            const r = await fetch(`${base3}/api/contents/x.ipynb?${good}`)
            assert.equal(r.status, 200, good)
          }
          // every GET the site sent in this block used only values a real server accepts
          assert.ok(!sentBySite.some((l) => /format=json/.test(l)), 'the site sent format=json on a GET')
          // the launcher's JupyterLab keeps its start advice, with the diagnostics
          mode = 'forbidden'
          const launcherDeps = depsFor(DEV, { readConnectionFile: async () => goodFile({ url: base3 }) })
          const le = await rejects(core.syncStatus(launcherDeps, ID, null), 503, /^JupyterLab answered HTTP 403 to GET \/api\/contents\/.*npm run jupyterlab/)
          assert.ok(!le.message.includes(TOKEN), "the launcher token appeared in a message")
          // a missing file on status is "does not exist", not an error; pull says it is not there yet
          mode = 'missing'
          assert.deepEqual(await core.syncStatus(e, ID, null), { running: true, exists: false, lastModified: null, changed: false })
          await rejects(core.pullNotebook(e, ID, 3), 404, /not in JupyterLab yet/)
          // a server without /api/status is recognised through the contents API root
          mode = 'no-status'
          const av = await core.jupyterAvailability(e)
          assert.equal(av.running, true)
          assert.equal((await core.checkAddress(depsFor(DEV), `${base3}/lab?token=${TOKEN2}`, HOST)).ok, true)
          assert.ok(seen3.some((l) => l.startsWith('GET /api/contents?content=0')), 'fallback probe used')
          // no query string and no token ever in a diagnostic path
          assert.ok(!seen3.some((l) => l.includes(TOKEN2)), 'the token appeared in a request line')
          ok('real-server answers: 403/500/HTML/array/directory/no time give diagnostics (status and call, no token, no body, no launcher advice for an entered address); missing file; no /api/status fallback')
        } finally {
          stub3.close()
        }
      }

      // ---- a JupyterLab that answers only under its base path (the owner's /agentic_ai_practice) -----
      {
        const PREFIX = '/agentic_ai_practice'
        const seen4 = []
        const files4 = new Map()
        const stub4 = http.createServer((req, res) => {
          seen4.push(`${req.method} ${req.url}`)
          const send = (status, body, headers = {}) => {
            res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
            res.end(JSON.stringify(body))
          }
          const url = new URL(req.url, 'http://x')
  if (rejectLikeJupyter(req, url, send)) return
          // like Jupyter Server: anything outside the base path is redirected to it (or is a 404)
          if (!url.pathname.startsWith(`${PREFIX}/`)) {
            return url.pathname.startsWith('/api') ? send(302, {}, { Location: `${PREFIX}/` }) : send(404, {})
          }
          if (req.headers.authorization !== `token ${TOKEN2}`) return send(403, {})
          const sub = url.pathname.slice(PREFIX.length)
          if (sub === '/api/status') return send(200, { started: 'now' })
          const m = /^\/api\/contents\/([^/]+)$/.exec(sub)
          if (!m) return send(404, {})
          const name = m[1]
          if (req.method === 'GET') {
            const f = files4.get(name)
            if (!f) return send(404, {})
            return send(200, { name, type: 'notebook', last_modified: f.last_modified, content: url.searchParams.get('content') === '0' ? null : f.content })
          }
          let body = ''
          req.on('data', (c) => (body += c))
          req.on('end', () => {
            const parsed = JSON.parse(body)
            const created = !files4.has(name)
            files4.set(name, { content: parsed.content, last_modified: stamp() })
            send(created ? 201 : 200, { name, type: 'notebook', last_modified: files4.get(name).last_modified, content: null })
          })
        })
        await new Promise((resolve) => stub4.listen(0, '127.0.0.1', resolve))
        const root4 = `http://127.0.0.1:${stub4.address().port}`
        try {
          putNotebook(ID, { version: 3, notebook: blankNotebook() })
          // every shape of the owner's pasted URL yields the same base, and the check route accepts it
          for (const tail of ['/lab', '/', '', '/lab/tree/a.ipynb', '/tree', '/notebooks/x.ipynb', '//']) {
            const pasted = `${root4}${PREFIX}${tail}?token=${TOKEN2}`
            assert.deepEqual(await core.checkAddress(depsFor(DEV), pasted, HOST), { ok: true, base: `${root4}${PREFIX}` }, tail)
          }
          const base4 = `${root4}${PREFIX}`
          const e = withEntered(DEV, {}, base4, TOKEN2)
          const FILE4 = `weekly-report__${ID}.ipynb`
          const av = await core.jupyterAvailability(e)
          assert.deepEqual(av, { available: true, running: true, source: 'entered', url: base4 })
          const push = await core.pushNotebook(e, ID, false)
          assert.equal(push.openUrl, `${base4}/lab/tree/${FILE4}`)
          assert.ok(!push.openUrl.replace('://', '').includes('//'), 'double slash in the open URL')
          assert.ok(files4.has(FILE4))
          const st = await core.syncStatus(e, ID, push.lastModified)
          assert.deepEqual(st, { running: true, exists: true, lastModified: push.lastModified, changed: false })
          files4.set(FILE4, { content: { nbformat: 4, nbformat_minor: 5, metadata: {}, cells: [] }, last_modified: stamp() })
          assert.equal((await core.syncStatus(e, ID, push.lastModified)).changed, true)
          const pulled = await core.pullNotebook(e, ID, 3)
          assert.equal(pulled.notebook.notebook.cells.length, 0)
          for (const line of seen4) {
            const urlPath = line.split(' ')[1]
            assert.ok(urlPath.startsWith(`${PREFIX}/api/`), `request outside the base path: ${line}`)
            assert.ok(!urlPath.includes('//'), `double slash in a request path: ${line}`)
          }
          ok('a JupyterLab answering only under its base path (/agentic_ai_practice): every pasted URL shape, check, status, push, openUrl and pull use the prefix with no double slash')

          // without the base path in the address, the server's redirect is refused: a clear, token-free failure
          const noBase = withEntered(DEV, {}, root4, TOKEN2)
          const down = await core.jupyterAvailability(noBase)
          assert.deepEqual(down, { available: true, running: false, source: 'entered', url: root4 })
          const err = await rejects(core.syncStatus(noBase, ID, null), 503, /^Cannot reach the JupyterLab at http:\/\/127\.0\.0\.1:\d+$/)
          noSecrets(err.message)
          const c = await rejects(core.checkAddress(depsFor(DEV), `${root4}/lab?token=${TOKEN2}`, HOST), 503, /^Cannot reach the JupyterLab at /)
          noSecrets(c.message)
          ok('an address missing the base path: the redirect is refused (503 naming only the base, no token)')
        } finally {
          stub4.close()
        }
      }
    } finally {
      stub2.close()
      redirector.close()
    }
  }
} finally {
  jupyter.close()
}

console.log(`\n${passed} groups passed`)
