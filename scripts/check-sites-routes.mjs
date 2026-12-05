#!/usr/bin/env node
// Contract check for the static-site routes (OpenSpec change static-sites, issue #161, tasks 5.2 and 5.3).
// The real route handlers and src/middleware/sitesService.ts run in Node; a small loader hook replaces
// only the edges that cannot run outside Next: `server-only` (empty), `next/server` (resolved to its
// file), the Cloud Function call (a stub driven by globalThis.__fn), the sites config reader
// (globalThis.__cfg) and the profile and blog config readers (unused here). No Next server, no network.
// Run: node --experimental-strip-types --no-warnings scripts/check-sites-routes.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const nextServer = pathToFileURL(path.join(root, 'node_modules/next/server.js')).href

const stubs = {
  'cloudFunctions.ts': `export class CloudFunctionError extends Error { constructor(status, message) { super(message); this.status = status } }
export async function callCloudFunction(name, body) { return globalThis.__fn(name, body) }`,
  'sitesConfigService.ts': `export async function getSitesConfig() { return globalThis.__cfg }`,
  'profileService.ts': `export async function getProfile() { return { nav: { drawerItems: [] } } }`,
  'blogConfigService.ts': `export async function getBlogConfig() { return { enabled: true, writeRoles: ['admin'] } }`,
}
const hooks = `
const stubs = ${JSON.stringify(stubs)}
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'server-only') return { url: 'data:text/javascript,', shortCircuit: true }
  if (specifier === 'next/server') {
    const shim = 'import m from ' + ${JSON.stringify(JSON.stringify(nextServer))} + '; export const NextRequest = m.NextRequest; export const NextResponse = m.NextResponse; export default m'
    return { url: 'data:text/javascript,' + encodeURIComponent(shim), format: 'module', shortCircuit: true }
  }
  const resolved = await nextResolve(specifier, context)
  for (const [file, source] of Object.entries(stubs)) {
    if (resolved.url.endsWith('/middleware/' + file)) {
      return { url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true }
    }
  }
  return resolved
}
`
register('data:text/javascript,' + encodeURIComponent(hooks), pathToFileURL('./'))

const { NextRequest } = await import(nextServer)
const { HOSTED_CSP } = await import(path.join(root, 'src/lib/siteHeaders.ts'))
const { isHostedSitePath } = await import(path.join(root, 'src/lib/access.ts'))

const R = (rel) => import(path.join(root, rel))
const list = await R('src/app/api/sites/route.ts')
const one = await R('src/app/api/sites/[name]/route.ts')
const publish = await R('src/app/api/sites/[name]/publish/route.ts')
const preview = await R('src/app/api/sites/[name]/preview/route.ts')
const headersRoute = await R('src/app/api/site/headers/route.ts')
const hosted = await R('src/app/sites/[name]/f/[[...path]]/route.ts')
const previewFile = await R('src/app/site-preview/[token]/[[...path]]/route.ts')
const service = await R('src/middleware/sitesService.ts')

let passed = 0
const ok = (name) => {
  passed++
  console.log(`ok - ${name}`)
}

const baseConfig = {
  enabled: true,
  maxSitesPerAuthor: 20,
  maxUploadBytes: 6_000_000,
  maxTotalBytes: 20_000_000,
  maxFileBytes: 5_000_000,
  maxFiles: 200,
  maxPathLength: 150,
  maxNameLength: 40,
  maxTitleLength: 80,
  previewMinutes: 30,
}
const TOKEN = 'A'.repeat(43)
const SESSIONS = { author: 'notebook-creator', reader: 'reader', admin: 'admin' }
const calls = []
let failNext = null
const b64 = (s) => Buffer.from(s).toString('base64')

const detail = {
  name: 'my-site',
  title: 'My site',
  status: 'draft',
  version: 1,
  createdAt: 'a',
  updatedAt: 'b',
  publishedAt: null,
  fileCount: 1,
  fileBytes: 5,
  hasUnpublishedChanges: true,
  files: [{ path: 'index.html', size: 5, type: 'text/html; charset=utf-8' }],
  publishedFileCount: 0,
}

globalThis.__cfg = baseConfig
globalThis.__fn = async (name, body) => {
  calls.push({ name, body })
  if (failNext) {
    const err = failNext
    failNext = null
    throw err
  }
  if (name === 'sessionVerify') {
    const role = SESSIONS[body.cookie]
    if (!role) {
      throw new FnError(401, 'no')
    }
    return { email: `${body.cookie}@x.test`, role }
  }
  switch (body.action) {
    case 'siteList':
      return { sites: [detail], canSeeAll: false }
    case 'siteGet':
    case 'siteUpload':
    case 'siteSave':
    case 'sitePublish':
    case 'siteUnpublish':
      return { site: { ...detail, authorEmail: undefined } }
    case 'siteDelete':
      return { success: true }
    case 'sitePreviewToken':
      return { token: TOKEN, expiresAt: 'later' }
    case 'siteHeaders':
      return { headers: [{ name: 'my-site', title: 'T', publishedAt: 'p', authorName: 'A', authorEmail: 'leak@x.test' }] }
    case 'sitePublicGet':
      return { site: { name: body.name, title: 'T', publishedAt: 'p', authorName: 'A', siteUid: 'secret' } }
    case 'sitePublicFile':
      if (body.path === 'missing.html') throw await notFoundErr()
      return { contentType: 'text/html; charset=utf-8', size: 5, dataBase64: b64(`<p>${body.path}</p>`) }
    case 'sitePreviewFile':
      return { contentType: 'text/css; charset=utf-8', size: 1, dataBase64: b64('a{}') }
    default:
      throw new Error(`unexpected action ${body.action}`)
  }
}
const notFoundErr = async () => new FnError(404, 'not found')
const FnError = (await import(path.join(root, 'src/middleware/cloudFunctions.ts'))).CloudFunctionError

const req = (url, init = {}, cookie) => {
  const headers = new Headers(init.headers)
  if (cookie) headers.set('cookie', `__session=${cookie}`)
  return new NextRequest(`http://localhost:3000${url}`, { ...init, headers })
}
const ctx = (p) => ({ params: Promise.resolve(p) })
const json = (obj, extra = {}) => ({ method: 'POST', body: JSON.stringify(obj), headers: { 'content-type': 'application/json', ...extra } })

// ---- 5.2 authoring routes -------------------------------------------------------------------------
{
  for (const handler of [
    () => list.GET(req('/api/sites')),
    () => list.POST(req('/api/sites', json({}))),
    () => one.GET(req('/api/sites/my-site'), ctx({ name: 'my-site' })),
    () => one.PATCH(req('/api/sites/my-site', { method: 'PATCH', body: '{}' }), ctx({ name: 'my-site' })),
    () => one.DELETE(req('/api/sites/my-site', { method: 'DELETE' }), ctx({ name: 'my-site' })),
    () => publish.POST(req('/api/sites/my-site/publish', json({})), ctx({ name: 'my-site' })),
    () => publish.DELETE(req('/api/sites/my-site/publish', { method: 'DELETE' }), ctx({ name: 'my-site' })),
    () => preview.POST(req('/api/sites/my-site/preview', json({})), ctx({ name: 'my-site' })),
  ]) {
    calls.length = 0
    const anon = await handler()
    assert.equal(anon.status, 401)
    assert.equal(calls.length, 0, 'anonymous request reached the function')
  }
  ok('anonymous: 401 on every authoring route, no function call')
}
{
  const handlers = (c) => [
    () => list.GET(req('/api/sites', {}, c)),
    () => list.POST(req('/api/sites', json({ name: 'my-site', upload: {} }), c)),
    () => one.GET(req('/api/sites/my-site', {}, c), ctx({ name: 'my-site' })),
    () => publish.POST(req('/api/sites/my-site/publish', json({ version: 1 }), c), ctx({ name: 'my-site' })),
    () => preview.POST(req('/api/sites/my-site/preview', json({}), c), ctx({ name: 'my-site' })),
  ]
  for (const h of handlers('reader')) {
    calls.length = 0
    assert.equal((await h()).status, 403)
    assert.deepEqual(calls.filter((c) => c.body.action).length, 0, 'reader reached a site action')
  }
  ok('reader: 403 on authoring routes, no site action called')
  for (const h of handlers('author')) {
    const res = await h()
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('cache-control'), 'no-store, max-age=0')
  }
  ok('author (notebook-creator): 200, no-store, JSON')
}
{
  calls.length = 0
  const res = await list.POST(
    req('/api/sites', json({ name: 'my-site', title: 'T', version: 3, upload: { kind: 'zip', dataBase64: 'AA==' }, authorEmail: 'evil@x', siteUid: 'x' }), 'author'),
  )
  assert.equal(res.status, 200)
  const body = calls.find((c) => c.body.action === 'siteUpload').body
  assert.equal(body.cookie, 'author')
  assert.equal(body.name, 'my-site')
  assert.equal(body.version, 3)
  assert.ok(body.config && !('enabled' in body.config) && body.config.maxUploadBytes === 6_000_000)
  assert.ok(!('authorEmail' in body) && !('siteUid' in body))
  ok('upload forwards only name/title/version/upload plus the config limits')
}
{
  globalThis.__cfg = { ...baseConfig, enabled: false }
  for (const h of [
    () => list.GET(req('/api/sites', {}, 'author')),
    () => one.GET(req('/api/sites/my-site', {}, 'author'), ctx({ name: 'my-site' })),
    () => preview.POST(req('/api/sites/my-site/preview', json({}), 'author'), ctx({ name: 'my-site' })),
  ]) {
    assert.equal((await h()).status, 404)
  }
  assert.deepEqual(await (await headersRoute.GET()).json(), [])
  assert.equal(await service.getPublicSite('my-site'), null)
  globalThis.__cfg = baseConfig
  ok('feature off: authoring 404, public headers [], getPublicSite null')
}
{
  calls.length = 0
  const max = baseConfig.maxUploadBytes
  const tooBig = Math.ceil((max * 4) / 3) + 64 * 1024 + 1
  const res = await list.POST(req('/api/sites', { method: 'POST', body: '{}', headers: { 'content-length': String(tooBig) } }, 'author'))
  assert.equal(res.status, 413)
  const message = (await res.json()).error
  assert.match(message, /6 MB/)
  assert.match(message, /maxUploadBytes/)
  assert.equal(calls.filter((c) => c.body.action).length, 0)
  // The body itself is also measured when the header is missing or wrong.
  const big = JSON.stringify({ name: 'my-site', upload: { kind: 'zip', dataBase64: 'A'.repeat(tooBig) } })
  const res2 = await list.POST(req('/api/sites', { method: 'POST', body: big }, 'author'))
  assert.equal(res2.status, 413)
  ok('oversized body: 413 naming the limit, before the function is called')
}
{
  failNext = null
  for (const [status, expect] of [[409, 409], [400, 400], [404, 404]]) {
    // the session check consumes no failure: arm after it by failing the action call
    const original = globalThis.__fn
    globalThis.__fn = async (name, body) => {
      if (body.action === 'siteGet') throw new FnError(status, `m${status}`)
      return original(name, body)
    }
    const res = await one.GET(req('/api/sites/my-site', {}, 'author'), ctx({ name: 'my-site' }))
    assert.equal(res.status, expect)
    assert.equal((await res.json()).error, `m${status}`)
    globalThis.__fn = original
  }
  assert.equal((await one.GET(req('/api/sites/Bad_Name', {}, 'author'), ctx({ name: 'Bad_Name' }))).status, 404)
  ok('function errors map to their status; a malformed name is 404 without a call')
}

// ---- 5.3 hosted routes ----------------------------------------------------------------------------
const EXPECTED = {
  'content-security-policy': HOSTED_CSP,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
}
function assertHosted(res, label, cache) {
  for (const [k, v] of Object.entries(EXPECTED)) assert.equal(res.headers.get(k), v, `${label}: ${k}`)
  assert.equal(res.headers.get('cache-control'), cache, `${label}: cache-control`)
  assert.equal(res.headers.get('set-cookie'), null, `${label}: set-cookie`)
  for (const [k] of res.headers) assert.ok(!k.startsWith('access-control-'), `${label}: ${k}`)
  assert.ok(res.headers.get('content-type'), `${label}: content-type`)
}
{
  const pub = (p) => hosted.GET(req(`/sites/my-site/f/${p?.join('/') ?? ''}`), ctx({ name: 'my-site', path: p }))
  const ok200 = await pub(['index.html'])
  assert.equal(ok200.status, 200)
  assertHosted(ok200, 'published 200', 'public, max-age=60')
  assert.equal(ok200.headers.get('content-type'), 'text/html; charset=utf-8')
  assert.equal(await ok200.text(), '<p>index.html</p>')

  const root200 = await pub(undefined)
  assert.equal(root200.status, 200)
  assert.equal(await root200.text(), '<p>index.html</p>')

  const missing = await pub(['missing.html'])
  assert.equal(missing.status, 404)
  assertHosted(missing, 'published 404', 'no-store')

  const prev = await previewFile.GET(req(`/site-preview/${TOKEN}/a.css`), ctx({ token: TOKEN, path: ['a.css'] }))
  assert.equal(prev.status, 200)
  assertHosted(prev, 'preview 200', 'no-store')
  assert.equal(prev.headers.get('content-type'), 'text/css; charset=utf-8')

  const orig = globalThis.__fn
  globalThis.__fn = async () => {
    throw new Error('boom')
  }
  const originalError = console.error
  console.error = () => {}
  const five = await hosted.GET(req('/sites/other-site/f/x.html'), ctx({ name: 'other-site', path: ['x.html'] }))
  const fivePrev = await previewFile.GET(req(`/site-preview/${TOKEN}/x`), ctx({ token: TOKEN, path: ['x'] }))
  console.error = originalError
  globalThis.__fn = orig
  assert.equal(five.status, 500)
  assertHosted(five, 'published 500', 'no-store')
  assert.equal(fivePrev.status, 500)
  assertHosted(fivePrev, 'preview 500', 'no-store')
  assert.ok(!(await five.text()).includes('boom'))

  globalThis.__cfg = { ...baseConfig, enabled: false }
  const off = await pub(['index.html'])
  const offPrev = await previewFile.GET(req(`/site-preview/${TOKEN}/a.css`), ctx({ token: TOKEN, path: ['a.css'] }))
  globalThis.__cfg = baseConfig
  assert.equal(off.status, 404)
  assertHosted(off, 'disabled published', 'no-store')
  assert.equal(offPrev.status, 404)
  assertHosted(offPrev, 'disabled preview', 'no-store')
  ok('200, 404, 500 and disabled responses of both routes carry exactly the hosted header set, no Set-Cookie')
}
{
  const a = await hosted.GET(req('/sites/my-site/f/index.html'), ctx({ name: 'my-site', path: ['index.html'] }))
  const b = await hosted.GET(req('/sites/my-site/f/index.html', {}, 'author'), ctx({ name: 'my-site', path: ['index.html'] }))
  assert.equal(await a.text(), await b.text())
  assert.deepEqual([...a.headers], [...b.headers])
  calls.length = 0
  await previewFile.GET(req(`/site-preview/${TOKEN}/a.css`, {}, 'author'), ctx({ token: TOKEN, path: ['a.css'] }))
  assert.ok(calls.every((c) => c.name !== 'sessionVerify' && !('cookie' in c.body)), 'a cookie was read or forwarded')
  ok('a request with a session cookie gets the same body and headers; the cookie is never read or forwarded')
}
{
  calls.length = 0
  const bad = [
    ['..'],
    ['%2e%2e'],
    ['.'],
    ['a/b'],
    ['a%2fb'],
    ['a\0b'],
    ['a', '..', 'b'],
    ['a b'],
    ['x'.repeat(201)],
    Array.from({ length: 9 }, () => 'a'),
    ['a\\b'],
    [''],
  ]
  for (const p of bad) {
    const res = await hosted.GET(req('/sites/my-site/f/x'), ctx({ name: 'my-site', path: p }))
    assert.equal(res.status, 404, JSON.stringify(p))
    assertHosted(res, `bad path ${JSON.stringify(p)}`, 'no-store')
    const res2 = await previewFile.GET(req('/site-preview/x'), ctx({ token: TOKEN, path: p }))
    assert.equal(res2.status, 404)
  }
  for (const name of ['all', 'config', 'api', 'ab', 'Bad_Name', '_x1', 'a/b', '../x', 'x'.repeat(64)]) {
    const res = await hosted.GET(req('/sites/x/f/index.html'), ctx({ name, path: ['index.html'] }))
    assert.equal(res.status, 404, name)
    assertHosted(res, `name ${name}`, 'no-store')
  }
  for (const token of ['short', 'A'.repeat(42), 'A'.repeat(44), `${'A'.repeat(42)}/`, `${'A'.repeat(42)}.`]) {
    const res = await previewFile.GET(req('/site-preview/x'), ctx({ token, path: ['a.css'] }))
    assert.equal(res.status, 404, token)
    assertHosted(res, `token ${token}`, 'no-store')
  }
  assert.equal(calls.filter((c) => c.body.action).length, 0, 'a malformed request reached the function')
  assert.equal(isHostedSitePath('/sites/my-site/f/a/../b'), false)
  ok('traversal, encoded slash, NUL, over-deep, reserved name and bad token/name shapes: 404 with hosted headers, no function call')
}
{
  // Published file cache: the second request is served without a function call; errors are not cached.
  calls.length = 0
  const get = () => hosted.GET(req('/sites/cache-site/f/c.js'), ctx({ name: 'cache-site', path: ['c.js'] }))
  await get()
  await get()
  assert.equal(calls.filter((c) => c.body.action === 'sitePublicFile').length, 1)
  ok('published files are cached in memory (one function call for two requests)')
}
{
  const res = await headersRoute.GET()
  const body = await res.json()
  assert.deepEqual(Object.keys(body[0]).sort(), ['authorName', 'name', 'publishedAt', 'title'])
  const site = await service.getPublicSite('my-site')
  assert.deepEqual(Object.keys(site).sort(), ['authorName', 'name', 'publishedAt', 'title'])
  assert.equal(await service.getPublicSite('all'), null)
  assert.equal(await service.getPublicSite('Bad'), null)
  ok('public headers and getPublicSite expose only the four public fields; reserved and bad names are null')
}

console.log(`\n${passed} check groups passed`)
