#!/usr/bin/env node
// Contract check for the notebook import/replace/rename/publish actions and the handling of old-format
// (first version) data, run against in-memory fakes of Firestore, Storage and the session check.
// Build the functions first: npm run functions:build.
// Run: node --experimental-strip-types --no-warnings scripts/check-notebook-import.mjs
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'functions', 'package.json'))
const { createNotebookActions } = require('./lib/notebooks.js')

// ---- fakes ---------------------------------------------------------------------------------------
const docs = new Map() // "notebooks/<id>" -> data
const objects = new Map() // "notebooks/<id>/draft.json" -> string
const reads = [] // every object path read, to prove lists never read objects

const isDelete = (v) => typeof v === 'object' && v !== null && !Array.isArray(v) // FieldValue.delete() sentinel
const snapOf = (id, data) => ({ id, exists: data !== undefined, data: () => data, get: (f) => data?.[f] })
function docRef(p) {
  return {
    get: async () => snapOf(p.split('/')[1], docs.get(p)),
    create: async (d) => {
      assert.ok(!docs.has(p), 'create over an existing document')
      docs.set(p, structuredClone(d))
    },
    set: async (d) => void docs.set(p, structuredClone(d)),
    update: async (partial) => {
      const next = { ...docs.get(p) }
      for (const [k, v] of Object.entries(partial)) {
        if (isDelete(v)) delete next[k]
        else next[k] = v
      }
      docs.set(p, next)
    },
    delete: async () => void docs.delete(p),
  }
}
function query(filters = []) {
  const run = () =>
    [...docs.entries()]
      .filter(([k]) => k.startsWith('notebooks/'))
      .filter(([, d]) =>
        filters.every(([f, op, v]) => (op === '==' ? d[f] === v : op === '>' ? typeof d[f] === 'string' && d[f] > v : false)),
      )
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
  runTransaction: async (fn) => fn({ get: (r) => r.get(), set: (r, d) => void r.set(d) }),
}
const io = {
  db: () => fakeDb,
  readObject: async (p) => {
    reads.push(p)
    if (!objects.has(p)) throw new Error('No such object')
    return Buffer.from(objects.get(p))
  },
  writeObject: async (p, data) => void objects.set(p, data),
  deleteObject: async (p) => void objects.delete(p),
  deletePrefix: async (prefix) => {
    for (const k of [...objects.keys()]) if (k.startsWith(prefix)) objects.delete(k)
  },
  // The cookie is "<email>|<role>"; anything else is a 401 like an invalid session.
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
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = 'ada@example.com|notebook-creator'
const B = 'bob@example.com|notebook-creator'
const ADMIN = 'root@example.com|admin'
const call = (name, body, cookie = A, config = {}) => actions[name]({ cookie, config, ...body })

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const raw = (extra = []) => ({
  nbformat: 4,
  nbformat_minor: 4,
  metadata: { kernelspec: { name: 'python3', display_name: 'Python 3', language: 'python' } },
  cells: [
    { cell_type: 'markdown', metadata: {}, source: ['# Real notebook\n', 'Some prose.'] },
    {
      cell_type: 'code',
      metadata: {},
      execution_count: 1,
      source: ['print(1)'],
      outputs: [
        { output_type: 'stream', name: 'stdout', text: ['1\n'] },
        { output_type: 'display_data', data: { 'text/html': '<script>alert(1)</script>' }, metadata: {} },
        { output_type: 'display_data', data: { 'image/png': png, 'text/plain': ['<Figure>'] }, metadata: {} },
        ...extra,
      ],
    },
  ],
})

// Seed: a legacy draft, a legacy published doc with old objects, a corrupt new-format doc.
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
const LEGACY = ID(1)
const LEGACY_PUB = ID(2)
const CORRUPT = ID(3)
const OLD_DRAFT = '{"title":"first version","cells":[{"id":"a","kind":"code","source":"x=1"}]}'
const OLD_PUBLISHED = '{"title":"first version published"}'
docs.set(`notebooks/${LEGACY}`, base({ title: 'Legacy draft' }))
objects.set(`notebooks/${LEGACY}/draft.json`, OLD_DRAFT)
docs.set(
  `notebooks/${LEGACY_PUB}`,
  base({ title: 'Legacy published', status: 'published', publishedAt: now, publishedTitle: 'Legacy published', publishedDescription: 'x' }),
)
objects.set(`notebooks/${LEGACY_PUB}/draft.json`, OLD_DRAFT)
objects.set(`notebooks/${LEGACY_PUB}/published.json`, OLD_PUBLISHED)
docs.set(`notebooks/${CORRUPT}`, base({ title: 'Corrupt', storedFormat: 'nbformat4', status: 'published', publishedAt: now, publishedTitle: 'Corrupt', publishedDescription: 'x', publishedFormat: 'nbformat4' }))
objects.set(`notebooks/${CORRUPT}/draft.json`, '{not json')
objects.set(`notebooks/${CORRUPT}/published.json`, '{"nbformat":4,"cells":"nope"}')

let created // a normal new-format notebook
const importNew = async (body = {}, cookie = A, config = {}) => call('nbImport', { notebook: raw(), ...body }, cookie, config)

// ---- tests ---------------------------------------------------------------------------------------
await test('list marks legacy docs and never reads an object', async () => {
  reads.length = 0
  const { notebooks } = await call('nbList', {})
  assert.equal(notebooks.length, 3)
  assert.equal(notebooks.find((n) => n.id === LEGACY).legacy, true)
  assert.equal(notebooks.find((n) => n.id === LEGACY_PUB).legacy, true)
  assert.equal(notebooks.find((n) => n.id === CORRUPT).legacy, undefined)
  assert.deepEqual(reads, [])
})

await test('headers skip legacy published docs, never read objects, never throw on a corrupt one', async () => {
  reads.length = 0
  const { headers } = await actions.nbHeaders({})
  assert.deepEqual(headers.map((h) => h.id), [CORRUPT]) // legacy published is skipped; corrupt has a header only
  assert.deepEqual(Object.keys(headers[0]).sort(), ['authorName', 'description', 'id', 'publishedAt', 'title'])
  assert.deepEqual(reads, [])
})

await test('import creates a new-format notebook with a title from the first heading and a report', async () => {
  const out = await importNew()
  created = out.notebook
  assert.equal(created.title, 'Real notebook')
  assert.equal(created.version, 1)
  assert.equal(created.status, 'draft')
  assert.equal(created.legacy, undefined)
  assert.equal(created.cellCount, 2)
  assert.equal(created.notebook.nbformat_minor, 5)
  assert.ok(created.notebook.cells.every((c) => typeof c.id === 'string'))
  assert.equal(out.report.cells, 2)
  assert.ok(out.report.outputsRemoved >= 1, JSON.stringify(out.report))
  const doc = docs.get(`notebooks/${created.id}`)
  assert.equal(doc.storedFormat, 'nbformat4')
  assert.equal(doc.authorEmail, 'ada@example.com')
  assert.ok(objects.has(`notebooks/${created.id}/draft.json`))
  assert.ok(!JSON.stringify(created).includes('<script'), 'dropped content must not be stored')
})

await test('import title: request wins, else heading, else Untitled notebook; bad title is 400', async () => {
  assert.equal((await importNew({ title: '  My title ' })).notebook.title, 'My title')
  const plain = { ...raw(), cells: [{ cell_type: 'code', metadata: {}, source: 'x', outputs: [], execution_count: null }] }
  assert.equal((await importNew({ notebook: plain })).notebook.title, 'Untitled notebook')
  await rejects(importNew({ title: 'x'.repeat(500) }), 400, /Title must be/)
})

await test('import of invalid files names the problem', async () => {
  await rejects(importNew({ notebook: 'text' }), 400, /not a Jupyter notebook/)
  await rejects(importNew({ notebook: { nbformat: 3, worksheets: [] } }), 400, /nbformat 4/i)
  await rejects(importNew({ notebook: { nbformat: 4, nbformat_minor: 5, metadata: {} } }), 400, /cells/i)
  await rejects(importNew({ notebook: { nbformat: 4, metadata: {}, cells: [7] } }), 400)
  const big = { ...raw(), cells: Array.from({ length: 5 }, () => ({ cell_type: 'raw', metadata: {}, source: 'x'.repeat(5000) })) }
  const e = await rejects(importNew({ notebook: big }, A, { maxImportBytes: 10_000 }), 413, /limit of 10000 bytes/)
  assert.ok(e)
  await rejects(importNew({ notebook: raw() }, A, { maxCellsPerNotebook: 1 }), 400, /cells/i)
})

await test('import refuses a session without access and the per-author cap is a 409', async () => {
  await rejects(call('nbImport', { notebook: raw() }, ''), 401)
  const cap = 'cap@example.com|notebook-creator'
  await importNew({}, cap, { maxNotebooksPerAuthor: 1 })
  await rejects(importNew({}, cap, { maxNotebooksPerAuthor: 1 }), 409, /at most 1 notebooks/)
})

await test('get returns the stored notebook; another author is 404; admin may read', async () => {
  const mine = (await call('nbGet', { id: created.id })).notebook
  assert.equal(mine.notebook.cells.length, 2)
  await rejects(call('nbGet', { id: created.id }, B), 404)
  const adminView = (await call('nbGet', { id: created.id }, ADMIN)).notebook
  assert.equal(adminView.authorEmail, 'ada@example.com')
  await rejects(call('nbGet', { id: 'not-an-id' }), 404)
})

await test('get of a legacy notebook returns the summary with legacy:true and no content, without reading', async () => {
  reads.length = 0
  const g = (await call('nbGet', { id: LEGACY })).notebook
  assert.equal(g.legacy, true)
  assert.equal('notebook' in g, false)
  assert.equal(g.title, 'Legacy draft')
  assert.deepEqual(reads, [])
})

await test('get of a corrupt draft reports unreadable instead of throwing', async () => {
  const g = (await call('nbGet', { id: CORRUPT })).notebook
  assert.equal(g.unreadable, true)
  assert.equal('notebook' in g, false)
})

await test('publish of a legacy notebook is 409', async () => {
  await rejects(call('nbPublish', { id: LEGACY }), 409, /Import a \.ipynb file first/)
  await rejects(call('nbPublish', { id: LEGACY_PUB }), 409, /Import a \.ipynb file first/)
  assert.equal(objects.get(`notebooks/${LEGACY_PUB}/published.json`), OLD_PUBLISHED)
})

await test('publish of a corrupt draft is a 409, not an exception', async () => {
  await rejects(call('nbPublish', { id: CORRUPT }), 409, /could not be read/)
})

await test('a draft is a public 404; publish makes it public; the public page needs nbformat4', async () => {
  await rejects(actions.nbPublicGet({ id: created.id }), 404)
  const p = (await call('nbPublish', { id: created.id })).notebook
  assert.equal(p.status, 'published')
  assert.equal(docs.get(`notebooks/${created.id}`).publishedFormat, 'nbformat4')
  const pub = (await actions.nbPublicGet({ id: created.id })).notebook
  assert.equal(pub.authorName, 'Ada')
  assert.equal(pub.notebook.cells.length, 2)
  assert.ok(!JSON.stringify(pub).includes('example.com'), 'no email in a public answer')
  const { headers } = await actions.nbHeaders({})
  assert.ok(headers.some((h) => h.id === created.id))
  await rejects(actions.nbPublicGet({ id: LEGACY_PUB }), 404) // old format is not public
  await rejects(actions.nbPublicGet({ id: LEGACY }), 404)
})

await test('a corrupt published object is a public 404, not an exception', async () => {
  await rejects(actions.nbPublicGet({ id: CORRUPT }), 404)
})

await test('another author cannot publish, rename, replace or unpublish; admin cannot rewrite', async () => {
  for (const [name, body] of [
    ['nbPublish', { id: created.id }],
    ['nbRename', { id: created.id, title: 'x', description: '', version: 1 }],
    ['nbImport', { id: created.id, notebook: raw(), version: 1 }],
    ['nbUnpublish', { id: created.id }],
  ]) {
    await rejects(call(name, body, B), 404)
    await rejects(call(name, body, ADMIN), 404)
  }
})

await test('rename keeps content, bumps the version, checks limits and conflicts', async () => {
  const before = objects.get(`notebooks/${created.id}/draft.json`)
  const cur = docs.get(`notebooks/${created.id}`).version
  const r = (await call('nbRename', { id: created.id, title: 'Renamed', description: 'About it', version: cur })).notebook
  assert.equal(r.title, 'Renamed')
  assert.equal(r.description, 'About it')
  assert.equal(r.version, cur + 1)
  assert.equal(objects.get(`notebooks/${created.id}/draft.json`), before)
  assert.equal(docs.get(`notebooks/${created.id}`).publishedTitle, 'Real notebook', 'public title stays frozen')
  await rejects(call('nbRename', { id: created.id, title: 'Late', description: '', version: cur }), 409)
  await rejects(call('nbRename', { id: created.id, title: ' ', description: '', version: cur + 1 }), 400, /Title/)
  await rejects(call('nbRename', { id: created.id, title: 'T', description: 'd'.repeat(2000), version: cur + 1 }), 400)
  await rejects(call('nbRename', { id: created.id, title: 'T', description: '' }), 400, /version/)
})

await test('replace needs a version, conflicts are 409, title and description stay, published.json is untouched', async () => {
  const id = created.id
  const cur = docs.get(`notebooks/${id}`)
  const publishedBefore = objects.get(`notebooks/${id}/published.json`)
  await rejects(call('nbImport', { id, notebook: raw() }), 400, /version/)
  await rejects(call('nbImport', { id, notebook: raw(), version: cur.version - 1 }), 409)
  const replacement = { ...raw(), cells: [{ cell_type: 'markdown', metadata: {}, source: '# Changed' }] }
  const out = await call('nbImport', { id, notebook: replacement, version: cur.version })
  assert.equal(out.notebook.title, 'Renamed')
  assert.equal(out.notebook.description, 'About it')
  assert.equal(out.notebook.version, cur.version + 1)
  assert.equal(out.notebook.cellCount, 1)
  assert.equal(out.report.cells, 1)
  assert.equal(objects.get(`notebooks/${id}/published.json`), publishedBefore)
  assert.equal(docs.get(`notebooks/${id}`).status, 'published')
})

await test('replace-import converts a legacy notebook and leaves the old published object untouched', async () => {
  const cur = docs.get(`notebooks/${LEGACY_PUB}`)
  const out = await call('nbImport', { id: LEGACY_PUB, notebook: raw(), version: cur.version })
  assert.equal(out.notebook.legacy, undefined)
  assert.ok(out.notebook.notebook)
  assert.equal(docs.get(`notebooks/${LEGACY_PUB}`).storedFormat, 'nbformat4')
  assert.equal(docs.get(`notebooks/${LEGACY_PUB}`).title, 'Legacy published')
  assert.equal(objects.get(`notebooks/${LEGACY_PUB}/published.json`), OLD_PUBLISHED, 'old published.json is never rewritten')
  assert.equal(docs.get(`notebooks/${LEGACY_PUB}`).publishedFormat, undefined)
  await rejects(actions.nbPublicGet({ id: LEGACY_PUB }), 404) // still not public until re-published
  const p = (await call('nbPublish', { id: LEGACY_PUB })).notebook
  assert.equal(p.status, 'published')
  assert.equal((await actions.nbPublicGet({ id: LEGACY_PUB })).notebook.notebook.cells.length, 2)
})

await test('unpublish makes the page 404 and drops the snapshot', async () => {
  const u = (await call('nbUnpublish', { id: created.id })).notebook
  assert.equal(u.status, 'draft')
  assert.equal(u.publishedAt, null)
  assert.equal(docs.get(`notebooks/${created.id}`).publishedFormat, undefined)
  assert.ok(!objects.has(`notebooks/${created.id}/published.json`))
  await rejects(actions.nbPublicGet({ id: created.id }), 404)
})

await test('unpublish of an old-format published notebook keeps the old object', async () => {
  docs.set(`notebooks/${LEGACY_PUB}`, base({ title: 'Legacy published', status: 'published', publishedAt: now }))
  objects.set(`notebooks/${LEGACY_PUB}/published.json`, OLD_PUBLISHED)
  const u = (await call('nbUnpublish', { id: LEGACY_PUB })).notebook
  assert.equal(u.legacy, true)
  assert.equal('notebook' in u, false)
  assert.equal(objects.get(`notebooks/${LEGACY_PUB}/published.json`), OLD_PUBLISHED)
})

await test('delete works for new, legacy and corrupt notebooks without reading objects; another author is 404', async () => {
  await rejects(call('nbDelete', { id: LEGACY }, B), 404)
  reads.length = 0
  for (const id of [LEGACY, CORRUPT, created.id]) {
    assert.deepEqual(await call('nbDelete', { id }), { success: true })
    assert.ok(!docs.has(`notebooks/${id}`))
    assert.ok(![...objects.keys()].some((k) => k.startsWith(`notebooks/${id}/`)))
  }
  assert.deepEqual(reads, [])
  await rejects(call('nbGet', { id: LEGACY }), 404)
  // admin may delete another author's notebook
  const other = (await importNew({}, B)).notebook
  assert.deepEqual(await call('nbDelete', { id: other.id }, ADMIN), { success: true })
})

if (process.exitCode) console.error('notebook import checks FAILED')
else console.log(`notebook import checks passed (${passed})`)
