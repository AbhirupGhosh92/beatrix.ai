#!/usr/bin/env node
// Contract check for the notebook format and config: the closed schema (src/lib/notebookDoc.ts), its
// byte-for-byte mirror in functions/, and the two config sanitizers (the site's and the function's).
// Build the functions first: npm run functions:build.
// Run: node --experimental-strip-types --no-warnings scripts/check-notebook-doc.mjs
// (The access matrix of design D9 is added when the access policy is merged.)
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'functions', 'package.json'))
const load = (p) => import(pathToFileURL(path.join(root, p)).href)

const doc = await load('src/lib/notebookDoc.ts')
const { sanitizeNotebookConfig } = await load('src/lib/notebookConfigSanitize.ts')
const { readNotebookConfig } = require('./lib/notebookValidation.js')
const example = JSON.parse(readFileSync(path.join(root, 'src/data/notebook-config.example.json'), 'utf8'))

let passed = 0
const test = (name, fn) => {
  try {
    fn()
    passed++
  } catch (e) {
    console.error(`FAIL ${name}\n${e.message}`)
    process.exitCode = 1
  }
}
const rejects = (value, pattern, limits) => assert.throws(() => doc.validateNotebook(value, limits), pattern)

// ---- fixtures --------------------------------------------------------------------------------
const b64 = (bytes) => Buffer.from(bytes).toString('base64')
const PNG = b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
const JPEG = b64([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])
const GIF = b64([...Buffer.from('GIF89a'), 0, 0, 0, 0])
const WEBP = b64([...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WEBP'), 0])
const limits = { ...doc.DEFAULT_NOTEBOOK_LIMITS }
const nb = (...cells) => ({ format: 'beatrix-notebook', version: 1, language: 'python', cells })
const code = (id, outputs, extra = {}) => ({ id, type: 'code', source: 'print(1)', executionCount: 1, outputs, ...extra })
const withOut = (output) => nb(code('c1', [output]))

const full = nb(
  { id: 'intro', type: 'text', source: '# Title\n\nSome words here.' },
  code('c1', [
    { type: 'stream', name: 'stdout', text: 'hi\n' },
    { type: 'stream', name: 'stderr', text: 'warn\n' },
    { type: 'result', text: '42' },
    { type: 'error', name: 'ValueError', message: 'bad', traceback: 'Traceback...' },
    { type: 'table', columns: ['a', 'b'], rows: [['1', '2'], ['3', '4']], truncated: true },
    { type: 'image', mime: 'image/png', dataBase64: PNG },
    { type: 'image', mime: 'image/jpeg', dataBase64: JPEG },
    { type: 'image', mime: 'image/gif', dataBase64: GIF },
    { type: 'image', mime: 'image/webp', dataBase64: WEBP },
    { type: 'notice', text: 'output cut at 200 KB' },
  ]),
  { id: 'c2', type: 'code', source: '', executionCount: null, outputs: [] },
)

// ---- 2.1 format ------------------------------------------------------------------------------
test('mirror is byte-for-byte identical', () => {
  assert.equal(readFileSync(path.join(root, 'src/lib/notebookDoc.ts'), 'utf8'), readFileSync(path.join(root, 'functions/src/notebookDoc.ts'), 'utf8'))
})
test('notebookDoc.ts has no imports', () => {
  assert.doesNotMatch(readFileSync(path.join(root, 'src/lib/notebookDoc.ts'), 'utf8'), /^\s*import\s/m)
})
test('accepts a full sample, with and without limits, and keeps it unchanged', () => {
  assert.deepEqual(doc.validateNotebook(full, limits), full)
  assert.deepEqual(doc.parseStoredNotebook(full), full)
})
test('unknown output types are refused (html, svg, javascript, widget)', () => {
  for (const type of ['html', 'svg', 'javascript', 'widget', 'text/html']) {
    rejects(withOut({ type, text: '<b>x</b>' }), /unknown output type/)
  }
})
test('image/svg+xml and other mimes are refused', () => {
  for (const mime of ['image/svg+xml', 'text/html', 'image/bmp', '']) {
    rejects(withOut({ type: 'image', mime, dataBase64: PNG }), /image type/)
  }
})
test('wrong magic bytes and bad base64 are refused', () => {
  rejects(withOut({ type: 'image', mime: 'image/png', dataBase64: JPEG }), /not a real image\/png/)
  rejects(withOut({ type: 'image', mime: 'image/gif', dataBase64: b64(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')) }), /not a real/)
  rejects(withOut({ type: 'image', mime: 'image/png', dataBase64: 'not base64!!' }), /not base64/)
  rejects(withOut({ type: 'image', mime: 'image/png', dataBase64: '' }), /not base64/)
  rejects(withOut({ type: 'image', mime: 'image/webp', dataBase64: b64([...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WAVE'), 0]) }), /not a real/)
})
test('duplicate and unsafe cell ids are refused', () => {
  rejects(nb({ id: 'a', type: 'text', source: '' }, { id: 'a', type: 'text', source: '' }), /duplicate cell id "a"/)
  for (const id of ['', 'a b', 'a/b', '<x>', 'x'.repeat(41), 7, undefined]) rejects(nb({ id, type: 'text', source: '' }), /needs an id/)
})
test('unknown keys and wrong header fields are refused', () => {
  rejects({ ...full, extra: 1 }, /unknown field "extra"/)
  rejects({ ...full, format: 'x' }, /format/)
  rejects({ ...full, version: 2 }, /version/)
  rejects({ ...full, language: 'r' }, /language/)
  rejects(nb({ id: 'a', type: 'text', source: '', outputs: [] }), /unknown field "outputs"/)
  rejects(nb({ id: 'a', type: 'text', source: '', kernel: 'x' }), /unknown field/)
  rejects(withOut({ type: 'stream', name: 'stdout', text: '', mime: 'x' }), /unknown field/)
  rejects(nb({ id: 'a', type: 'markdown', source: '' }), /type of/)
  rejects(nb(code('a', [], { executionCount: -1 })), /executionCount/)
  rejects(nb(code('a', [], { executionCount: 1.5 })), /executionCount/)
  rejects(withOut({ type: 'stream', name: 'other', text: '' }), /stream name/)
  rejects('nope', /not valid/)
  rejects(null, /not valid/)
})
test('limits are enforced and the message names the limit', () => {
  rejects(nb(...Array.from({ length: 3 }, (_, i) => ({ id: `t${i}`, type: 'text', source: '' }))), /maxCellsPerNotebook/, { ...limits, maxCellsPerNotebook: 2 })
  rejects(nb({ id: 'a', type: 'text', source: 'x'.repeat(11) }), /maxCellSourceLength/, { ...limits, maxCellSourceLength: 10 })
  rejects(withOut({ type: 'result', text: 'x'.repeat(101) }), /maxOutputTextBytes/, { ...limits, maxOutputTextBytes: 100 })
  rejects(withOut({ type: 'result', text: 'é'.repeat(60) }), /maxOutputTextBytes/, { ...limits, maxOutputTextBytes: 100 })
  rejects(withOut({ type: 'image', mime: 'image/png', dataBase64: b64(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100)])) }), /maxImageBytes/, { ...limits, maxImageBytes: 50 })
  rejects(nb(code('a', [{ type: 'image', mime: 'image/png', dataBase64: PNG }, { type: 'image', mime: 'image/png', dataBase64: PNG }])), /maxImagesPerCell/, { ...limits, maxImagesPerCell: 1 })
  rejects(withOut({ type: 'table', columns: ['a'], rows: [['1'], ['2']] }), /maxTableRows/, { ...limits, maxTableRows: 1 })
  rejects(withOut({ type: 'table', columns: ['a', 'b'], rows: [] }), /maxTableColumns/, { ...limits, maxTableColumns: 1 })
  rejects(withOut({ type: 'table', columns: ['a'], rows: [['1', '2']] }), /does not match/)
  rejects(full, /maxNotebookBytes/, { ...limits, maxNotebookBytes: 500 })
  // a read applies no limits, so an old notebook over a lowered limit still parses
  assert.deepEqual(doc.parseStoredNotebook(full), full)
})
test('output text containing a script tag is accepted and stays plain data', () => {
  const script = '<script>alert(1)</script><img src=x onerror=alert(1)>'
  const out = [
    { type: 'stream', name: 'stdout', text: script },
    { type: 'result', text: script },
    { type: 'error', name: 'E', message: script, traceback: script },
    { type: 'notice', text: script },
    { type: 'table', columns: [script], rows: [[script]] },
  ]
  const clean = doc.validateNotebook(nb(code('c1', out, { source: script })), limits)
  assert.equal(clean.cells[0].outputs[0].text, script)
  assert.equal(clean.cells[0].outputs[4].rows[0][0], script)
  assert.equal(clean.cells[0].source, script)
})
test('docExcerpt uses the first text cell and cuts at a word', () => {
  assert.equal(doc.docExcerpt(nb(code('a', []), { id: 't', type: 'text', source: '  hello   world \n again ' }), 100), 'hello world again')
  const long = doc.docExcerpt(nb({ id: 't', type: 'text', source: 'word '.repeat(50) }), 20)
  assert.ok(long.endsWith('…') && Array.from(long).length <= 21)
  assert.equal(doc.docExcerpt(nb(code('a', [])), 20), '')
})

// ---- 2.2 config ------------------------------------------------------------------------------
test('the example config is valid in both sanitizers and equals the function defaults', () => {
  assert.deepEqual(sanitizeNotebookConfig(example, example), example)
  const numeric = { ...example }
  delete numeric.enabled
  assert.equal(example.enabled, true)
  assert.deepEqual(readNotebookConfig(example), numeric)
})
test('bad or missing keys give identical results in both sanitizers', () => {
  const numericExample = { ...example }
  delete numericExample.enabled
  const cases = [
    {},
    null,
    'text',
    [],
    { maxCellsPerNotebook: 'many' },
    { maxCellsPerNotebook: 0 },
    { maxCellsPerNotebook: 1001 },
    { maxCellsPerNotebook: 1.5 },
    { maxCellsPerNotebook: 5 },
    { maxNotebookBytes: 999 },
    { maxNotebookBytes: 20_000_001 },
    { maxImagesPerCell: 0 },
    { maxImagesPerCell: -1 },
    { maxKernels: 11 },
    { maxKernels: 3, runTimeoutSeconds: 0, maxTitleLength: 50, extra: 1 },
    { enabled: 'yes', maxTableRows: null },
    { enabled: false },
  ]
  for (const input of cases) {
    const site = sanitizeNotebookConfig(input, example)
    const siteNumeric = { ...site }
    delete siteNumeric.enabled
    assert.deepEqual(readNotebookConfig(input), siteNumeric, JSON.stringify(input))
    assert.equal(typeof site.enabled, 'boolean')
  }
  assert.equal(sanitizeNotebookConfig({ enabled: 'yes' }, example).enabled, true)
  assert.equal(sanitizeNotebookConfig({ enabled: false }, example).enabled, false)
  assert.equal(sanitizeNotebookConfig({ maxCellsPerNotebook: 5 }, example).maxCellsPerNotebook, 5)
  assert.equal(sanitizeNotebookConfig({ maxCellsPerNotebook: 0 }, example).maxCellsPerNotebook, numericExample.maxCellsPerNotebook)
  assert.equal(readNotebookConfig({ maxKernels: 11 }).maxKernels, numericExample.maxKernels)
})
test('config files are registered on both sides', () => {
  assert.match(readFileSync(path.join(root, 'src/data/configFiles.ts'), 'utf8'), /NOTEBOOK_CONFIG_FILE = 'notebook-config.json'/)
  assert.match(readFileSync(path.join(root, 'functions/src/cms.ts'), 'utf8'), /NOTEBOOK_CONFIG_FILE = "notebook-config.json"/)
  const cms = require('./lib/cms.js')
  assert.ok(cms.CONFIG_FILES.includes('notebook-config.json'))
})

console.log(process.exitCode ? 'notebook doc checks FAILED' : `notebook doc checks passed (${passed})`)
