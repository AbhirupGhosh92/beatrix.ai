#!/usr/bin/env node
// Contract check for the standard notebook format (OpenSpec change real-jupyter-notebooks): the
// sanitiser matrix over scripts/fixtures/notebooks/*.ipynb, the byte-for-byte mirror, the config
// sanitiser equivalence and the nbformat 4.5 required fields of an export.
// Build the functions first (npm run functions:build). Run:
//   node --experimental-strip-types --no-warnings scripts/check-nbformat.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_NB_LIMITS,
  exportNotebook,
  parseStoredNotebook,
  sanitizeNotebook,
  cleanText,
} from '../src/lib/nbformat.ts'
import { NOTEBOOK_LIMITS } from '../src/data/notebookConfig.ts'
import { sanitizeNotebookConfig } from '../src/lib/notebookConfigSanitize.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const fixture = (name) => readFileSync(path.join(root, 'scripts/fixtures/notebooks', `${name}.ipynb`), 'utf8')
const load = (name) => JSON.parse(fixture(name))
const example = JSON.parse(readFileSync(path.join(root, 'src/data/notebook-config.example.json'), 'utf8'))
const L = DEFAULT_NB_LIMITS

let failures = 0
function check(name, fn) {
  try {
    fn()
    console.log(`ok   ${name}`)
  } catch (err) {
    failures++
    console.log(`FAIL ${name}\n     ${err.message.split('\n').join('\n     ')}`)
  }
}
const cell = (nb, id) => nb.cells.find((c) => c.id === id)
const isNotice = (o) => o.output_type === 'display_data' && o.metadata?.beatrix?.notice === true
const everyString = (value, fn) => {
  if (typeof value === 'string') fn(value)
  else if (Array.isArray(value)) value.forEach((v) => everyString(v, fn))
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => everyString(v, fn))
}

// ---- mirror -----------------------------------------------------------------------------------
check('functions/src/nbformat.ts is byte-for-byte the same as src/lib/nbformat.ts', () => {
  try {
    execFileSync('diff', [path.join(root, 'src/lib/nbformat.ts'), path.join(root, 'functions/src/nbformat.ts')])
  } catch {
    assert.fail('the two files differ')
  }
})
check('nbformat.ts has no imports (mirror stays import-free)', () => {
  assert.doesNotMatch(readFileSync(path.join(root, 'src/lib/nbformat.ts'), 'utf8'), /^\s*import\s/m)
})

// ---- JupyterLab-style notebook ------------------------------------------------------------------
const lab = sanitizeNotebook(load('jupyterlab'), L)
const nb = lab.notebook
check('top level: nbformat 4, minor 5, only the kept metadata', () => {
  assert.equal(nb.nbformat, 4)
  assert.equal(nb.nbformat_minor, 5)
  assert.deepEqual(Object.keys(nb).sort(), ['cells', 'metadata', 'nbformat', 'nbformat_minor'])
  assert.deepEqual(Object.keys(nb.metadata).sort(), ['kernelspec', 'language_info'])
  assert.deepEqual(nb.metadata.kernelspec, { name: 'python3', display_name: 'Python 3 (ipykernel)', language: 'python' })
  assert.deepEqual(nb.metadata.language_info, { name: 'python', version: '3.12.4' })
})
check('cells: source is one string, metadata and attachments dropped', () => {
  assert.equal(nb.cells.length, 13)
  assert.equal(cell(nb, 'intro01').source, '# Sales analysis\n\nSome *notes* with a [link](https://example.com) and `code`.')
  assert.deepEqual(cell(nb, 'intro01').metadata, {})
  assert.equal(cell(nb, 'stream1').source, 'print("loading")\nprint("done")')
  assert.equal(JSON.stringify(nb).includes('attachment'), true) // only as source text of the hostile markdown cell
  assert.equal('attachments' in cell(nb, 'md00002'), false)
  assert.equal(cell(nb, 'raw0001').cell_type, 'raw')
  assert.deepEqual(Object.keys(cell(nb, 'imports')).sort(), ['cell_type', 'execution_count', 'id', 'metadata', 'outputs', 'source'])
})
check('stream outputs are kept with their name', () => {
  assert.deepEqual(cell(nb, 'stream1').outputs, [
    { output_type: 'stream', name: 'stdout', text: 'loading\ndone\n' },
    { output_type: 'stream', name: 'stderr', text: 'warning: something\n' },
  ])
})
check('pandas style html + plain keeps only text/plain, counted in the report', () => {
  const [out] = cell(nb, 'table01').outputs
  assert.equal(out.output_type, 'execute_result')
  assert.deepEqual(Object.keys(out.data), ['text/plain'])
  assert.equal(out.data['text/plain'], '   a  b\n0  1  x\n1  2  y')
  assert.equal(out.execution_count, 3)
  assert.deepEqual(out.metadata, {})
  assert.equal(cell(nb, 'table01').outputs.length, 1)
})
check('matplotlib png is kept (base64 on one line) with its plain text', () => {
  const [out] = cell(nb, 'plot001').outputs
  assert.equal(out.output_type, 'display_data')
  assert.match(out.data['image/png'], /^[A-Za-z0-9+/]+=*$/)
  assert.equal(out.data['text/plain'], '<Figure size 640x480 with 1 Axes>')
  assert.deepEqual(out.metadata, {})
})
check('ANSI traceback is cleaned', () => {
  const [out] = cell(nb, 'error01').outputs
  assert.equal(out.ename, 'ZeroDivisionError')
  assert.equal(out.traceback.length, 4)
  for (const line of out.traceback) assert.doesNotMatch(line, /\u001b|\[0;3|\[38;5/)
  assert.match(out.traceback[2], /----> 1 1\/0/)
})
const noticeOf = (id) => {
  const outs = cell(nb, id).outputs
  assert.equal(outs.length, 1, `${id} has one output`)
  assert.ok(isNotice(outs[0]), `${id} is a notice`)
  assert.deepEqual(Object.keys(outs[0].data), ['text/plain'])
  return outs[0].data['text/plain']
}
check('svg-only output becomes a notice naming image/svg+xml, nothing of its content', () => {
  assert.equal(noticeOf('svg0001'), '[output removed: image/svg+xml]')
})
check('html-only output with script and onerror becomes a notice', () => {
  assert.equal(noticeOf('html0001'), '[output removed: text/html]')
})
check('javascript output becomes a notice', () => {
  assert.equal(noticeOf('js00001'), '[output removed: application/javascript]')
})
check('widget-view-only output becomes a notice; with a plain fallback the plain text stays', () => {
  assert.equal(noticeOf('widget01'), '[output removed: application/vnd.jupyter.widget-view+json]')
  const [out] = cell(nb, 'widget02').outputs
  assert.equal(isNotice(out), false)
  assert.deepEqual(out.data, { 'text/plain': 'IntSlider(value=0)' })
})
check('no dropped content survives anywhere in the stored notebook', () => {
  const text = JSON.stringify(nb)
  for (const bad of ['alert(', 'onerror', 'onload', '<svg', 'model_id', 'dataframe', 'widgets', 'needs_background', 'codemirror']) {
    // the hostile markdown/raw SOURCE cells are text on purpose; outputs and metadata must be clean
    const outputsAndMeta = JSON.stringify([nb.metadata, nb.cells.filter((c) => c.cell_type === 'code').map((c) => c.outputs)])
    assert.equal(outputsAndMeta.includes(bad), false, `${bad} found`)
  }
  assert.ok(text.length > 0)
})
check('report counts', () => {
  const r = lab.report
  assert.equal(r.cells, 13)
  // kept: 2 stream + execute_result + png + error + widget02 = 6 (+ the notices are not "kept")
  assert.equal(r.outputsKept, 6)
  // removed: table (html next to plain), svg, html, js, widget01, widget02 (widget next to plain)
  assert.equal(r.outputsRemoved, 6)
  assert.equal(r.outputsCut, 0)
  assert.equal(r.imagesRemoved, 0)
  assert.deepEqual(
    [...r.removedTypes].sort(),
    ['application/javascript', 'application/vnd.jupyter.widget-view+json', 'image/svg+xml', 'text/html'].sort(),
  )
})
check('every cell id is valid and unique; stored strings carry no control characters', () => {
  const ids = nb.cells.map((c) => c.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const id of ids) assert.match(id, /^[A-Za-z0-9_-]{1,64}$/)
  everyString(nb, (s) => assert.doesNotMatch(s, /[\u0000-\u0008\u000b-\u001f\u007f]/))
})
check('sanitising a stored notebook again is a no-op (parseStoredNotebook round trip)', () => {
  assert.deepEqual(parseStoredNotebook(JSON.parse(JSON.stringify(nb))), nb)
})
check('the input object is not changed', () => {
  const raw = load('jupyterlab')
  const before = JSON.stringify(raw)
  sanitizeNotebook(raw, L)
  assert.equal(JSON.stringify(raw), before)
})

// ---- ids, versions, refusals ---------------------------------------------------------------------
check('notebook without ids (nbformat 4.0) gets generated ids; duplicates and invalid ids are replaced', () => {
  const { notebook, report } = sanitizeNotebook(load('no-ids-4.0'), L)
  const ids = notebook.cells.map((c) => c.id)
  assert.equal(ids.length, 5)
  assert.equal(new Set(ids).size, 5)
  for (const id of ids) assert.match(id, /^[A-Za-z0-9_-]{1,64}$/)
  assert.equal(ids[2], 'dup')
  assert.equal(notebook.nbformat_minor, 5)
  assert.equal(report.cells, 5)
  assert.equal(cell(notebook, 'dup').outputs[0].text, '1\n')
})
check('nbformat 3 is refused with a named message', () => {
  assert.throws(() => sanitizeNotebook(load('nbformat3'), L), /Only nbformat 4 notebooks are supported \(this file is nbformat 3\)/)
})
check('non-objects, arrays and files without cells are refused', () => {
  for (const bad of [null, 5, 'x', [], [1]]) assert.throws(() => sanitizeNotebook(bad, L), /not a Jupyter notebook|nbformat/)
  assert.throws(() => sanitizeNotebook({ nbformat: 4 }, L), /no list of cells/)
  assert.throws(() => sanitizeNotebook({ nbformat: 4, cells: 'x' }, L), /no list of cells/)
  assert.throws(() => sanitizeNotebook({ nbformat: '4', cells: [] }, L), /Only nbformat 4/)
})
check('bad cells are refused with a named message', () => {
  const base = { nbformat: 4, cells: [] }
  assert.throws(() => sanitizeNotebook({ ...base, cells: [1] }, L), /cell 1 is not an object/)
  assert.throws(() => sanitizeNotebook({ ...base, cells: [{ cell_type: 'widget', source: '' }] }, L), /unknown cell_type "widget"/)
  assert.throws(() => sanitizeNotebook({ ...base, cells: [{ cell_type: 'raw', source: 5 }] }, L), /source of cell 1 is not text/)
})
check('limits: too many cells, import bytes, notebook bytes, cell source', () => {
  assert.throws(() => sanitizeNotebook(load('jupyterlab'), { ...L, maxCellsPerNotebook: 3 }), /13 cells; the limit is 3/)
  assert.throws(() => sanitizeNotebook(load('jupyterlab'), { ...L, maxImportBytes: 1000 }), /import limit is 1000 bytes \(maxImportBytes\)/)
  assert.throws(() => sanitizeNotebook(load('jupyterlab'), { ...L, maxNotebookBytes: 1000 }), /maxNotebookBytes/)
  assert.throws(() => sanitizeNotebook(load('over-limit'), { ...L, maxCellSourceLength: 100 }), /source of cell 3 is over the limit of 100 characters/)
})

// ---- hostile input -------------------------------------------------------------------------------
check('__proto__ and constructor keys are inert and do not pollute', () => {
  const { notebook } = sanitizeNotebook(load('proto'), L)
  assert.equal({}.polluted, undefined)
  assert.equal(Object.prototype.polluted, undefined)
  const text = JSON.stringify(notebook)
  assert.equal(text.includes('evil'), false)
  assert.equal(text.includes('from proto'), false)
  assert.equal(text.includes('polluted'), false)
  assert.equal(notebook.metadata.kernelspec.name, 'python3')
  const [a, b] = notebook.cells[0].outputs
  assert.deepEqual(a, { output_type: 'display_data', data: { 'text/plain': 'plain' }, metadata: {} })
  assert.equal(isNotice(a), false, 'a forged notice flag is not honoured on import')
  assert.ok(isNotice(b), 'an output with nothing renderable becomes a notice')
  assert.equal(notebook.cells[0].source, '__proto__ = 1')
})
check('parseStoredNotebook keeps a stored notice, ignores unknown fields and refuses other formats', () => {
  const stored = parseStoredNotebook(JSON.parse(JSON.stringify(nb)))
  assert.ok(isNotice(cell(stored, 'svg0001').outputs[0]))
  assert.throws(() => parseStoredNotebook({ nbformat: 3, cells: [] }), /Only nbformat 4/)
  assert.throws(() => parseStoredNotebook(null), /not a Jupyter notebook/)
  const dirty = JSON.parse(JSON.stringify(nb))
  dirty.cells[0].onclick = 'x'
  dirty.cells[1].outputs = [{ output_type: 'display_data', data: { 'text/html': '<script>x</script>' }, metadata: {} }]
  const clean = parseStoredNotebook(dirty)
  assert.equal('onclick' in clean.cells[0], false)
  assert.equal(JSON.stringify(clean.cells[1]).includes('<script>'), false)
})
check('ANSI sequences and control characters are stripped everywhere text is kept', () => {
  assert.equal(cleanText('a\u001b[31mred\u001b[0m\u0007b\u0000c\r\nd\te\u001b]0;title\u0007'), 'aredbc\nd\te')
  const { notebook } = sanitizeNotebook(
    { nbformat: 4, cells: [{ cell_type: 'code', source: 'x\u0001=1', outputs: [{ output_type: 'stream', name: 'stdout', text: '\u001b[1mbold\u001b[0m\u0002' }] }] },
    L,
  )
  assert.equal(notebook.cells[0].source, 'x=1')
  assert.equal(notebook.cells[0].outputs[0].text, 'bold')
})

// ---- limits on outputs and images ----------------------------------------------------------------
check('over-limit output is cut at the byte limit and followed by a notice; report counts it', () => {
  const { notebook, report } = sanitizeNotebook(load('over-limit'), { ...L, maxOutputTextBytes: 1000 })
  const outs = cell(notebook, 'big001').outputs
  assert.equal(outs.length, 4)
  assert.equal(outs[0].output_type, 'stream')
  assert.equal(new TextEncoder().encode(outs[0].text).length <= 1000, true)
  assert.ok(outs[0].text.length > 900)
  assert.match(outs[1].data['text/plain'], /^\[output cut: over the limit of 1000 bytes\]$/)
  assert.ok(isNotice(outs[1]))
  assert.equal(outs[2].data['text/plain'].length, 1000)
  assert.ok(isNotice(outs[3]))
  assert.equal(report.outputsCut, 2)
})
check('cut never splits a character', () => {
  const { notebook } = sanitizeNotebook(
    { nbformat: 4, cells: [{ cell_type: 'code', source: '', outputs: [{ output_type: 'stream', name: 'stdout', text: '\u{1F600}'.repeat(10) }] }] },
    { ...L, maxOutputTextBytes: 10 },
  )
  assert.equal(notebook.cells[0].outputs[0].text, '\u{1F600}\u{1F600}')
})
check('outputs beyond maxOutputsPerCell are replaced by one notice and counted', () => {
  const { notebook, report } = sanitizeNotebook(load('over-limit'), { ...L, maxOutputsPerCell: 2 })
  const outs = cell(notebook, 'many001').outputs
  assert.equal(outs.length, 3)
  assert.equal(outs[2].data['text/plain'], '[output removed: 3 more outputs, over the limit of 2 per cell]')
  assert.ok(report.removedTypes.includes('too-many-outputs'))
  assert.equal(report.outputsRemoved >= 3, true)
})
check('bad images are dropped and counted; a good one with a bad one keeps the plain text', () => {
  const { notebook, report } = sanitizeNotebook(load('bad-image'), L)
  const outs = cell(notebook, 'img001').outputs
  assert.equal(outs.length, 5)
  assert.ok(isNotice(outs[0]) && outs[0].data['text/plain'] === '[output removed: image/png]') // svg bytes under a png mime
  assert.ok(isNotice(outs[1]) && outs[1].data['text/plain'] === '[output removed: image/png]') // not base64
  assert.deepEqual(outs[2].data, { 'text/plain': '<bad jpeg>' }) // png bytes under a jpeg mime
  assert.equal(outs[3].data['image/png'].length > 20, true)
  assert.equal(report.imagesRemoved, 3)
})
check('maxImagesPerCell and maxImageBytes drop images with a notice', () => {
  const one = sanitizeNotebook(load('bad-image'), { ...L, maxImagesPerCell: 1 })
  assert.ok(isNotice(cell(one.notebook, 'img001').outputs[4]))
  assert.equal(one.report.imagesRemoved, 4)
  const small = sanitizeNotebook(load('bad-image'), { ...L, maxImageBytes: 10 })
  assert.ok(isNotice(cell(small.notebook, 'img001').outputs[3]))
})

// ---- export --------------------------------------------------------------------------------------
check('export has every nbformat 4.5 required field and line lists', () => {
  const file = exportNotebook(nb)
  assert.equal(file.nbformat, 4)
  assert.equal(file.nbformat_minor, 5)
  assert.equal(typeof file.metadata, 'object')
  assert.ok(Array.isArray(file.cells))
  for (const c of file.cells) {
    assert.ok(['markdown', 'raw', 'code'].includes(c.cell_type))
    assert.match(c.id, /^[A-Za-z0-9_-]{1,64}$/)
    assert.equal(typeof c.metadata, 'object')
    assert.ok(Array.isArray(c.source))
    assert.equal(c.source.join(''), nb.cells.find((x) => x.id === c.id).source)
    if (c.cell_type === 'code') {
      assert.ok(c.execution_count === null || Number.isInteger(c.execution_count))
      assert.ok(Array.isArray(c.outputs))
      for (const o of c.outputs) {
        if (o.output_type === 'stream') {
          assert.ok(['stdout', 'stderr'].includes(o.name))
          assert.ok(Array.isArray(o.text))
        } else if (o.output_type === 'error') {
          assert.equal(typeof o.ename, 'string')
          assert.equal(typeof o.evalue, 'string')
          assert.ok(Array.isArray(o.traceback))
        } else if (o.output_type === 'display_data' || o.output_type === 'execute_result') {
          assert.equal(typeof o.data, 'object')
          assert.equal(typeof o.metadata, 'object')
          if (o.output_type === 'execute_result') assert.ok(o.execution_count === null || Number.isInteger(o.execution_count))
          else assert.equal('execution_count' in o, false)
        } else assert.fail(`unexpected output_type ${o.output_type}`)
      }
    } else {
      assert.equal('outputs' in c, false)
      assert.equal('execution_count' in c, false)
    }
  }
  assert.deepEqual(file.cells[0].source, ['# Sales analysis\n', '\n', 'Some *notes* with a [link](https://example.com) and `code`.'])
  assert.deepEqual(file.cells[2].source, ['print("loading")\n', 'print("done")'])
})
check('an exported file reads back to the same notebook; a re-import keeps the text of a notice but not its flag', () => {
  const file = JSON.parse(JSON.stringify(exportNotebook(nb)))
  assert.deepEqual(parseStoredNotebook(file), nb)
  const again = sanitizeNotebook(file, L).notebook
  assert.equal(JSON.stringify(again).replace(/"metadata":\{\}/g, 'M'), JSON.stringify(nb).replace(/"metadata":\{("beatrix":\{"notice":true\})?\}/g, 'M'))
})

// ---- functions mirror runs the same ----------------------------------------------------------------
const requireFn = createRequire(path.join(root, 'functions', 'package.json'))
let fn
let fnConfig
try {
  fn = requireFn(path.join(root, 'functions/lib/nbformat.js'))
  fnConfig = requireFn(path.join(root, 'functions/lib/notebookValidation.js'))
} catch {
  console.log('FAIL functions/lib not built; run npm run functions:build first')
  failures++
}
if (fn) {
  check('the compiled function copy gives identical results on every fixture', () => {
    for (const name of ['jupyterlab', 'no-ids-4.0', 'proto', 'over-limit', 'bad-image']) {
      const a = sanitizeNotebook(load(name), L)
      const b = fn.sanitizeNotebook(load(name), L)
      assert.deepEqual(JSON.parse(JSON.stringify(b)), JSON.parse(JSON.stringify(a)), name)
    }
    assert.throws(() => fn.sanitizeNotebook(load('nbformat3'), L), /Only nbformat 4/)
  })
  check('config: site sanitiser and function readNotebookConfig agree on bad and missing keys', () => {
    const keys = Object.keys(NOTEBOOK_LIMITS)
    const cases = [
      {},
      null,
      'x',
      [],
      { maxImportBytes: 9_000_000, maxOutputsPerCell: 0 },
      { maxImportBytes: 9999, maxOutputsPerCell: 1001 },
      { maxImportBytes: '5000000', maxOutputsPerCell: 1.5 },
      { maxImportBytes: 10_000, maxOutputsPerCell: 1000 },
      { maxImportBytes: 8_000_000, maxOutputsPerCell: 1 },
      { maxImportBytes: null, maxOutputsPerCell: NaN, maxImageBytes: -1, maxImagesPerCell: 51 },
      { maxCellsPerNotebook: 0, maxNotebookBytes: 20_000_001, maxTitleLength: 301, enabled: 'yes' },
      { maxImportBytes: 123456, maxOutputsPerCell: 7, maxCellsPerNotebook: 12 },
    ]
    for (const c of cases) {
      const site = sanitizeNotebookConfig(c, example)
      const func = fnConfig.readNotebookConfig(c)
      for (const k of keys) assert.equal(func[k], site[k], `${k} for ${JSON.stringify(c)}`)
    }
    const dflt = sanitizeNotebookConfig({}, example)
    assert.equal(dflt.maxImportBytes, 5_000_000)
    assert.equal(dflt.maxOutputsPerCell, 100)
    assert.equal(fnConfig.readNotebookConfig({}).maxImportBytes, 5_000_000)
    assert.equal(fnConfig.readNotebookConfig({}).maxOutputsPerCell, 100)
    assert.deepEqual(NOTEBOOK_LIMITS.maxImportBytes, { min: 10_000, max: 8_000_000 })
  })
}

if (failures) {
  console.error(`${failures} check(s) failed`)
  process.exit(1)
}
console.log('nbformat checks passed')
