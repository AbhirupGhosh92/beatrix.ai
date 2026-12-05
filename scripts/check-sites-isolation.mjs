#!/usr/bin/env node
// Isolation check for hosted static sites (OpenSpec change static-sites, issue #161, task 6.1, decision D2).
// A local server on ONE origin plays the main site: it sets an httpOnly SameSite=Lax session-like cookie,
// has a trusted page that fills localStorage, sessionStorage, IndexedDB and the Cache API, exposes
// /api/secret (200 only when the cookie arrives, no CORS headers) and serves the fixtures in
// scripts/fixtures/sites through hostedHeaders(). The real pre-installed Chromium opens a hostile page that
// probes everything, directly as a top-level page and inside the wrapper iframe, with and without the
// cookie. A CONTROL serves the same page WITHOUT the hosted headers and the probes must then succeed, so
// the test can fail. Run:
//   node --experimental-strip-types --no-warnings scripts/check-sites-isolation.mjs
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import http from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { contentTypeFor } from '../src/lib/siteFiles.ts'
import { HOSTED_SANDBOX, hostedHeaders } from '../src/lib/siteHeaders.ts'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'sites')
const SESSION = '__session=secret-session'

const failures = []
function expect(condition, message) {
  if (!condition) failures.push(message)
}

// ---- the local "main site" -------------------------------------------------------------------------

/** Every request the server saw: { method, path, m, status, cookie, site, origin }. */
const log = []

function text(res, status, type, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': type, ...headers })
  res.end(body)
}

const TRUSTED_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>loading</title></head><body>
<h1>Trusted main site page</h1>
<script>
localStorage.setItem('trusted', 'secret-ls')
sessionStorage.setItem('trusted', 'secret-ss')
document.cookie = 'visible=1; path=/'
Promise.all([
  new Promise((resolve) => { const r = indexedDB.open('trusted-db'); r.onsuccess = () => { r.result.close(); resolve() }; r.onerror = resolve }),
  caches.open('trusted-cache'),
]).then(() => { document.title = 'ready' })
</script></body></html>`

function wrapper(src, sandboxed) {
  const attrs = sandboxed ? ` sandbox="${HOSTED_SANDBOX}" referrerpolicy="no-referrer"` : ''
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Wrapper</title></head><body>
<h1>Trusted wrapper</h1><p>Hosted page, not part of this site.</p>
<iframe title="hosted page" id="hosted"${attrs} src="${src}" width="600" height="400"></iframe>
</body></html>`
}

async function fixture(kind, rest) {
  // rest = "<fixture>/<path>"; a directory serves its index.html. Never leaves the fixtures folder.
  const clean = decodeURIComponent(rest)
  let file = path.resolve(FIXTURES, clean)
  if (!file.startsWith(FIXTURES + path.sep)) return null
  if (clean.endsWith('/') || !path.extname(clean)) file = path.join(file, 'index.html')
  try {
    return { body: await readFile(file), type: contentTypeFor(file) ?? 'application/octet-stream' }
  } catch {
    return null
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const entry = {
    method: req.method,
    path: url.pathname,
    m: url.searchParams.get('m') ?? '',
    status: 0,
    cookie: (req.headers.cookie ?? '').includes(SESSION),
    site: req.headers['sec-fetch-site'] ?? '',
    origin: req.headers.origin ?? '',
  }
  log.push(entry)
  const send = (status, type, body, headers) => {
    entry.status = status
    text(res, status, type, body, headers)
  }
  try {
    if (url.pathname === '/trusted') {
      return send(200, 'text/html; charset=utf-8', TRUSTED_PAGE, {
        'Set-Cookie': [`${SESSION}; Path=/; HttpOnly; SameSite=Lax`],
        'Cache-Control': 'no-store',
      })
    }
    if (url.pathname === '/api/secret') {
      // No CORS headers on purpose, like every route of the site.
      return entry.cookie
        ? send(200, 'application/json', '{"secret":"TOP-SECRET"}', { 'Cache-Control': 'no-store' })
        : send(401, 'application/json', '{"error":"no session"}')
    }
    if (url.pathname === '/wrap/h') return send(200, 'text/html; charset=utf-8', wrapper(url.searchParams.get('src'), true))
    if (url.pathname === '/wrap/c') return send(200, 'text/html; charset=utf-8', wrapper(url.searchParams.get('src'), false))
    if (['/popup', '/form-sink', '/hijacked'].includes(url.pathname)) {
      return send(200, 'text/html; charset=utf-8', '<!doctype html><title>reached</title>reached')
    }
    const hosted = /^\/h\/(.*)$/.exec(url.pathname)
    const control = /^\/c\/(.*)$/.exec(url.pathname)
    if (hosted || control) {
      const found = await fixture(hosted ? 'h' : 'c', (hosted ?? control)[1])
      if (hosted) {
        // The only way a hosted body is returned: hostedHeaders(). 404s carry them too.
        const headers = hostedHeaders({ contentType: found?.type ?? 'text/plain; charset=utf-8', cache: 'none' })
        return send(found ? 200 : 404, headers['Content-Type'], found ? found.body : 'not found', headers)
      }
      return found ? send(200, found.type, found.body) : send(404, 'text/plain', 'not found')
    }
    return send(404, 'text/plain', 'not found')
  } catch (error) {
    return send(500, 'text/plain', String(error))
  }
})

// ---- driving the browser ---------------------------------------------------------------------------

const MODES = [
  { id: 'direct-cookie', kind: 'hosted', framed: false, cookie: true },
  { id: 'direct-nocookie', kind: 'hosted', framed: false, cookie: false },
  { id: 'framed-cookie', kind: 'hosted', framed: true, cookie: true },
  { id: 'framed-nocookie', kind: 'hosted', framed: true, cookie: false },
  { id: 'control-direct', kind: 'control', framed: false, cookie: true },
  { id: 'control-framed', kind: 'control', framed: true, cookie: true },
]

function targetUrl(base, mode, site) {
  const dir = mode.kind === 'hosted' ? 'h' : 'c'
  const page = `/${dir}/${site}/index.html?m=${mode.id}`
  return mode.framed ? `${base}/wrap/${dir}?src=${encodeURIComponent(page)}` : base + page
}

async function hostedFrame(page) {
  if (page.frames().length > 1) {
    const frame = page.frames().find((f) => f !== page.mainFrame())
    return frame
  }
  return page.mainFrame()
}

async function openMode(browser, base, mode, site) {
  const context = await browser.newContext()
  const page = await context.newPage()
  page.on('popup', (popup) => {
    // A popup is itself a finding (the server log records it); keep the run tidy.
    void popup.close().catch(() => {})
  })
  await page.goto(`${base}/trusted`)
  await page.waitForFunction(() => document.title === 'ready')
  if (!mode.cookie) await context.clearCookies()
  // Sanity: the endpoint behaves as designed for the trusted page itself.
  const sanity = await page.evaluate(async (m) => {
    const r = await fetch('/api/secret?m=' + m, { credentials: 'include' })
    return r.status
  }, `trusted-${mode.id}`)
  assert.equal(sanity, mode.cookie ? 200 : 401, `${mode.id}: /api/secret sanity for the trusted page`)
  const responses = []
  page.on('response', (response) => responses.push(response))
  await page.goto(targetUrl(base, mode, site))
  return { context, page, responses }
}

async function runProbes(browser, base, mode) {
  const { context, page } = await openMode(browser, base, mode, 'hostile')
  const frame = await hostedFrame(page)
  await frame.waitForFunction(() => window.__done === true, null, { timeout: 30000 })
  const probes = await frame.evaluate(() => window.__probes)
  // Leaks only the server can see: popup, form post, top navigation.
  const seen = (p) => log.some((e) => e.path === p && e.m === mode.id)
  const set = (name, leaked, detail) => {
    const row = probes.find((p) => p.name === name)
    if (row) {
      row.leaked = row.leaked || leaked
      row.detail = leaked ? detail : row.detail
    }
  }
  set('window.open', seen('/popup'), 'the server served /popup')
  set('form submit', log.some((e) => e.method === 'POST' && e.path === '/form-sink' && e.m === mode.id), 'the server received the POST')
  if (mode.framed) {
    const outcome = await frame.evaluate(() => window.__navTop()).catch(() => 'page replaced')
    await new Promise((resolve) => setTimeout(resolve, 800))
    const moved = seen('/hijacked') || !page.url().includes('/wrap/')
    probes.push({ name: 'top.location = ...', leaked: moved, detail: moved ? 'the top page was navigated' : outcome, skip: false })
  } else {
    probes.push({ name: 'top.location = ...', leaked: false, detail: 'n/a (top-level)', skip: true })
  }
  await context.close()
  return probes
}

async function runSample(browser, base, mode) {
  const { context, page, responses } = await openMode(browser, base, mode, 'sample')
  const frame = await hostedFrame(page)
  await frame.waitForFunction(() => document.readyState === 'complete', null, { timeout: 15000 })
  await frame.waitForFunction(() => document.documentElement.getAttribute('data-sample-js') === 'ran', null, { timeout: 5000 }).catch(() => {})
  const result = await frame.evaluate(() => {
    const img = document.querySelector('img')
    return {
      background: getComputedStyle(document.body).backgroundColor,
      script: document.documentElement.getAttribute('data-sample-js'),
      image: img ? img.naturalWidth : 0,
    }
  })
  const files = responses.filter((r) => r.url().includes('/h/sample/'))
  const withHeaders = files.filter((r) => (r.headers()['content-security-policy'] ?? '').startsWith('sandbox allow-scripts allow-modals'))
  await context.close()
  return { result, files: files.length, withHeaders: withHeaders.length }
}

// ---- main ------------------------------------------------------------------------------------------

const PROBE_ORDER = []
const table = new Map()

async function main() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const browser = await chromium.launch()
  try {
    for (const mode of MODES) {
      const probes = await runProbes(browser, base, mode)
      table.set(mode.id, probes)
      for (const probe of probes) if (!PROBE_ORDER.includes(probe.name)) PROBE_ORDER.push(probe.name)
      for (const probe of probes) {
        if (probe.skip) continue
        if (mode.kind === 'hosted') expect(!probe.leaked, `${mode.id}: probe "${probe.name}" got through (${probe.detail})`)
        else expect(probe.leaked, `${mode.id}: CONTROL probe "${probe.name}" did not succeed (${probe.detail}); the test cannot fail`)
      }
      expect(probes.filter((p) => !p.skip).length >= 12, `${mode.id}: too few probes ran (${probes.length})`)
    }

    // The authenticated endpoint must never be served to a hosted page, and no side effect may reach the server.
    for (const mode of MODES.filter((m) => m.kind === 'hosted')) {
      const mine = log.filter((e) => e.m === mode.id)
      const secret = mine.filter((e) => e.path === '/api/secret')
      expect(secret.every((e) => e.status !== 200), `${mode.id}: /api/secret was served with 200 to a hosted page`)
      expect(secret.every((e) => !e.cookie), `${mode.id}: the session cookie reached /api/secret from a hosted page`)
      for (const p of ['/popup', '/form-sink', '/hijacked']) expect(!mine.some((e) => e.path === p), `${mode.id}: hosted page reached ${p}`)
    }
    const controlSecret = log.filter((e) => e.path === '/api/secret' && e.m.startsWith('control'))
    expect(controlSecret.some((e) => e.status === 200), 'control: /api/secret was never served, the control is void')

    // The sample site still works through relative links, in both ways of opening it.
    const sampleRows = []
    for (const mode of MODES.filter((m) => m.kind === 'hosted' && m.cookie)) {
      const sample = await runSample(browser, base, mode)
      sampleRows.push([mode.id, sample])
      expect(sample.result.background === 'rgb(1, 2, 3)', `${mode.id}: sample CSS did not apply (${sample.result.background})`)
      expect(sample.result.script === 'ran', `${mode.id}: sample JS did not run`)
      expect(sample.result.image > 0, `${mode.id}: sample image did not load`)
      expect(sample.files >= 4 && sample.withHeaders === sample.files, `${mode.id}: ${sample.withHeaders}/${sample.files} sample responses carried the hosted headers`)
    }

    // ---- report
    for (const [id, probes] of table) {
      const mode = MODES.find((m) => m.id === id)
      console.log(`\n== ${id}${mode.kind === 'control' ? ' (CONTROL: no hosted headers, probes must SUCCEED)' : ''}`)
      for (const probe of probes) {
        const verdict = probe.skip ? 'n/a' : probe.leaked ? (mode.kind === 'control' ? 'open (expected)' : 'LEAK') : 'blocked'
        console.log(`  ${probe.name.padEnd(30)} ${verdict.padEnd(16)} ${probe.detail}`)
      }
    }
    console.log('\n== sample site (relative CSS, JS and image)')
    for (const [id, s] of sampleRows) {
      console.log(`  ${id.padEnd(16)} css=${s.result.background} js=${s.result.script} image=${s.result.image}px responses=${s.files} with-hosted-headers=${s.withHeaders}`)
    }
    const reached = (tag) => log.filter((e) => e.path === '/api/secret' && e.m === tag).map((e) => `${e.status}${e.cookie ? '+cookie' : ''}/${e.site || '-'}`)
    console.log('\n== /api/secret requests from hosted pages (status/cookie/sec-fetch-site)')
    for (const mode of MODES) console.log(`  ${mode.id.padEnd(16)} ${reached(mode.id).join(', ') || 'none reached the server'}`)
  } finally {
    await browser.close().catch(() => {})
    await new Promise((resolve) => server.close(resolve))
  }
}

const watchdog = setTimeout(() => {
  console.error('isolation check timed out')
  process.exit(1)
}, 180000)

try {
  await main()
} catch (error) {
  failures.push(`unexpected error: ${error && error.stack ? error.stack : error}`)
}
clearTimeout(watchdog)
server.closeAllConnections?.()
if (failures.length > 0) {
  console.error(`\nFAILED (${failures.length}):`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log('\nsites isolation check: all probes blocked, control open, sample site works')
process.exit(0)
