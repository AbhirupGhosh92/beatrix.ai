#!/usr/bin/env node
// Contract check for the pure static-site libraries (OpenSpec change static-sites, issue #161): names,
// paths, content types, whole-set checks, the zip reader against crafted archives (including a bomb,
// with peak memory), the hosted headers and the public unwrap helpers, plus the byte-for-byte mirror.
// Build the functions first (npm run functions:build). Run:
//   node --experimental-strip-types --no-warnings scripts/check-sites-core.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateRawSync } from 'node:zlib'
import {
  RESERVED_NAMES,
  checkSiteFiles,
  contentTypeFor,
  normalizeSitePath,
  parseSiteName,
} from '../src/lib/siteFiles.ts'
import { HOSTED_CSP, HOSTED_SANDBOX, hostedHeaders } from '../src/lib/siteHeaders.ts'
import { unwrapPublicSite, unwrapSiteDetail, unwrapSiteHeaders, unwrapSiteList } from '../src/lib/siteTypes.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'functions', 'package.json'))
const { readZip } = require('./lib/siteZip.js')

const L = {
  maxUploadBytes: 6_000_000,
  maxTotalBytes: 20_000_000,
  maxFileBytes: 5_000_000,
  maxFiles: 200,
  maxPathLength: 150,
  maxNameLength: 40,
  maxTitleLength: 80,
}

let failures = 0
function test(name, fn) {
  try {
    fn()
    console.log(`ok   ${name}`)
  } catch (err) {
    failures += 1
    console.log(`FAIL ${name}\n     ${err.message.split('\n').slice(0, 4).join('\n     ')}`)
  }
}
const err = (r) => ('error' in r ? r.error : null)

// ---- mirror ---------------------------------------------------------------------------------------
test('functions/src/siteFiles.ts is a byte-for-byte mirror and import-free', () => {
  const a = readFileSync(path.join(root, 'src/lib/siteFiles.ts'), 'utf8')
  const b = readFileSync(path.join(root, 'functions/src/siteFiles.ts'), 'utf8')
  assert.equal(a, b)
  assert.ok(!/^\s*import\s/m.test(a))
})

// ---- 2.1 names -----------------------------------------------------------------------------------
test('site names', () => {
  for (const ok of ['abc', 'my-site', 'a1b', 'x'.repeat(40)]) assert.deepEqual(parseSiteName(ok, L), { name: ok }, ok)
  for (const bad of ['ab', 'x'.repeat(41), 'My-Site', 'a--b', '-ab', 'ab-', 'a_b', 'a b', 'a/b', '..', '', null, 5, '_abc']) {
    assert.ok(err(parseSiteName(bad, L)), String(bad))
  }
  for (const name of RESERVED_NAMES) {
    if (name.length >= 3 && /^[a-z]/.test(name)) assert.match(err(parseSiteName(name, L)), /reserved/, name)
  }
  assert.ok(RESERVED_NAMES.includes('config'))
  assert.ok(!err(parseSiteName('x'.repeat(40), { maxNameLength: 40 })))
  const long = err(parseSiteName('A'.repeat(500) + '\u0000\n', L))
  assert.ok(long.length < 200 && !long.includes('\u0000') && !long.includes('\n'), 'excerpt is short and escaped')
})

// ---- 2.1 paths and content types ---------------------------------------------------------------
test('normalizeSitePath', () => {
  assert.deepEqual(normalizeSitePath('a/b.css', L), { path: 'a/b.css' })
  for (const bad of ['../x.html', 'a/../x.html', '/x.html', 'a\\b.html', 'a//b.html', './x.html', 'a/./b', 'a/', 'a\u0000b.html', 'a b.html', 'é.html', '']) {
    assert.ok(err(normalizeSitePath(bad, L)), JSON.stringify(bad))
  }
  for (const skip of ['__MACOSX/a.html', '.DS_Store', 'a/.hidden', '.git/config']) {
    assert.deepEqual(normalizeSitePath(skip, L), { skip: true }, skip)
  }
  assert.ok(err(normalizeSitePath('a/'.repeat(5) + 'x'.repeat(L.maxPathLength), L)))
})
test('contentTypeFor', () => {
  assert.equal(contentTypeFor('index.html'), 'text/html; charset=utf-8')
  assert.equal(contentTypeFor('A/B.JS'), 'text/javascript; charset=utf-8')
  assert.equal(contentTypeFor('x.svg'), 'image/svg+xml')
  assert.equal(contentTypeFor('x.wasm'), 'application/wasm')
  for (const none of ['x.exe', 'x.zip', 'x.php', 'x', '.html', 'x.constructor', 'x.__proto__']) assert.equal(contentTypeFor(none), undefined, none)
})

const f = (p, size = 10) => ({ path: p, size })
test('checkSiteFiles accepts a normal site and sets types', () => {
  const r = checkSiteFiles([f('index.html'), f('css/a.css'), f('img/p.PNG')], L)
  assert.deepEqual(r.files.map((x) => x.type), ['text/html; charset=utf-8', 'text/css; charset=utf-8', 'image/png'])
})
test('checkSiteFiles drops __MACOSX, .DS_Store and dot-files silently', () => {
  const r = checkSiteFiles([f('index.html'), f('.DS_Store'), f('__MACOSX/._index.html'), f('a/.env')], L)
  assert.deepEqual(r.files.map((x) => x.path), ['index.html'])
})
test('checkSiteFiles strips a single top folder holding index.html', () => {
  const r = checkSiteFiles([f('site/index.html'), f('site/a/b.css'), f('__MACOSX/site/x')], L)
  assert.deepEqual(r.files.map((x) => x.path), ['index.html', 'a/b.css'])
  assert.match(err(checkSiteFiles([f('site/index.html'), f('other/b.css')], L)), /entry page/)
  assert.match(err(checkSiteFiles([f('a/b.html'), f('a/c.css')], L)), /entry page/)
})
test('checkSiteFiles refusals', () => {
  assert.match(err(checkSiteFiles([f('x.html')], L)), /entry page index\.html is missing/)
  assert.match(err(checkSiteFiles([f('index.html'), f('../x.html')], L)), /\.\./)
  assert.match(err(checkSiteFiles([f('index.html'), f('a.exe')], L)), /a\.exe.*not allowed/)
  assert.match(err(checkSiteFiles([f('index.html'), f('a')], L)), /no extension/)
  assert.match(err(checkSiteFiles([f('index.html'), f('A.css'), f('a.CSS')], L)), /same path/)
  assert.match(err(checkSiteFiles([f('index.html'), f('a'), f('a/b.css')], { ...L }) ), /not allowed|both a file and a folder/)
  assert.match(err(checkSiteFiles([f('index.html'), f('a.css'), f('a.css/b.css')], L)), /both a file and a folder/)
  assert.match(err(checkSiteFiles([f('index.html'), f('a/'.repeat(8) + 'x.css')], L)), /nested deeper/)
  assert.match(err(checkSiteFiles([f('index.html'), f('x'.repeat(L.maxPathLength) + '.css')], L)), /maxPathLength/)
  assert.match(err(checkSiteFiles([f('index.html'), f('a.css', L.maxFileBytes + 1)], L)), /maxFileBytes/)
  assert.match(err(checkSiteFiles([f('index.html', 4000), f('a.css', 4000)], { ...L, maxTotalBytes: 7000 })), /maxTotalBytes/)
  const many = Array.from({ length: L.maxFiles + 1 }, (_, i) => f(i === 0 ? 'index.html' : `f${i}.css`))
  assert.match(err(checkSiteFiles(many, L)), /maxFiles/)
  assert.ok(!err(checkSiteFiles(many.slice(0, L.maxFiles), L)))
  assert.match(err(checkSiteFiles([f('index.html'), f('a.css', -1)], L)), /size/)
})

// ---- 2.2 zip reader ------------------------------------------------------------------------------
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (buf) => {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
/** entries: {name, data, method=8, flags=0, madeBy=0x031e, attrs=0o100644<<16, declared?, rawComp?, dir?} */
function zip(entries, opts = {}) {
  const parts = []
  const central = []
  let offset = 0
  for (const e of entries) {
    const data = Buffer.from(e.data ?? '')
    const method = e.method ?? 8
    const comp = e.rawComp ?? (method === 8 ? deflateRawSync(data) : data)
    const name = Buffer.from(e.name)
    const declared = e.declared ?? data.length
    const flags = e.flags ?? 0
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
    lh.writeUInt16LE(flags, 6)
    lh.writeUInt16LE(method, 8)
    lh.writeUInt32LE(crc32(data), 14)
    lh.writeUInt32LE(comp.length, 18)
    lh.writeUInt32LE(declared, 22)
    lh.writeUInt16LE(name.length, 26)
    parts.push(lh, name, comp)
    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0)
    ch.writeUInt16LE(e.madeBy ?? 0x031e, 4)
    ch.writeUInt16LE(20, 6)
    ch.writeUInt16LE(flags, 8)
    ch.writeUInt16LE(method, 10)
    ch.writeUInt32LE(crc32(data), 16)
    ch.writeUInt32LE(comp.length, 20)
    ch.writeUInt32LE(e.csize ?? declared, 24)
    ch.writeUInt16LE(name.length, 28)
    ch.writeUInt32LE(((e.attrs ?? 0o100644) << 16) >>> 0, 38)
    ch.writeUInt32LE(offset, 42)
    central.push(ch, name)
    offset += 30 + name.length + comp.length
  }
  const cd = Buffer.concat(central)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(opts.count ?? entries.length, 10)
  eocd.writeUInt32LE(cd.length, 12)
  eocd.writeUInt32LE(offset, 16)
  const out = [...parts, cd]
  if (opts.zip64Locator) {
    const loc = Buffer.alloc(20)
    loc.writeUInt32LE(0x07064b50, 0)
    out.push(loc)
  }
  out.push(eocd)
  return Buffer.concat(out)
}
// Fix: zip() stores a declared size in the central header via csize (name kept for clarity).
const refused = (buf, re, limits = L) => {
  const r = readZip(buf, limits)
  assert.ok('error' in r, 'expected a refusal')
  assert.ok(!('entries' in r), 'nothing returned on refusal')
  assert.match(r.error, re)
}
const html = '<!doctype html><title>x</title>'

if (process.argv[2] === '--bomb-child') {
  // 100 MB of zeros, deflated in 1 MB chunks so the bomb itself is never held in memory.
  const { createDeflateRaw } = await import('node:zlib')
  const chunks = []
  const d = createDeflateRaw()
  d.on('data', (c) => chunks.push(c))
  const done = new Promise((res) => d.on('end', res))
  const zeros = Buffer.alloc(1024 * 1024)
  for (let i = 0; i < 100; i += 1) d.write(zeros)
  d.end()
  await done
  const bomb = Buffer.concat(chunks)
  const honest = zip([{ name: 'index.html', data: '', rawComp: bomb, declared: 100 * 1024 * 1024 }])
  const lying = zip([{ name: 'index.html', data: '', rawComp: bomb, declared: 1000 }])
  global.gc?.()
  const base = process.memoryUsage().rss
  const a = readZip(honest, L)
  const b = readZip(lying, L)
  const peak = process.resourceUsage().maxRSS * 1024 // peak resident size of the whole process, bytes
  const mb = (n) => Math.round((n / 1048576) * 10) / 10
  console.log(JSON.stringify({ archiveKb: Math.round(bomb.length / 1024), expandedMb: 100, baseMb: mb(base), peakMb: mb(peak), growthMb: mb(Math.max(0, peak - base)), honest: a.error, lying: b.error }))
  process.exit(0)
}

test('zip: valid archive round-trips (deflate, stored, dirs, __MACOSX skipped)', () => {
  const r = readZip(
    zip([
      { name: 'index.html', data: html },
      { name: 'css/', data: '', method: 0 },
      { name: 'css/a.css', data: 'a{}', method: 0 },
      { name: '__MACOSX/._index.html', data: 'x' },
      { name: 'empty.txt', data: '' },
    ]),
    L,
  )
  assert.ok(!('error' in r), r.error)
  assert.deepEqual(r.entries.map((e) => e.path), ['index.html', 'css/a.css', 'empty.txt'])
  assert.equal(r.entries[0].data.toString(), html)
  assert.equal(r.entries[1].data.toString(), 'a{}')
  assert.equal(r.entries[2].data.length, 0)
  const checked = checkSiteFiles(r.entries, L)
  assert.ok(!('error' in checked))
})
test('zip: traversal, absolute, backslash, dot segments', () => {
  refused(zip([{ name: '../x.html', data: 'x' }]), /\.\./)
  refused(zip([{ name: 'a/../../x.html', data: 'x' }]), /\.\./)
  refused(zip([{ name: '/x.html', data: 'x' }]), /absolute/)
  refused(zip([{ name: 'a\\x.html', data: 'x' }]), /backslash/)
})
test('zip: symlink entry', () => {
  refused(zip([{ name: 'link.html', data: 'index.html', attrs: 0o120777 }]), /links are not allowed/)
})
test('zip: encrypted flag', () => {
  refused(zip([{ name: 'index.html', data: 'x', flags: 1 }]), /encrypted/)
})
test('zip: zip64 markers', () => {
  refused(zip([{ name: 'index.html', data: 'x' }], { zip64Locator: true }), /zip64/)
  refused(zip([{ name: 'index.html', data: 'x' }], { count: 0xffff }), /zip64/)
  refused(zip([{ name: 'index.html', data: 'x', csize: 0xffffffff }]), /zip64/)
})
test('zip: unsupported method', () => {
  refused(zip([{ name: 'index.html', data: 'x', method: 12 }]), /method 12/)
})
test('zip: lying uncompressed size (smaller and larger than real)', () => {
  const data = 'a'.repeat(1000)
  refused(zip([{ name: 'index.html', data, declared: 10 }]), /does not match/)
  refused(zip([{ name: 'index.html', data, declared: 5000 }]), /does not match/)
  refused(zip([{ name: 'index.html', data, declared: 0 }]), /does not match/)
  refused(zip([{ name: 'index.html', data: 'abc', method: 0, declared: 2 }]), /does not match|stored size/)
})
test('zip: declared sizes over limits are refused before inflating', () => {
  refused(zip([{ name: 'index.html', data: 'x', declared: L.maxFileBytes + 1 }]), /maxFileBytes/)
  refused(
    zip([
      { name: 'index.html', data: 'x'.repeat(3000) },
      { name: 'a.css', data: 'x'.repeat(3000) },
    ]),
    /maxTotalBytes/,
    { ...L, maxTotalBytes: 5000 },
  )
})
test('zip: too many entries', () => {
  const entries = Array.from({ length: 2 * L.maxFiles + 1 }, (_, i) => ({ name: `f${i}.css`, data: '' }))
  refused(zip(entries), /maxFiles/)
  const files = Array.from({ length: L.maxFiles + 1 }, (_, i) => ({ name: `f${i}.css`, data: '' }))
  refused(zip(files), /maxFiles/)
})
test('zip: truncated or garbage archive', () => {
  const good = zip([{ name: 'index.html', data: html }])
  refused(good.subarray(0, good.length - 5), /damaged/)
  refused(good.subarray(0, 10), /damaged/)
  refused(Buffer.from('not a zip at all, just text of some length....'), /damaged/)
  const cut = Buffer.from(good)
  cut.writeUInt32LE(0xdeadbeef, 0) // broken local header signature
  refused(cut, /damaged/)
})
test('zip: duplicate paths differing in case', () => {
  refused(zip([{ name: 'index.html', data: 'a' }, { name: 'INDEX.html', data: 'b' }]), /same path/)
})
test('zip: archive over maxUploadBytes', () => {
  refused(zip([{ name: 'index.html', data: html }]), /maxUploadBytes/, { ...L, maxUploadBytes: 50 })
})

test('zip: 100 MB bomb of zeros is refused without allocating it (child process, peak RSS)', () => {
  const out = execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', fileURLToPath(import.meta.url), '--bomb-child'], { encoding: 'utf8' })
  const r = JSON.parse(out.trim().split('\n').pop())
  console.log(`     bomb case: archive ${r.archiveKb} KB for ${r.expandedMb} MB; rss after building ${r.baseMb} MB, peak while reading ${r.peakMb} MB, growth ${r.growthMb} MB`)
  assert.match(r.honest, /maxFileBytes/)
  assert.match(r.lying, /does not match/)
  assert.ok(r.growthMb < 100, `growth ${r.growthMb} MB`)
})
test('zip: many files that each fit but add up past the total are refused', () => {
  const data = 'x'.repeat(4000)
  const entries = Array.from({ length: 10 }, (_, i) => ({ name: `f${i}.css`, data }))
  refused(zip(entries), /maxTotalBytes/, { ...L, maxTotalBytes: 20_000 })
})

// ---- 2.3 headers ---------------------------------------------------------------------------------
test('hostedHeaders', () => {
  const h = hostedHeaders({ contentType: 'text/html; charset=utf-8', cache: 'public', extra: { 'Content-Length': '5' } })
  assert.equal(h['Content-Security-Policy'], "sandbox allow-scripts allow-modals; frame-ancestors 'self'")
  assert.equal(h['X-Content-Type-Options'], 'nosniff')
  assert.equal(h['Referrer-Policy'], 'no-referrer')
  assert.equal(h['Permissions-Policy'], 'camera=(), microphone=(), geolocation=(), payment=()')
  assert.equal(h['Cache-Control'], 'public, max-age=60')
  assert.equal(h['Content-Type'], 'text/html; charset=utf-8')
  assert.equal(h['Content-Length'], '5')
  assert.equal(hostedHeaders({ contentType: 'x', cache: 'none' })['Cache-Control'], 'no-store')
  const evil = hostedHeaders({
    contentType: 'x',
    cache: 'none',
    extra: { 'set-cookie': 'a=b', 'Access-Control-Allow-Origin': '*', 'content-security-policy': 'x', 'Cross-Origin-Resource-Policy': 'same-site' },
  })
  const names = Object.keys(evil).map((n) => n.toLowerCase())
  assert.ok(!names.includes('set-cookie') && !names.some((n) => n.startsWith('access-control-')))
  assert.equal(evil['Content-Security-Policy'], HOSTED_CSP)
  assert.equal(Object.keys(h).filter((n) => /^(set-cookie|access-control-)/i.test(n)).length, 0)
  const odd = hostedHeaders({
    contentType: 'x',
    cache: 'none',
    extra: {
      'X-Frame-Options': 'DENY', Refresh: '0;url=/x', Link: '</x>; rel=preload', 'Content-Disposition': 'attachment',
      'Service-Worker-Allowed': '/', 'Clear-Site-Data': '"cache"', 'Content-Length ': '5', 'Content-Length\n': '5',
      'X-Custom\r\nSet-Cookie': 'a=b', 'content-length': '12',
    },
  })
  assert.deepEqual(Object.keys(odd).sort(), ['Cache-Control', 'Content-Length', 'Content-Security-Policy', 'Content-Type', 'Permissions-Policy', 'Referrer-Policy', 'X-Content-Type-Options'])
  assert.equal(odd['Content-Length'], '12')
  assert.doesNotThrow(() => new Headers(odd))
  for (const bad of ['5, 6', '-1', '1e3', '', ' 5', '5\n', '12345678901234567']) {
    assert.ok(!('Content-Length' in hostedHeaders({ contentType: 'x', cache: 'none', extra: { 'Content-Length': bad } })), `bad length ${JSON.stringify(bad)}`)
  }
  assert.equal(HOSTED_SANDBOX, 'allow-scripts allow-modals')
  for (const value of [HOSTED_SANDBOX, HOSTED_CSP]) {
    for (const flag of ['allow-same-origin', 'allow-top-navigation', 'allow-forms', 'allow-popups']) {
      assert.ok(!value.includes(flag), `${flag} in ${value}`)
    }
  }
})

// ---- 2.4 types -----------------------------------------------------------------------------------
test('public unwrap helpers drop private fields', () => {
  const priv = { authorEmail: 'a@b.c', siteUid: 'uid', previewHash: 'h', storagePath: 'p' }
  const site = unwrapPublicSite({ site: { name: 'abc', title: 'T', publishedAt: '2026-01-01', authorName: 'Ann', ...priv }, ...priv })
  assert.deepEqual(site, { name: 'abc', title: 'T', publishedAt: '2026-01-01', authorName: 'Ann' })
  const headers = unwrapSiteHeaders({ headers: [{ name: 'abc', title: 'T', publishedAt: 'd', authorName: 'Ann', ...priv }, { bad: 1 }] })
  assert.deepEqual(headers, [{ name: 'abc', title: 'T', publishedAt: 'd', authorName: 'Ann' }])
  assert.ok(!JSON.stringify([site, headers]).match(/a@b\.c|uid|previewHash|storagePath/))
  assert.equal(unwrapPublicSite({ site: { name: 'abc' } }), null)
  assert.equal(unwrapPublicSite(null), null)
  assert.deepEqual(unwrapSiteHeaders('x'), [])
})
test('authoring unwrap helpers keep listed fields only', () => {
  const s = { name: 'abc', title: 'T', status: 'draft', version: 2, createdAt: 'c', updatedAt: 'u', publishedAt: null, fileCount: 1, fileBytes: 9, hasUnpublishedChanges: false, siteUid: 'uid', previewHash: 'h' }
  const d = unwrapSiteDetail({ site: { ...s, files: [{ path: 'index.html', size: 9, type: 't', extra: 1 }, { path: 1 }], publishedFileCount: 0 } })
  assert.equal(d.files.length, 1)
  assert.ok(!('siteUid' in d) && !('previewHash' in d) && !('authorEmail' in d) && !('extra' in d.files[0]))
  const list = unwrapSiteList({ sites: [{ ...s, authorEmail: 'a@b.c' }, { name: 1 }], canSeeAll: true })
  assert.equal(list.sites.length, 1)
  assert.equal(list.sites[0].authorEmail, 'a@b.c')
  assert.equal(list.canSeeAll, true)
  assert.ok(!('siteUid' in list.sites[0]))
})

if (failures > 0) {
  console.log(`\n${failures} check(s) failed`)
  process.exit(1)
}
console.log('\nall site core checks passed')
