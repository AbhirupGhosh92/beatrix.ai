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
      .filter(([, d]) => filters.every(([f, op, v]) => op === '==' && d[f] === v))
      .map(([k, d]) => snapOf(k.split('/')[1], d))
  const q = {
    where: (f, op, v) => query([...filters, [f, op, v]]),
    get: async () => ({ docs: run() }),
    count: () => ({ get: async () => ({ data: () => ({ count: run().length }) }) }),
  }
  return q
}
const fakeDb = {
  doc: docRef,
  collection: () => query(),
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

await test('delete is unchanged', async () => {
  await rejects(call('nbDelete', { id: nb.id }, B), 404)
  assert.deepEqual(await call('nbDelete', { id: nb.id }), { success: true })
  assert.equal(docs.has(`notebooks/${nb.id}`), false)
  assert.equal([...objects.keys()].some((k) => k.startsWith(`notebooks/${nb.id}/`)), false)
  assert.ok(blank)
})

console.log(`check-notebook-save: ${passed} passed`)
