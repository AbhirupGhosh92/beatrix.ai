#!/usr/bin/env node
// Contract check for the nbCreate and nbSave actions (create, cap, cell-level saves, conflicts,
// ownership, legacy and corrupt drafts), run against in-memory fakes of Firestore, Storage and the
// session check. Build the functions first: npm run functions:build.
// Run: node --experimental-strip-types --no-warnings scripts/check-notebook-save.mjs
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'functions', 'package.json'))
const { createNotebookActions } = require('./lib/notebooks.js')

// ---- fakes ---------------------------------------------------------------------------------------
const docs = new Map()
const objects = new Map()
let failNextWrite = false

const snapOf = (id, data) => ({ id, exists: data !== undefined, data: () => data, get: (f) => data?.[f] })
function docRef(p) {
  return {
    get: async () => snapOf(p.split('/')[1], docs.get(p)),
    create: async (d) => {
      assert.ok(!docs.has(p), 'create over an existing document')
      docs.set(p, structuredClone(d))
    },
    set: async (d) => void docs.set(p, structuredClone(d)),
    update: async (partial) => void docs.set(p, { ...docs.get(p), ...partial }),
    delete: async () => void docs.delete(p),
  }
}
function query(filters = []) {
  const run = () =>
    [...docs.entries()]
      .filter(([k]) => k.startsWith('notebooks/'))
      .filter(([, d]) => filters.every(([f, op, v]) => (op === '==' ? d[f] === v : op === '>' && String(d[f] ?? '') > v)))
      .map(([k, d]) => snapOf(k.split('/')[1], d))
  const q = {
    where: (f, op, v) => query([...filters, [f, op, v]]),
    orderBy: () => q,
    limit: () => q,
    get: async () => ({ docs: run() }),
    count: () => ({ get: async () => ({ data: () => ({ count: run().length }) }) }),
  }
  return q
}
const fakeDb = {
  doc: docRef,
  collection: () => query(),
  // tx.get takes a document reference or a query, like Firestore's transaction.
  runTransaction: async (fn) => fn({ get: (r) => r.get(), set: (r, d) => void r.set(d) }),
}
const io = {
  db: () => fakeDb,
  readObject: async (p) => {
    if (!objects.has(p)) throw new Error('No such object')
    return Buffer.from(objects.get(p))
  },
  writeObject: async (p, data) => {
    if (failNextWrite) {
      failNextWrite = false
      throw new Error('storage down')
    }
    objects.set(p, data)
  },
  deleteObject: async (p) => void objects.delete(p),
  deletePrefix: async (prefix) => {
    for (const k of [...objects.keys()]) if (k.startsWith(prefix)) objects.delete(k)
  },
  requireSession: async (cookie) => {
    const [email, role] = String(cookie ?? '').split('|')
    if (!email || !role) throw Object.assign(new Error('Sign-in required.'), { status: 401 })
    return { email, role }
  },
}
const actions = createNotebookActions({
  authorNames: async (emails) => new Map(emails.map((e) => [e, 'Ada'])),
  authorFallback: 'Author',
  io,
})

// ---- helpers -------------------------------------------------------------------------------------
let passed = 0
const test = async (name, fn) => {
  try {
    await fn()
    passed++
  } catch (e) {
    console.error(`FAIL ${name}\n${e.stack ?? e.message}`)
    process.exitCode = 1
  }
}
const rejects = async (promise, status, pattern) => {
  try {
    await promise
  } catch (e) {
    assert.equal(e.status, status, `status ${e.status}: ${e.message}`)
    if (pattern) assert.match(e.message, pattern)
    return e
  }
  assert.fail('expected a rejection')
}
const A = 'ada@example.com|notebook-creator'
const B = 'bob@example.com|notebook-creator'
const ADMIN = 'root@example.com|admin'
const call = (name, body, cookie = A, config = {}) => actions[name]({ cookie, config, ...body })
const draftOf = (id) => `notebooks/${id}/draft.json`
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

// A notebook with outputs (and a notice output) to prove untouched cells stay byte-identical.
const raw = {
  nbformat: 4,
  nbformat_minor: 4,
  metadata: { kernelspec: { name: 'python3', display_name: 'Python 3', language: 'python' } },
  cells: [
    { cell_type: 'markdown', metadata: {}, source: ['# Title\n', 'prose'] },
    {
      cell_type: 'code',
      metadata: {},
      execution_count: 4,
      source: ['print(1)'],
      outputs: [
        { output_type: 'stream', name: 'stdout', text: ['1\n'] },
        { output_type: 'display_data', data: { 'text/html': '<b>x</b>' }, metadata: {} },
        { output_type: 'display_data', data: { 'image/png': png, 'text/plain': ['<Figure>'] }, metadata: {} },
      ],
    },
    { cell_type: 'code', metadata: {}, execution_count: 5, source: ['2+2'], outputs: [{ output_type: 'execute_result', data: { 'text/plain': ['4'] }, metadata: {}, execution_count: 5 }] },
  ],
}

// ---- create --------------------------------------------------------------------------------------
let blank
await test('create makes a blank notebook with the default title', async () => {
  const { notebook } = await call('nbCreate', {})
  blank = notebook
  assert.equal(notebook.title, 'Untitled notebook')
  assert.equal(notebook.version, 1)
  assert.equal(notebook.status, 'draft')
  assert.equal(notebook.cellCount, 1)
  assert.equal(notebook.legacy, undefined)
  assert.equal(notebook.notebook.cells.length, 1)
  assert.equal(notebook.notebook.cells[0].cell_type, 'code')
  const doc = docs.get(`notebooks/${notebook.id}`)
  assert.equal(doc.storedFormat, 'nbformat4')
  assert.equal(doc.cellCount, 1)
  assert.equal(doc.bytes, Buffer.byteLength(objects.get(draftOf(notebook.id))))
  assert.equal(doc.authorEmail, 'ada@example.com')
})

await test('create takes a title, checks it and the per-author cap', async () => {
  assert.equal((await call('nbCreate', { title: '  My notes ' })).notebook.title, 'My notes')
  await rejects(call('nbCreate', { title: 'x'.repeat(500) }), 400, /Title/)
  await rejects(call('nbCreate', { title: 7 }), 400, /Title/)
  // Ada has 2 notebooks now; a cap of 2 refuses the third, Bob is unaffected.
  await rejects(call('nbCreate', {}, A, { maxNotebooksPerAuthor: 2 }), 409, /Delete one to create another\./)
  await call('nbCreate', {}, B, { maxNotebooksPerAuthor: 2 })
  await rejects(call('nbCreate', {}, 'x', {}), 401)
})

// ---- metadata-only save --------------------------------------------------------------------------
let nb // an imported notebook with outputs
await test('setup: import a notebook with outputs', async () => {
  nb = (await call('nbImport', { notebook: raw })).notebook
  assert.equal(nb.notebook.cells.length, 3)
})

await test('save changes title and description only; the draft object is untouched', async () => {
  const objectBefore = objects.get(draftOf(nb.id))
  const r = await call('nbSave', { id: nb.id, version: nb.version, title: 'Retitled', description: 'A description' })
  assert.equal(r.notebook.title, 'Retitled')
  assert.equal(r.notebook.description, 'A description')
  assert.equal(r.notebook.version, nb.version + 1)
  assert.equal(objects.get(draftOf(nb.id)), objectBefore)
  nb = r.notebook
})

await test('a cells field is refused: content changes only by import', async () => {
  const objectBefore = objects.get(draftOf(nb.id))
  const docBefore = structuredClone(docs.get(`notebooks/${nb.id}`))
  await rejects(call('nbSave', { id: nb.id, version: nb.version, cells: [] }), 400, /importing a \.ipynb/)
  assert.equal(objects.get(draftOf(nb.id)), objectBefore)
  assert.deepEqual(docs.get(`notebooks/${nb.id}`), docBefore)
})

await test('version conflicts, missing version, other author and admin', async () => {
  await rejects(call('nbSave', { id: nb.id, version: nb.version - 1, title: 'late' }), 409, /changed elsewhere/)
  await rejects(call('nbSave', { id: nb.id, title: 'x' }), 400, /version/)
  await rejects(call('nbSave', { id: nb.id, version: '2', title: 'x' }), 400, /version/)
  await rejects(call('nbSave', { id: nb.id, version: nb.version, title: 'Hijack' }, B), 404)
  await rejects(call('nbSave', { id: nb.id, version: nb.version, title: 'Hijack' }, ADMIN), 404)
  assert.equal((await call('nbGet', { id: nb.id }, ADMIN)).notebook.id, nb.id)
})

const now = '2026-01-01T00:00:00.000Z'
const base = (over) => ({
  authorEmail: 'ada@example.com',
  title: 'Old',
  description: '',
  status: 'draft',
  version: 3,
  createdAt: now,
  updatedAt: now,
  publishedAt: null,
  cellCount: 2,
  bytes: 10,
  ...over,
})
const LEGACY = '00000000-0000-4000-8000-000000000001'
const CORRUPT = '00000000-0000-4000-8000-000000000003'
docs.set(`notebooks/${LEGACY}`, base({ title: 'Legacy' }))
objects.set(draftOf(LEGACY), '{"title":"first version","cells":[{"id":"a","kind":"code","source":"x=1"}]}')
docs.set(`notebooks/${CORRUPT}`, base({ title: 'Corrupt', storedFormat: 'nbformat4' }))
objects.set(draftOf(CORRUPT), '{not json')

await test('legacy and corrupt drafts: a metadata-only save works and the object is untouched', async () => {
  for (const id of [LEGACY, CORRUPT]) {
    const objectBefore = objects.get(draftOf(id))
    const r = await call('nbSave', { id, version: 3, title: 'Renamed', description: 'ok' })
    assert.equal(r.notebook.title, 'Renamed')
    assert.equal(r.notebook.version, 4)
    assert.equal(objects.get(draftOf(id)), objectBefore)
  }
  assert.equal(docs.get(`notebooks/${LEGACY}`).storedFormat, undefined, 'legacy stays legacy')
})

// ---- JupyterLab file name ------------------------------------------------------------------------
const docOf = (id) => docs.get(`notebooks/${id}`)
let fa, fb, fbob
await test('setup: three notebooks for the file name cases', async () => {
  fa = (await call('nbImport', { notebook: raw, title: 'First notebook' })).notebook
  fb = (await call('nbImport', { notebook: raw, title: 'Second notebook' })).notebook
  fbob = (await call('nbImport', { notebook: raw, title: 'Bob notebook' }, B)).notebook
  assert.equal(fa.fileName, undefined)
  assert.equal(docOf(fa.id).fileName, undefined)
})

await test('set: validated, normalised, returned to the author; the draft object is untouched', async () => {
  const objectBefore = objects.get(draftOf(fa.id))
  const r = await call('nbSave', { id: fa.id, version: fa.version, fileName: '  Agent Loop  ' })
  assert.equal(r.notebook.fileName, 'Agent Loop.ipynb')
  assert.equal(r.notebook.version, fa.version + 1)
  assert.equal(docOf(fa.id).fileName, 'Agent Loop.ipynb')
  assert.equal(objects.get(draftOf(fa.id)), objectBefore)
  assert.equal(r.notebook.title, 'First notebook')
  fa = r.notebook
  assert.equal((await call('nbGet', { id: fa.id })).notebook.fileName, 'Agent Loop.ipynb')
  const list = (await call('nbList', {})).notebooks
  assert.equal(list.find((n) => n.id === fa.id).fileName, 'Agent Loop.ipynb')
  assert.equal(list.find((n) => n.id === fb.id).fileName, undefined)
  assert.equal((await call('nbGet', { id: fa.id }, ADMIN)).notebook.fileName, 'Agent Loop.ipynb')
})

await test('absent leaves the name unchanged; title and description saves keep it', async () => {
  const r = await call('nbSave', { id: fa.id, version: fa.version, title: 'Renamed title' })
  assert.equal(r.notebook.fileName, 'Agent Loop.ipynb')
  assert.equal(docOf(fa.id).fileName, 'Agent Loop.ipynb')
  fa = r.notebook
})

await test('normalisation: a missing or upper-case suffix', async () => {
  let r = await call('nbSave', { id: fb.id, version: fb.version, fileName: 'second.IPYNB' })
  assert.equal(r.notebook.fileName, 'second.ipynb')
  r = await call('nbSave', { id: fb.id, version: r.notebook.version, fileName: 'second' })
  assert.equal(r.notebook.fileName, 'second.ipynb')
  fb = r.notebook
})

await test('uniqueness is case-insensitive and names the other notebook; own name re-save is allowed', async () => {
  const e = await rejects(
    call('nbSave', { id: fb.id, version: fb.version, fileName: 'AGENT loop.IPYNB' }),
    409,
    /already used by the notebook "Renamed title"/,
  )
  assert.ok(!/agent loop/i.test(e.message.replace(/"Renamed title"/, '')))
  assert.equal(docOf(fb.id).version, fb.version, 'a refused save writes nothing')
  assert.equal(docOf(fb.id).fileName, 'second.ipynb')
  const r = await call('nbSave', { id: fa.id, version: fa.version, fileName: 'agent loop' })
  assert.equal(r.notebook.fileName, 'agent loop.ipynb')
  fa = r.notebook
})

await test('another author may use the same name', async () => {
  const r = await call('nbSave', { id: fbob.id, version: fbob.version, fileName: 'agent loop' }, B)
  assert.equal(r.notebook.fileName, 'agent loop.ipynb')
  fbob = r.notebook
})

await test('invalid and reserved names are a 400 with a fixed reason; nothing is written', async () => {
  const before = structuredClone(docOf(fa.id))
  for (const bad of ['a/b', '..', '.hidden', '-x', 'café', 7, `x__${fa.id}`, 'x'.repeat(120)]) {
    const e = await rejects(call('nbSave', { id: fa.id, version: fa.version, fileName: bad }), 400)
    if (typeof bad === 'string') assert.ok(!e.message.includes(bad))
  }
  assert.deepEqual(docOf(fa.id), before)
})

await test('clear: null or an empty string go back to the automatic name', async () => {
  let r = await call('nbSave', { id: fa.id, version: fa.version, fileName: null })
  assert.equal(r.notebook.fileName, undefined)
  assert.equal('fileName' in docOf(fa.id), false)
  r = await call('nbSave', { id: fa.id, version: r.notebook.version, fileName: 'again' })
  r = await call('nbSave', { id: fa.id, version: r.notebook.version, fileName: '  ' })
  assert.equal(r.notebook.fileName, undefined)
  assert.equal('fileName' in docOf(fa.id), false)
  fa = r.notebook
  // the freed name can be taken by another notebook
  assert.equal((await call('nbSave', { id: fb.id, version: fb.version, fileName: 'agent loop' })).notebook.fileName, 'agent loop.ipynb')
})

await test('version 409, ownership and legacy or unreadable notebooks', async () => {
  await rejects(call('nbSave', { id: fa.id, version: fa.version - 1, fileName: 'late' }), 409, /changed elsewhere/)
  await rejects(call('nbSave', { id: fa.id, version: fa.version, fileName: 'x' }, B), 404)
  await rejects(call('nbSave', { id: fa.id, version: fa.version, fileName: 'x' }, ADMIN), 404)
  const legacyBefore = structuredClone(docs.get(`notebooks/${LEGACY}`))
  await rejects(call('nbSave', { id: LEGACY, version: legacyBefore.version, fileName: 'x' }), 409, /Import a \.ipynb file first\./)
  await rejects(call('nbSave', { id: CORRUPT, version: docs.get(`notebooks/${CORRUPT}`).version, fileName: 'x' }), 409, /Import a \.ipynb file first\./)
  assert.deepEqual(docs.get(`notebooks/${LEGACY}`), legacyBefore)
  // clearing needs no readable notebook
  assert.equal((await call('nbSave', { id: LEGACY, version: legacyBefore.version, fileName: null })).notebook.fileName, undefined)
})

await test('old documents without a file name are unaffected', async () => {
  const r = await call('nbGet', { id: LEGACY })
  assert.equal('fileName' in r.notebook, false)
  assert.equal('fileName' in (await call('nbGet', { id: blank.id })).notebook, false)
})

await test('public headers and pages never carry the file name', async () => {
  await call('nbPublish', { id: fb.id })
  await call('nbPublish', { id: fbob.id }, B)
  const headers = (await call('nbHeaders', {}, undefined)).headers
  assert.ok(headers.length >= 2)
  for (const h of headers) assert.equal('fileName' in h, false)
  const page = (await call('nbPublicGet', { id: fb.id }, undefined)).notebook
  assert.equal('fileName' in page, false)
  assert.ok(!JSON.stringify([headers, page]).includes('.ipynb"'))
  assert.equal(docOf(fb.id).fileName, 'agent loop.ipynb', 'published but the stored name stays')
})

await test('delete is unchanged', async () => {
  await rejects(call('nbDelete', { id: nb.id }, B), 404)
  assert.deepEqual(await call('nbDelete', { id: nb.id }), { success: true })
  assert.equal(docs.has(`notebooks/${nb.id}`), false)
  assert.equal([...objects.keys()].some((k) => k.startsWith(`notebooks/${nb.id}/`)), false)
  assert.ok(blank)
})

console.log(`check-notebook-save: ${passed} passed`)
