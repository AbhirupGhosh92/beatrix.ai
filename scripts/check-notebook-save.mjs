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
const stored = (id) => JSON.parse(objects.get(draftOf(id)))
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
const edit = (c, over = {}) => ({ id: c.id, cell_type: c.cell_type, source: c.source, ...over })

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

// ---- save with cells -----------------------------------------------------------------------------
let nb // an imported notebook with outputs
await test('setup: import a notebook with outputs', async () => {
  nb = (await call('nbImport', { notebook: raw })).notebook
  assert.equal(nb.notebook.cells.length, 3)
})

await test('editing one cell keeps the other cells byte-identical, bumps the version, updates cellCount and bytes', async () => {
  const before = stored(nb.id)
  const [c0, c1, c2] = before.cells
  const out = await call('nbSave', {
    id: nb.id,
    version: nb.version,
    cells: [edit(c0), edit(c1, { source: 'print(2)' }), edit(c2)],
  })
  const after = stored(nb.id)
  assert.equal(after.cells[1].source, 'print(2)')
  assert.deepEqual(after.cells[1].outputs, c1.outputs, 'outputs of the edited code cell stay')
  assert.equal(JSON.stringify(after.cells[0]), JSON.stringify(c0))
  assert.equal(JSON.stringify(after.cells[2]), JSON.stringify(c2))
  assert.equal(out.notebook.version, nb.version + 1)
  const doc = docs.get(`notebooks/${nb.id}`)
  assert.equal(doc.version, nb.version + 1)
  assert.equal(doc.cellCount, 3)
  assert.equal(doc.bytes, Buffer.byteLength(objects.get(draftOf(nb.id))))
  assert.equal(doc.storedFormat, 'nbformat4')
  assert.equal(out.report.cells, 3)
  assert.equal(out.notebook.notebook.cells[1].source, 'print(2)')
  nb = out.notebook
})

await test('new cell, reorder, delete', async () => {
  const [c0, c1, c2] = stored(nb.id).cells
  let r = await call('nbSave', {
    id: nb.id,
    version: nb.version,
    cells: [edit(c2), { id: 'fresh', cell_type: 'code', source: 'x = 1' }, edit(c0), edit(c1)],
  })
  let after = stored(nb.id)
  assert.deepEqual(after.cells.map((c) => c.id), [c2.id, 'fresh', c0.id, c1.id])
  assert.deepEqual(after.cells[1].outputs, [])
  assert.equal(JSON.stringify(after.cells[0]), JSON.stringify(c2))
  assert.equal(r.notebook.cellCount, 4)
  r = await call('nbSave', { id: nb.id, version: r.notebook.version, cells: [edit(c1)] })
  after = stored(nb.id)
  assert.equal(after.cells.length, 1)
  assert.equal(docs.get(`notebooks/${nb.id}`).cellCount, 1)
  nb = r.notebook
})

await test('outputs: [] clears a code cell, and an edit without outputs keeps them', async () => {
  const [c1] = stored(nb.id).cells
  assert.ok(c1.outputs.length > 0)
  const r = await call('nbSave', { id: nb.id, version: nb.version, cells: [edit(c1, { outputs: [] })] })
  const cleared = stored(nb.id).cells[0]
  assert.deepEqual(cleared.outputs, [])
  assert.equal(cleared.execution_count, null)
  nb = r.notebook
})

await test('a save does not touch the published snapshot or the published fields', async () => {
  const pub = (await call('nbPublish', { id: nb.id })).notebook
  const snapshot = objects.get(`notebooks/${nb.id}/published.json`)
  const frozen = { ...docs.get(`notebooks/${nb.id}`) }
  const [c] = stored(nb.id).cells
  const r = await call('nbSave', { id: nb.id, version: pub.version, title: 'Retitled', cells: [edit(c, { source: 'changed' })] })
  assert.equal(objects.get(`notebooks/${nb.id}/published.json`), snapshot)
  const doc = docs.get(`notebooks/${nb.id}`)
  for (const k of ['publishedTitle', 'publishedDescription', 'publishedFormat', 'publishedAt', 'status']) {
    assert.equal(doc[k], frozen[k], k)
  }
  assert.equal(doc.title, 'Retitled')
  nb = r.notebook
})

// ---- conflicts, ownership, validation ------------------------------------------------------------
await test('version mismatch is 409, missing version is 400, a stale save stores nothing', async () => {
  const before = objects.get(draftOf(nb.id))
  const [c] = stored(nb.id).cells
  await rejects(call('nbSave', { id: nb.id, version: nb.version - 1, cells: [edit(c, { source: 'late' })] }), 409, /changed elsewhere/)
  await rejects(call('nbSave', { id: nb.id, cells: [edit(c)] }), 400, /version/)
  await rejects(call('nbSave', { id: nb.id, version: '2', cells: [edit(c)] }), 400, /version/)
  assert.equal(objects.get(draftOf(nb.id)), before)
})

await test('another author gets 404, the admin cannot rewrite but can read', async () => {
  const [c] = stored(nb.id).cells
  const body = { id: nb.id, version: nb.version, title: 'Hijack', cells: [edit(c)] }
  await rejects(call('nbSave', body, B), 404)
  await rejects(call('nbSave', body, ADMIN), 404)
  assert.equal((await call('nbGet', { id: nb.id }, ADMIN)).notebook.id, nb.id)
  await rejects(call('nbSave', { ...body, id: 'nope' }), 404)
})

await test('title and description are checked only when provided; metadata-only save works', async () => {
  const draft = objects.get(draftOf(nb.id))
  await rejects(call('nbSave', { id: nb.id, version: nb.version, title: ' ' }), 400, /Title/)
  await rejects(call('nbSave', { id: nb.id, version: nb.version, description: 'd'.repeat(2000) }), 400)
  const r = await call('nbSave', { id: nb.id, version: nb.version, description: 'About it' })
  assert.equal(r.notebook.description, 'About it')
  assert.equal(r.notebook.title, 'Retitled')
  assert.equal(r.notebook.version, nb.version + 1)
  assert.equal(objects.get(draftOf(nb.id)), draft, 'content untouched')
  assert.deepEqual(r.report.cells, r.notebook.cellCount)
  nb = r.notebook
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

await test('legacy and corrupt drafts: cells are a 409, a metadata-only save works', async () => {
  for (const id of [LEGACY, CORRUPT]) {
    const objectBefore = objects.get(draftOf(id))
    const docBefore = structuredClone(docs.get(`notebooks/${id}`))
    await rejects(call('nbSave', { id, version: 3, cells: [{ id: 'a', cell_type: 'code', source: 'x' }] }), 409, /Import a \.ipynb file first\./)
    assert.deepEqual(docs.get(`notebooks/${id}`), docBefore, 'a refused save leaves the document as it was')
    const r = await call('nbSave', { id, version: 3, title: 'Renamed', description: 'ok' })
    assert.equal(r.notebook.title, 'Renamed')
    assert.equal(r.notebook.version, 4)
    assert.equal(objects.get(draftOf(id)), objectBefore)
  }
  assert.equal(docs.get(`notebooks/${LEGACY}`).storedFormat, undefined, 'legacy stays legacy')
})

await test('invalid edits and over-limit saves are 400, name the problem and store nothing', async () => {
  const before = objects.get(draftOf(nb.id))
  const docBefore = structuredClone(docs.get(`notebooks/${nb.id}`))
  const bad = async (cells, pattern, config = {}) => {
    await rejects(call('nbSave', { id: nb.id, version: nb.version, cells }, A, config), 400, pattern)
    assert.equal(objects.get(draftOf(nb.id)), before)
    assert.deepEqual(docs.get(`notebooks/${nb.id}`), docBefore)
  }
  await bad('nope', /not a list/)
  await bad([5], /not valid/)
  await bad([{ id: 'a', cell_type: 'sql', source: '' }], /cell_type/)
  await bad([{ id: 'a', cell_type: 'code', source: 3 }], /source/)
  await bad([{ id: 'a', cell_type: 'code', source: 'x'.repeat(50) }], /maxCellSourceLength/, { maxCellSourceLength: 10 })
  await bad(
    [{ id: 'a', cell_type: 'code', source: '' }, { id: 'b', cell_type: 'code', source: '' }],
    /maxCellsPerNotebook/,
    { maxCellsPerNotebook: 1 },
  )
  await bad([{ id: 'a', cell_type: 'code', source: 'y'.repeat(5000) }], /maxNotebookBytes/, { maxNotebookBytes: 1000 })
})

await test('an object write failure rolls the document back', async () => {
  const before = structuredClone(docs.get(`notebooks/${nb.id}`))
  const [c] = stored(nb.id).cells
  failNextWrite = true
  await assert.rejects(call('nbSave', { id: nb.id, version: nb.version, cells: [edit(c, { source: 'zzz' })] }), /storage down/)
  assert.deepEqual(docs.get(`notebooks/${nb.id}`), before)
})

await test('delete is unchanged', async () => {
  await rejects(call('nbDelete', { id: nb.id }, B), 404)
  assert.deepEqual(await call('nbDelete', { id: nb.id }), { success: true })
  assert.equal(docs.has(`notebooks/${nb.id}`), false)
  assert.equal([...objects.keys()].some((k) => k.startsWith(`notebooks/${nb.id}/`)), false)
  assert.ok(blank)
})

console.log(`check-notebook-save: ${passed} passed`)
