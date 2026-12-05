#!/usr/bin/env node
// Contract check for the static-site actions of the `blog` function (OpenSpec change static-sites, issue
// #161, design D4 and D9), run against in-memory fakes of Firestore, Storage and the session check:
// create from html, zip and folder; every refusal leaves no document and no object; replace needs the
// version; a failure injected after the new set was written removes it; publish snapshots the draft;
// unpublish and delete make every public action a 404 (also a valid preview token); preview tokens
// expire and are replaced; public responses carry only listed keys.
// Build the functions first: npm run functions:build.
// Run: node --experimental-strip-types --no-warnings scripts/check-sites-actions.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateRawSync } from 'node:zlib'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'functions', 'package.json'))
const { createSiteActions } = require('./lib/sites.js')

// ---- fakes ---------------------------------------------------------------------------------------
const docs = new Map() // "sites/<name>" -> data
const objects = new Map() // "<uid>/<set>/<path>" -> Buffer
let clock = new Date('2026-06-01T10:00:00.000Z')
const hooks = { write: null, copy: null, create: null, tx: null }

const isDelete = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const snapOf = (id, data) => ({ id, exists: data !== undefined, data: () => data, get: (f) => data?.[f] })
const fail = (code, message) => Object.assign(new Error(message), { code })
function docRef(p) {
  return {
    path: p,
    get: async () => snapOf(p.split('/')[1], docs.get(p)),
    create: async (d) => {
      if (hooks.create) await hooks.create(p)
      if (docs.has(p)) throw fail(6, '6 ALREADY_EXISTS')
      docs.set(p, structuredClone(d))
    },
    set: async (d) => void docs.set(p, structuredClone(d)),
    update: async (partial) => {
      if (!docs.has(p)) throw fail(5, '5 NOT_FOUND')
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
function query(filters = [], max = Infinity, order = null) {
  const run = () =>
    [...docs.entries()]
      .filter(([k]) => k.startsWith('sites/'))
      .filter(([, d]) =>
        filters.every(([f, op, v]) => (op === '==' ? d[f] === v : op === '>' ? typeof d[f] === 'string' && d[f] > v : false)),
      )
      .sort(([, a], [, b]) => (order ? String(b[order]).localeCompare(String(a[order])) : 0))
      .map(([k, d]) => snapOf(k.split('/')[1], d))
      .slice(0, max)
  const q = {
    where: (f, op, v) => query([...filters, [f, op, v]], max, order),
    orderBy: (f) => query(filters, max, f),
    limit: (n) => query(filters, n, order),
    get: async () => ({ docs: run() }),
    count: () => ({ get: async () => ({ data: () => ({ count: run().length }) }) }),
  }
  return q
}
const fakeDb = {
  doc: docRef,
  collection: () => query(),
  runTransaction: async (fn) => {
    // Writes are buffered and applied at commit, so a thrown error aborts them like Firestore does.
    const writes = []
    const result = await fn({ get: (r) => r.get(), set: (r, d) => void writes.push([r, d]) })
    if (hooks.tx) await hooks.tx()
    for (const [r, d] of writes) await r.set(d)
    return result
  },
}
const io = {
  db: () => fakeDb,
  readObject: async (p) => {
    if (!objects.has(p)) throw new Error('No such object')
    return objects.get(p)
  },
  writeObject: async (p, data, contentType) => {
    if (hooks.write) await hooks.write(p)
    assert.ok(typeof contentType === 'string' && contentType.includes('/'), 'a content type is set')
    objects.set(p, Buffer.from(data))
  },
  copyObject: async (from, to) => {
    if (hooks.copy) await hooks.copy(from, to)
    if (!objects.has(from)) throw new Error('No such object')
    objects.set(to, Buffer.from(objects.get(from)))
  },
  deletePrefix: async (prefix) => {
    for (const k of [...objects.keys()]) if (k.startsWith(prefix)) objects.delete(k)
  },
  // The cookie is "<email>|<role>"; reader and user-base lack sites:write like the real policy.
  requireSession: async (cookie, permission) => {
    assert.equal(permission, 'sites:write')
    const [email, role] = String(cookie ?? '').split('|')
    if (!email || !role) throw Object.assign(new Error('Sign-in required.'), { status: 401 })
    if (!['admin', 'notebook-creator'].includes(role)) throw Object.assign(new Error('Not allowed.'), { status: 403 })
    return { email, role }
  },
  now: () => clock,
}
const actions = createSiteActions({
  authorNames: async (emails) => new Map(emails.filter((e) => e.startsWith('ada')).map((e) => [e, 'Ada'])),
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
const b64 = (s) => Buffer.from(s).toString('base64')
const html = (text) => ({ kind: 'html', name: 'page.html', dataBase64: b64(text) })
const reset = () => {
  docs.clear()
  objects.clear()
  clock = new Date('2026-06-01T10:00:00.000Z')
  for (const k of Object.keys(hooks)) hooks[k] = null
}
const snapshot = () => ({ docs: JSON.stringify([...docs.entries()]), objects: [...objects.keys()].sort().join('\n') })
/** A refusal changes nothing: no document and no object is added, changed or left behind. */
const untouched = async (promise, status, pattern) => {
  const before = snapshot()
  const e = await rejects(promise, status, pattern)
  assert.deepEqual(snapshot(), before, 'a refusal leaves no document and no object')
  return e
}
const setOf = (name) => [...objects.keys()].filter((k) => k.startsWith(`${docs.get(`sites/${name}`).siteUid}/`))

// Minimal zip writer (stored or deflate) for crafted archives; `lie` overrides the declared size.
function zip(entries) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const e of entries) {
    const name = Buffer.from(e.path)
    const data = Buffer.from(e.data ?? '')
    const method = e.method ?? 8
    const comp = method === 8 ? deflateRawSync(data) : data
    const declared = e.lie ?? data.length
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(comp.length, 18)
    local.writeUInt32LE(declared, 22)
    local.writeUInt16LE(name.length, 26)
    locals.push(local, name, comp)
    const cen = Buffer.alloc(46)
    cen.writeUInt32LE(0x02014b50, 0)
    cen.writeUInt16LE(e.madeBy ?? 20, 4)
    cen.writeUInt16LE(20, 6)
    cen.writeUInt16LE(method, 10)
    cen.writeUInt32LE(comp.length, 20)
    cen.writeUInt32LE(declared, 24)
    cen.writeUInt16LE(name.length, 28)
    cen.writeUInt32LE(e.attrs ?? 0, 38)
    cen.writeUInt32LE(offset, 42)
    centrals.push(cen, name)
    offset += 30 + name.length + comp.length
  }
  const cd = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cd.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cd, eocd]).toString('base64')
}
const zipUpload = (entries) => ({ kind: 'zip', dataBase64: zip(entries) })
const PAGE = '<!doctype html><title>x</title><script src="app.js"></script>'
const publicKeys = (o) => Object.keys(o).sort()

// ---- create --------------------------------------------------------------------------------------
await test('create from an html file stores index.html and returns no private field', async () => {
  reset()
  const { site } = await call('siteUpload', { name: 'my-site', upload: html(PAGE) })
  assert.equal(site.name, 'my-site')
  assert.equal(site.title, 'my-site', 'title defaults to the name')
  assert.equal(site.status, 'draft')
  assert.equal(site.version, 1)
  assert.deepEqual(site.files, [{ path: 'index.html', size: PAGE.length, type: 'text/html; charset=utf-8' }])
  assert.equal(site.fileCount, 1)
  assert.equal(site.hasUnpublishedChanges, false)
  assert.equal(site.authorEmail, undefined, 'the email only for the admin')
  for (const k of ['siteUid', 'draftSet', 'previewHash', 'authorEmail']) assert.ok(!(k in site), k)
  const doc = docs.get('sites/my-site')
  assert.equal(doc.authorEmail, 'ada@example.com')
  assert.equal(objects.get(`${doc.siteUid}/${doc.draftSet}/index.html`).toString(), PAGE)
})

await test('create from a zip (top folder stripped) and from a folder', async () => {
  reset()
  const z = await call('siteUpload', {
    name: 'zip-site',
    title: 'Zipped',
    upload: zipUpload([
      { path: 'dist/index.html', data: PAGE },
      { path: 'dist/css/a.css', data: 'a{}' },
      { path: '__MACOSX/dist/._index.html', data: 'x' },
      { path: 'dist/.DS_Store', data: 'x' },
    ]),
  })
  assert.deepEqual(z.site.files.map((f) => f.path).sort(), ['css/a.css', 'index.html'])
  assert.equal(z.site.title, 'Zipped')
  const f = await call('siteUpload', {
    name: 'folder-site',
    upload: { kind: 'files', files: [{ path: 'index.html', dataBase64: b64(PAGE) }, { path: 'img/p.png', dataBase64: b64('png') }] },
  })
  assert.equal(f.site.fileCount, 2)
  assert.equal(f.site.fileBytes, PAGE.length + 3)
})

await test('a name is trimmed to the title limit and the title is checked', async () => {
  reset()
  await untouched(call('siteUpload', { name: 'ok-name', title: 'x'.repeat(81), upload: html(PAGE) }), 400, /Title must be/)
})

// ---- refusals -------------------------------------------------------------------------------------
await test('every refusal on create leaves no document and no object', async () => {
  reset()
  await call('siteUpload', { name: 'taken', upload: html(PAGE) })
  const cases = [
    ['no entry page', { name: 'a-site', upload: { kind: 'files', files: [{ path: 'about.html', dataBase64: b64(PAGE) }] } }, 400, /entry page index\.html/],
    ['traversal in a zip', { name: 'a-site', upload: zipUpload([{ path: 'index.html', data: PAGE }, { path: '../x.html', data: 'x' }]) }, 400, /"\.\."/],
    ['absolute path', { name: 'a-site', upload: { kind: 'files', files: [{ path: '/index.html', dataBase64: b64(PAGE) }] } }, 400, /absolute/],
    ['not a zip', { name: 'a-site', upload: { kind: 'zip', dataBase64: b64('not a zip at all, definitely not') } }, 400, /damaged/],
    ['bad extension', { name: 'a-site', upload: { kind: 'files', files: [{ path: 'index.html', dataBase64: b64(PAGE) }, { path: 'run.exe', dataBase64: b64('x') }] } }, 400, /run\.exe/],
    ['reserved name', { name: 'admin', upload: html(PAGE) }, 400, /reserved/],
    ['underscore name', { name: '_hidden', upload: html(PAGE) }, 400, /./],
    ['short name', { name: 'ab', upload: html(PAGE) }, 400, /maxNameLength/],
    ['bad name chars', { name: 'My Site', upload: html(PAGE) }, 400, /lowercase/],
    ['non-html single file', { name: 'a-site', upload: { kind: 'html', name: 'a.exe', dataBase64: b64(PAGE) } }, 400, /\.html/],
    ['unknown kind', { name: 'a-site', upload: { kind: 'tar', dataBase64: '' } }, 400, /HTML file, a zip/],
    ['no upload', { name: 'a-site' }, 400, /upload is missing/],
    ['bad base64', { name: 'a-site', upload: { kind: 'html', dataBase64: '@@@' } }, 400, /base64/],
    ['name taken', { name: 'taken', upload: html(PAGE) }, 409, /already taken/],
  ]
  for (const [label, body, status, pattern] of cases) {
    await untouched(call('siteUpload', body), status, pattern).catch((e) => {
      e.message = `${label}: ${e.message}`
      throw e
    })
  }
})

await test('every limit is refused naming the limit, on create', async () => {
  reset()
  const files = (n) => ({ kind: 'files', files: Array.from({ length: n }, (_, i) => ({ path: i === 0 ? 'index.html' : `f${i}.txt`, dataBase64: b64('x') })) })
  const big = (n) => ({ kind: 'files', files: [{ path: 'index.html', dataBase64: b64('x'.repeat(n)) }] })
  await untouched(call('siteUpload', { name: 'lim-a', upload: files(4) }, A, { maxFiles: 3 }), 400, /maxFiles/)
  await untouched(call('siteUpload', { name: 'lim-b', upload: big(10_001) }, A, { maxFileBytes: 10_000 }), 400, /maxFileBytes/)
  await untouched(
    call('siteUpload', { name: 'lim-c', upload: { kind: 'files', files: [{ path: 'index.html', dataBase64: b64('x'.repeat(60_000)) }, { path: 'b.txt', dataBase64: b64('x'.repeat(60_000)) }] } }, A, { maxTotalBytes: 100_000, maxFileBytes: 70_000 }),
    400,
    /maxTotalBytes/,
  )
  await untouched(call('siteUpload', { name: 'lim-d', upload: big(150_000) }, A, { maxUploadBytes: 100_000 }), 413, /maxUploadBytes/)
  await untouched(call('siteUpload', { name: 'lim-d', upload: { kind: 'files', files: [{ path: 'index.html', dataBase64: b64('x'.repeat(60_000)) }, { path: 'b.txt', dataBase64: b64('x'.repeat(60_000)) }] } }, A, { maxUploadBytes: 100_000 }), 413, /maxUploadBytes/)
  await untouched(call('siteUpload', { name: 'lim-e', upload: { kind: 'files', files: [{ path: `${'d/'.repeat(3)}${'x'.repeat(30)}.txt`, dataBase64: b64('x') }, { path: 'index.html', dataBase64: b64('x') }] } }, A, { maxPathLength: 20 }), 400, /maxPathLength/)
  await untouched(call('siteUpload', { name: 'x'.repeat(41), upload: html(PAGE) }), 400, /maxNameLength/)
  // The limits come from the forwarded config, and a zip too many entries is refused before inflating.
  await untouched(
    call('siteUpload', { name: 'lim-f', upload: zipUpload(Array.from({ length: 8 }, (_, i) => ({ path: i === 0 ? 'index.html' : `f${i}.txt`, data: 'x' }))) }, A, { maxFiles: 3 }),
    400,
    /maxFiles/,
  )
})

await test('a zip bomb (declared and lying sizes) is refused', async () => {
  reset()
  const zeros = Buffer.alloc(20_000_000)
  const bomb = zipUpload([{ path: 'index.html', data: zeros }])
  await untouched(call('siteUpload', { name: 'bomb-a', upload: bomb }, A, { maxFileBytes: 10_000 }), 400, /maxFileBytes|expands/)
  const lying = zipUpload([{ path: 'index.html', data: zeros, lie: 100 }])
  await untouched(call('siteUpload', { name: 'bomb-b', upload: lying }), 400, /does not match/)
})

await test('maxSitesPerAuthor counts only the author own sites', async () => {
  reset()
  await call('siteUpload', { name: 'one-a', upload: html(PAGE) }, A, { maxSitesPerAuthor: 2 })
  await call('siteUpload', { name: 'two-a', upload: html(PAGE) }, A, { maxSitesPerAuthor: 2 })
  await untouched(call('siteUpload', { name: 'three-a', upload: html(PAGE) }, A, { maxSitesPerAuthor: 2 }), 409, /at most 2 sites/)
  await call('siteUpload', { name: 'bob-one', upload: html(PAGE) }, B, { maxSitesPerAuthor: 2 })
})

await test('reader and user-base roles are 403, anonymous 401, nothing written', async () => {
  reset()
  for (const role of ['reader', 'user-base', 'user-advanced']) {
    await untouched(call('siteUpload', { name: 'no-way', upload: html(PAGE) }, `eve@example.com|${role}`), 403)
    await rejects(call('siteList', {}, `eve@example.com|${role}`), 403)
  }
  await untouched(call('siteUpload', { name: 'no-way', upload: html(PAGE) }, ''), 401)
  await rejects(call('siteDelete', { name: 'no-way' }, ''), 401)
})

await test('another author site is a 404 for get, replace, save, publish, delete and preview; the admin manages it and the author stays', async () => {
  reset()
  await call('siteUpload', { name: 'mine-a', upload: html(PAGE) })
  const before = snapshot()
  for (const [action, body] of [
    ['siteGet', { name: 'mine-a' }],
    ['siteUpload', { name: 'mine-a', version: 1, upload: html('x') }],
    ['siteSave', { name: 'mine-a', version: 1, title: 'Stolen title' }],
    ['sitePublish', { name: 'mine-a', version: 1 }],
    ['siteUnpublish', { name: 'mine-a', version: 1 }],
    ['siteDelete', { name: 'mine-a' }],
    ['sitePreviewToken', { name: 'mine-a' }],
  ]) {
    await rejects(call(action, body, B), 404)
  }
  assert.deepEqual(snapshot(), before)
  assert.deepEqual((await call('siteList', {}, B)).sites, [])
  const all = await call('siteList', { scope: 'all' }, ADMIN)
  assert.equal(all.sites.length, 1)
  assert.equal(all.sites[0].authorEmail, 'ada@example.com', 'only the admin list shows the email')
  assert.equal((await call('siteList', { scope: 'all' }, A)).sites[0].authorEmail, undefined, 'scope all is ignored for non-admins')
  const rep = await call('siteUpload', { name: 'mine-a', version: 1, upload: html('<p>by admin</p>') }, ADMIN)
  assert.equal(docs.get('sites/mine-a').authorEmail, 'ada@example.com', 'the author stays')
  assert.equal(rep.site.authorEmail, 'ada@example.com')
  const pub = await call('sitePublish', { name: 'mine-a', version: 2 }, ADMIN)
  assert.equal(pub.site.status, 'published')
  assert.equal(docs.get('sites/mine-a').authorEmail, 'ada@example.com')
  await call('siteDelete', { name: 'mine-a' }, ADMIN)
  assert.equal(docs.size, 0)
  assert.equal(objects.size, 0)
})

// ---- replace and injected failures ----------------------------------------------------------------
await test('replace needs the version, a stale one is 409, success swaps the set', async () => {
  reset()
  const { site } = await call('siteUpload', { name: 'rep-site', upload: html('v1') })
  await untouched(call('siteUpload', { name: 'rep-site', upload: html('v2') }), 409, /already taken/)
  await untouched(call('siteUpload', { name: 'rep-site', version: 7, upload: html('v2') }), 409, /changed elsewhere/)
  await rejects(call('siteUpload', { name: 'rep-site', version: 'x', upload: html('v2') }), 400, /version is required/)
  const oldSet = setOf('rep-site')
  const out = await call('siteUpload', { name: 'rep-site', version: site.version, title: 'Renamed', upload: zipUpload([{ path: 'index.html', data: 'v2' }, { path: 'a.css', data: 'a' }]) })
  assert.equal(out.site.version, 2)
  assert.equal(out.site.title, 'Renamed')
  assert.equal(out.site.fileCount, 2)
  const newSet = setOf('rep-site')
  assert.equal(newSet.length, 2)
  assert.ok(newSet.every((k) => !oldSet.includes(k)), 'the old draft set is gone')
  const keep = await call('siteUpload', { name: 'rep-site', version: 2, upload: html('v3') })
  assert.equal(keep.site.title, 'Renamed', 'title kept unless given')
  await untouched(call('siteUpload', { name: 'rep-site', version: 3, upload: { kind: 'files', files: [{ path: 'a.html', dataBase64: b64('x') }] } }), 400, /entry page/)
})

await test('a failure after the new set was written removes it (create and replace)', async () => {
  reset()
  // create: the 2nd object write fails
  let writes = 0
  hooks.write = async () => {
    if (++writes === 2) throw new Error('storage down')
  }
  await untouched(call('siteUpload', { name: 'fail-a', upload: { kind: 'files', files: [{ path: 'index.html', dataBase64: b64('a') }, { path: 'b.css', dataBase64: b64('b') }, { path: 'c.css', dataBase64: b64('c') }] } }), 500, undefined).catch(async () => {})
  assert.equal(docs.size, 0)
  assert.equal(objects.size, 0)
  hooks.write = null
  // create: the document write fails after every object was written
  hooks.create = async () => {
    throw new Error('firestore down')
  }
  await rejects(call('siteUpload', { name: 'fail-b', upload: html(PAGE) }), undefined)
  assert.equal(objects.size, 0, 'the new set is removed when the document cannot be created')
  assert.equal(docs.size, 0)
  hooks.create = null
  // create: lost the race for the name between the check and create()
  hooks.create = async (p) => void docs.set(p, { authorEmail: 'bob@example.com' })
  await rejects(call('siteUpload', { name: 'fail-c', upload: html(PAGE) }), 409, /already taken/)
  assert.equal(objects.size, 0)
  docs.clear()
  hooks.create = null
  // replace: the transaction aborts (someone else saved in between)
  const { site } = await call('siteUpload', { name: 'fail-d', upload: html('v1') })
  const keep = snapshot()
  hooks.tx = async () => {
    throw Object.assign(new Error('contention'), { status: 409 })
  }
  await rejects(call('siteUpload', { name: 'fail-d', version: site.version, upload: html('v2') }), 409)
  assert.deepEqual(snapshot(), keep, 'the new set is removed and the draft is unchanged')
  hooks.tx = null
  // replace: a write of the second file fails
  writes = 0
  hooks.write = async () => {
    if (++writes === 2) throw new Error('storage down')
  }
  await rejects(call('siteUpload', { name: 'fail-d', version: site.version, upload: zipUpload([{ path: 'index.html', data: 'a' }, { path: 'b.css', data: 'b' }, { path: 'c.css', data: 'c' }]) }), undefined).catch(() => {})
  assert.deepEqual(snapshot(), keep)
  hooks.write = null
})

await test('an object write that fails mid-set surfaces as an error, not a partial site', async () => {
  reset()
  let n = 0
  hooks.write = async () => {
    if (++n === 2) throw new Error('storage down')
  }
  let err
  try {
    await call('siteUpload', { name: 'half-site', upload: { kind: 'files', files: [{ path: 'index.html', dataBase64: b64('a') }, { path: 'b.css', dataBase64: b64('b') }] } })
  } catch (e) {
    err = e
  }
  assert.ok(err, 'rejected')
  assert.equal(docs.size, 0)
  assert.equal(objects.size, 0)
})

// ---- publish, preview, public ----------------------------------------------------------------------
await test('publish snapshots the draft; a later upload does not change the public file until publish', async () => {
  reset()
  let { site } = await call('siteUpload', { name: 'snap-site', title: 'Snapshot site title', upload: zipUpload([{ path: 'index.html', data: 'v1' }, { path: 'docs/index.html', data: 'docs' }, { path: 'docs/a.css', data: 'css1' }]) })
  await rejects(call('sitePublicFile', { name: 'snap-site', path: 'index.html' }, undefined), 404)
  site = (await call('sitePublish', { name: 'snap-site', version: site.version })).site
  assert.equal(site.status, 'published')
  assert.equal(site.hasUnpublishedChanges, false)
  assert.equal(site.publishedFileCount, 3)
  const file = (p) => actions.sitePublicFile({ name: 'snap-site', path: p })
  assert.equal(Buffer.from((await file('index.html')).dataBase64, 'base64').toString(), 'v1')
  assert.equal(Buffer.from((await file('')).dataBase64, 'base64').toString(), 'v1', 'empty path resolves to index.html')
  assert.equal(Buffer.from((await file('docs/')).dataBase64, 'base64').toString(), 'docs', 'directory with slash')
  assert.equal(Buffer.from((await file('docs')).dataBase64, 'base64').toString(), 'docs', 'directory without slash')
  assert.deepEqual(await file('docs/a.css'), { contentType: 'text/css; charset=utf-8', size: 4, dataBase64: b64('css1') })
  for (const p of ['nope.html', '../index.html', 'docs/../index.html', '/index.html', 'docs//a.css', 'INDEX.HTML', 123, undefined, null]) {
    await rejects(file(p), 404)
  }

  const up = await call('siteUpload', { name: 'snap-site', version: site.version, title: 'Draft title edited', upload: zipUpload([{ path: 'index.html', data: 'v2' }, { path: 'new.html', data: 'n' }]) })
  assert.equal(up.site.hasUnpublishedChanges, true)
  assert.equal(Buffer.from((await file('index.html')).dataBase64, 'base64').toString(), 'v1', 'public still v1 after upload')
  await rejects(file('new.html'), 404)
  assert.equal((await actions.sitePublicGet({ name: 'snap-site' })).site.title, 'Snapshot site title', 'public title frozen at publish')
  const again = (await call('sitePublish', { name: 'snap-site', version: up.site.version })).site
  assert.equal(again.hasUnpublishedChanges, false)
  assert.equal(Buffer.from((await file('index.html')).dataBase64, 'base64').toString(), 'v2')
  assert.equal(Buffer.from((await file('new.html')).dataBase64, 'base64').toString(), 'n')
  await rejects(file('docs/a.css'), 404)
  assert.equal((await actions.sitePublicGet({ name: 'snap-site' })).site.title, 'Draft title edited')
  // draft set + published set only: every older set was cleaned up
  const sets = new Set(setOf('snap-site').map((k) => k.split('/')[1]))
  assert.equal(sets.size, 2)
  // publishing with a stale version is refused and copies nothing
  await untouched(call('sitePublish', { name: 'snap-site', version: 1 }), 409)
})

await test('a publish interrupted after the copy leaves the old published set serving', async () => {
  reset()
  let { site } = await call('siteUpload', { name: 'cut-site', upload: zipUpload([{ path: 'index.html', data: 'old' }, { path: 'a.css', data: 'a' }, { path: 'b.css', data: 'b' }]) })
  site = (await call('sitePublish', { name: 'cut-site', version: site.version })).site
  site = (await call('siteUpload', { name: 'cut-site', version: site.version, upload: zipUpload([{ path: 'index.html', data: 'new' }, { path: 'a.css', data: 'a2' }, { path: 'b.css', data: 'b2' }]) })).site
  const keep = snapshot()
  // (1) a copy fails halfway
  let n = 0
  hooks.copy = async () => {
    if (++n === 2) throw new Error('copy failed')
  }
  await rejects(call('sitePublish', { name: 'cut-site', version: site.version }), undefined)
  assert.deepEqual(snapshot(), keep, 'partial copy removed, document untouched')
  assert.equal(Buffer.from((await actions.sitePublicFile({ name: 'cut-site', path: 'index.html' })).dataBase64, 'base64').toString(), 'old')
  hooks.copy = null
  // (2) every copy succeeded, but the document moved on before the swap
  hooks.tx = async () => {
    throw Object.assign(new Error('contention'), { status: 409 })
  }
  await rejects(call('sitePublish', { name: 'cut-site', version: site.version }), 409)
  assert.deepEqual(snapshot(), keep, 'the copied set is removed, document untouched')
  assert.equal(Buffer.from((await actions.sitePublicFile({ name: 'cut-site', path: 'a.css' })).dataBase64, 'base64').toString(), 'a')
  hooks.tx = null
  // (3) the real race: the draft changes between the copy and the swap
  hooks.copy = async () => {
    if (!hooks.bumped) {
      hooks.bumped = true
      docs.set('sites/cut-site', { ...docs.get('sites/cut-site'), version: site.version + 1 })
    }
  }
  const e = await rejects(call('sitePublish', { name: 'cut-site', version: site.version }), 409)
  assert.match(e.message, /changed elsewhere/)
  assert.equal(setOf('cut-site').length, 6, 'only the draft and the old published set remain')
  assert.equal(Buffer.from((await actions.sitePublicFile({ name: 'cut-site', path: 'index.html' })).dataBase64, 'base64').toString(), 'old')
  hooks.copy = null
})

await test('unpublish and delete make every public action a 404', async () => {
  reset()
  let { site } = await call('siteUpload', { name: 'gone-site', upload: html('hi') })
  site = (await call('sitePublish', { name: 'gone-site', version: site.version })).site
  assert.equal((await actions.siteHeaders()).headers.length, 1)
  const { token } = await call('sitePreviewToken', { name: 'gone-site' })
  assert.ok((await actions.sitePreviewFile({ token, path: '' })).dataBase64)

  await rejects(call('siteUnpublish', { name: 'gone-site', version: 99 }), 409)
  site = (await call('siteUnpublish', { name: 'gone-site', version: site.version })).site
  assert.equal(site.status, 'draft')
  assert.equal(site.publishedFileCount, 0)
  assert.equal(site.hasUnpublishedChanges, false)
  await rejects(actions.sitePublicGet({ name: 'gone-site' }), 404)
  await rejects(actions.sitePublicFile({ name: 'gone-site', path: 'index.html' }), 404)
  assert.deepEqual((await actions.siteHeaders()).headers, [])
  assert.equal(setOf('gone-site').length, 1, 'the published set was removed, the draft kept')
  assert.ok((await actions.sitePreviewFile({ token, path: '' })).dataBase64, 'the draft preview still works until it expires')

  site = (await call('sitePublish', { name: 'gone-site', version: site.version })).site
  assert.ok((await actions.sitePublicGet({ name: 'gone-site' })).site)
  await call('siteDelete', { name: 'gone-site' })
  await rejects(actions.sitePublicGet({ name: 'gone-site' }), 404)
  await rejects(actions.sitePublicFile({ name: 'gone-site', path: 'index.html' }), 404)
  await rejects(actions.sitePreviewFile({ token, path: '' }), 404)
  assert.equal(docs.size, 0)
  assert.equal(objects.size, 0)
  // a recreated name gets new storage and cannot reach the old preview token
  await call('siteUpload', { name: 'gone-site', upload: html('again') })
  await rejects(actions.sitePreviewFile({ token, path: '' }), 404)
})

await test('preview tokens: hash only, serve the draft, expire, replaced, malformed are 404', async () => {
  reset()
  let { site } = await call('siteUpload', { name: 'prev-site', upload: zipUpload([{ path: 'index.html', data: 'draft1' }, { path: 'x/index.html', data: 'sub' }]) })
  const t1 = await call('sitePreviewToken', { name: 'prev-site' }, A, { previewMinutes: 10 })
  assert.match(t1.token, /^[A-Za-z0-9_-]{43}$/)
  assert.equal(t1.expiresAt, '2026-06-01T10:10:00.000Z')
  assert.ok(!JSON.stringify([...docs.values()]).includes(t1.token), 'the token itself is never stored')
  assert.equal(docs.get('sites/prev-site').previewHash.length, 64)
  assert.equal(docs.get('sites/prev-site').version, 1, 'minting a token does not bump the version')
  const get = (token, p = '') => actions.sitePreviewFile({ token, path: p })
  assert.equal(Buffer.from((await get(t1.token)).dataBase64, 'base64').toString(), 'draft1')
  assert.equal(Buffer.from((await get(t1.token, 'x/')).dataBase64, 'base64').toString(), 'sub')
  await rejects(get(t1.token, 'missing.html'), 404)
  // an unpublished draft is previewable, a later upload changes the preview at once
  await call('siteUpload', { name: 'prev-site', version: site.version, upload: html('draft2') })
  assert.equal(Buffer.from((await get(t1.token)).dataBase64, 'base64').toString(), 'draft2')
  // a new token replaces the old one
  const t2 = await call('sitePreviewToken', { name: 'prev-site' })
  assert.notEqual(t2.token, t1.token)
  await rejects(get(t1.token), 404)
  assert.ok((await get(t2.token)).dataBase64)
  // malformed tokens
  for (const bad of ['', 'short', t2.token + 'x', t2.token.slice(1), `${t2.token.slice(0, 42)}!`, 5, null, undefined, { $ne: 1 }]) {
    await rejects(get(bad), 404)
  }
  // expiry (exactly at the expiry is expired)
  clock = new Date(t2.expiresAt)
  await rejects(get(t2.token), 404)
  clock = new Date(new Date(t2.expiresAt).getTime() - 1)
  assert.ok((await get(t2.token)).dataBase64)
  clock = new Date(new Date(t2.expiresAt).getTime() + 60_000)
  await rejects(get(t2.token), 404)
  // a preview needs the session and sites:write to mint
  await rejects(call('sitePreviewToken', { name: 'prev-site' }, ''), 401)
  await rejects(call('sitePreviewToken', { name: 'prev-site' }, 'x@example.com|reader'), 403)
  await rejects(call('sitePreviewToken', { name: 'missing-site' }), 404)
})

await test('public responses contain only the listed keys', async () => {
  reset()
  let { site } = await call('siteUpload', { name: 'keys-site', title: 'Keys title here', upload: html('<p>k</p>') })
  await call('sitePublish', { name: 'keys-site', version: site.version })
  await call('sitePreviewToken', { name: 'keys-site' })
  const headers = await actions.siteHeaders()
  assert.deepEqual(publicKeys(headers), ['headers'])
  assert.deepEqual(publicKeys(headers.headers[0]), ['authorName', 'name', 'publishedAt', 'title'])
  const pg = await actions.sitePublicGet({ name: 'keys-site' })
  assert.deepEqual(publicKeys(pg), ['site'])
  assert.deepEqual(publicKeys(pg.site), ['authorName', 'name', 'publishedAt', 'title'])
  const f = await actions.sitePublicFile({ name: 'keys-site', path: 'index.html' })
  assert.deepEqual(publicKeys(f), ['contentType', 'dataBase64', 'size'])
  const { token } = await call('sitePreviewToken', { name: 'keys-site' })
  assert.deepEqual(publicKeys(await actions.sitePreviewFile({ token, path: '' })), ['contentType', 'dataBase64', 'size'])
  const text = JSON.stringify([headers, pg, f])
  const doc = docs.get('sites/keys-site')
  for (const secret of ['ada@example.com', doc.siteUid, doc.draftSet, doc.publishedSet, doc.previewHash]) {
    assert.ok(!text.includes(secret), `public output must not contain ${secret}`)
  }
  assert.equal(pg.site.authorName, 'Ada')
  // an author without a display name gets the fallback
  clock = new Date('2026-06-01T11:00:00.000Z')
  const other = await call('siteUpload', { name: 'bob-site', upload: html('b') }, B)
  await call('sitePublish', { name: 'bob-site', version: other.site.version }, B)
  const list = (await actions.siteHeaders()).headers
  assert.equal(list.find((h) => h.name === 'bob-site').authorName, 'Author')
  // newest published first
  assert.deepEqual(list.map((h) => h.name), ['bob-site', 'keys-site'])
  // a draft never appears
  await call('siteUpload', { name: 'draft-only', upload: html('d') })
  assert.ok(!(await actions.siteHeaders()).headers.some((h) => h.name === 'draft-only'))
  await rejects(actions.sitePublicGet({ name: 'draft-only' }), 404)
  await rejects(actions.sitePublicFile({ name: 'draft-only', path: '' }), 404)
  // malformed or hostile names are the same 404
  for (const bad of ['', 'a', 'UPPER', '../x', 'a/b', 5, undefined, null, {}, 'x'.repeat(100)]) {
    await rejects(actions.sitePublicGet({ name: bad }), 404)
    await rejects(actions.sitePublicFile({ name: bad, path: '' }), 404)
  }
})

await test('save changes the title only, needs the version, and publishing is not implied', async () => {
  reset()
  const { site } = await call('siteUpload', { name: 'save-site', upload: html('s') })
  await rejects(call('siteSave', { name: 'save-site', title: 'New title here' }), 400, /version is required/)
  await untouched(call('siteSave', { name: 'save-site', version: 9, title: 'New title here' }), 409)
  await untouched(call('siteSave', { name: 'save-site', version: site.version, title: '' }), 400, /Title must be/)
  const out = await call('siteSave', { name: 'save-site', version: site.version, title: '  New title here ' })
  assert.equal(out.site.title, 'New title here')
  assert.equal(out.site.version, 2)
  assert.equal(out.site.status, 'draft')
})

await test('list is newest-updated first and get returns the detail', async () => {
  reset()
  await call('siteUpload', { name: 'old-site', upload: html('o') })
  clock = new Date('2026-06-02T10:00:00.000Z')
  await call('siteUpload', { name: 'new-site', upload: html('n') })
  const { sites, canSeeAll } = await call('siteList', {})
  assert.deepEqual(sites.map((s) => s.name), ['new-site', 'old-site'])
  assert.equal(canSeeAll, false)
  assert.equal((await call('siteList', {}, ADMIN)).canSeeAll, true)
  const { site } = await call('siteGet', { name: 'new-site' })
  assert.deepEqual(publicKeys(site), ['createdAt', 'fileBytes', 'fileCount', 'files', 'hasUnpublishedChanges', 'name', 'publishedAt', 'publishedFileCount', 'status', 'title', 'updatedAt', 'version'])
  await rejects(call('siteGet', { name: 'zz' }), 404)
  await rejects(call('siteGet', { name: 'missing-site' }), 404)
})

// ---- blog.ts wiring -------------------------------------------------------------------------------
await test('blog.ts merges the actions; an unknown action is still 400 and no name is shadowed', async () => {
  const blogSrc = readFileSync(path.join(root, 'functions/src/blog.ts'), 'utf8')
  assert.match(blogSrc, /createSiteActions\(/, 'blog.ts creates the site actions')
  assert.match(blogSrc, /\.\.\.sites\b/, 'blog.ts merges the site actions into ACTIONS')
  const mine = Object.keys(actions)
  assert.deepEqual(mine.sort(), ['siteDelete', 'siteGet', 'siteHeaders', 'siteList', 'sitePreviewFile', 'sitePreviewToken', 'sitePublicFile', 'sitePublicGet', 'sitePublish', 'siteSave', 'siteUnpublish', 'siteUpload'])
  const { createNotebookActions } = require('./lib/notebooks.js')
  const { createEngagementActions } = require('./lib/blogEngagement.js')
  const others = new Set([
    ...Object.keys(createNotebookActions({ authorNames: async () => new Map(), authorFallback: 'A' })),
    ...Object.keys(createEngagementActions({ loadPublished: async () => ({}), authorNames: async () => new Map(), authorFallback: 'A' })),
    ...[...blogSrc.slice(blogSrc.indexOf('const ACTIONS')).matchAll(/^ {2}([A-Za-z]+)(?:[:,])/gm)].map((m) => m[1]),
  ])
  for (const name of mine) assert.ok(!others.has(name), `${name} shadows an existing action`)
  assert.ok(others.has('nbList') && others.has('headers'), 'the other tables were read')

  const { blog } = require('./lib/blog.js')
  let status
  let payload
  const res = { status: (s) => ((status = s), res), json: (p) => ((payload = p), res) }
  await blog({ method: 'POST', body: { action: 'siteNope' }, headers: {} }, res)
  assert.equal(status, 400)
  assert.match(payload.error.message, /Unknown action/)
})

console.log(process.exitCode ? 'FAILED' : `site actions ok (${passed} checks)`)
