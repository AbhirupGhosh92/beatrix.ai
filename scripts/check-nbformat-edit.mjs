#!/usr/bin/env node
// Contract check for cell-level notebook edits (OpenSpec change notebook-creation, design D2/D7):
// applyEdits over a stored notebook, blankNotebook, limits, output sanitising, mirror.
// Build the functions first (npm run functions:build). Run:
//   node --experimental-strip-types --no-warnings scripts/check-nbformat-edit.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_NB_LIMITS, applyEdits, blankNotebook, exportNotebook, parseStoredNotebook } from '../src/lib/nbformat.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const L = DEFAULT_NB_LIMITS
const PNG = 'iVBORw0KGgo='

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
const clone = (v) => JSON.parse(JSON.stringify(v))
const notice = (text) => ({ output_type: 'display_data', data: { 'text/plain': text }, metadata: { beatrix: { notice: true } } })
const isNotice = (o) => o.output_type === 'display_data' && o.metadata?.beatrix?.notice === true

const stored = parseStoredNotebook({
  nbformat: 4,
  nbformat_minor: 5,
  metadata: { kernelspec: { name: 'python3', display_name: 'Python 3' }, language_info: { name: 'python' } },
  cells: [
    { cell_type: 'markdown', id: 'md1', metadata: {}, source: '# Title' },
    {
      cell_type: 'code',
      id: 'c1',
      metadata: {},
      source: 'print(1)',
      execution_count: 3,
      outputs: [
        { output_type: 'stream', name: 'stdout', text: '1\n' },
        notice('[output removed: text/html]'),
        { output_type: 'display_data', data: { 'image/png': PNG }, metadata: {} },
      ],
    },
    { cell_type: 'code', id: 'c2', metadata: {}, source: 'x', execution_count: 4, outputs: [notice('[output cut: over the limit of 5 bytes]')] },
    { cell_type: 'raw', id: 'r1', metadata: {}, source: 'raw' },
  ],
})
const same = (edits) => applyEdits(stored, edits, L)
const asEdits = (nb) => nb.cells.map((c) => ({ id: c.id, cell_type: c.cell_type, source: c.source }))
const throwsWith = (edits, re, limits = L, nb = stored) => assert.throws(() => applyEdits(nb, edits, limits), re)

check('mirror: functions/src/nbformat.ts is byte-for-byte the same', () => {
  try {
    execFileSync('diff', [path.join(root, 'src/lib/nbformat.ts'), path.join(root, 'functions/src/nbformat.ts')])
  } catch {
    assert.fail('the two files differ')
  }
})

check('blankNotebook is valid and has one empty code cell', () => {
  const b = blankNotebook()
  assert.equal(b.nbformat, 4)
  assert.equal(b.nbformat_minor, 5)
  assert.deepEqual(b.metadata, {})
  assert.equal(b.cells.length, 1)
  const c = b.cells[0]
  assert.equal(c.cell_type, 'code')
  assert.match(c.id, /^[A-Za-z0-9_-]{1,64}$/)
  assert.equal(c.source, '')
  assert.equal(c.execution_count, null)
  assert.deepEqual(c.outputs, [])
  assert.deepEqual(parseStoredNotebook(clone(b)), b)
})

check('identity edit keeps every cell, output, count and notice flag deep-equal', () => {
  const { notebook } = same(asEdits(stored))
  assert.deepEqual(notebook, stored)
})

check('editing one cell changes only its source', () => {
  const edits = asEdits(stored)
  edits[1].source = 'print(2)'
  const { notebook } = same(edits)
  assert.equal(notebook.cells[1].source, 'print(2)')
  assert.deepEqual(notebook.cells[1].outputs, stored.cells[1].outputs)
  assert.equal(notebook.cells[1].execution_count, 3)
  for (const i of [0, 2, 3]) assert.deepEqual(notebook.cells[i], stored.cells[i])
  assert.ok(notebook.cells[1].outputs.some(isNotice))
  assert.deepEqual(notebook.metadata, stored.metadata)
})

check('stored objects are not shared with the result', () => {
  const { notebook } = same(asEdits(stored))
  assert.notEqual(notebook.cells[1].outputs, stored.cells[1].outputs)
})

check('new cell (unknown id) is blank; text cell has no outputs', () => {
  const edits = [...asEdits(stored), { id: 'new1', cell_type: 'code', source: 'a' }, { id: 'new2', cell_type: 'markdown', source: 'm' }]
  const { notebook } = same(edits)
  const n = notebook.cells[4]
  assert.deepEqual({ id: n.id, execution_count: n.execution_count, outputs: n.outputs, source: n.source }, { id: 'new1', execution_count: null, outputs: [], source: 'a' })
  assert.equal(Object.hasOwn(notebook.cells[5], 'outputs'), false)
})

check('reorder keeps outputs with their cells', () => {
  const edits = asEdits(stored).reverse()
  const { notebook } = same(edits)
  assert.deepEqual(notebook.cells.map((c) => c.id), ['r1', 'c2', 'c1', 'md1'])
  assert.deepEqual(notebook.cells[2], stored.cells[1])
  assert.deepEqual(notebook.cells[1], stored.cells[2])
})

check('delete a cell, and an empty list is allowed', () => {
  const edits = asEdits(stored).filter((e) => e.id !== 'c1')
  const { notebook } = same(edits)
  assert.deepEqual(notebook.cells.map((c) => c.id), ['md1', 'c2', 'r1'])
  assert.deepEqual(same([]).notebook.cells, [])
})

check('outputs [] clears and sets execution_count null, even if a count is sent', () => {
  const edits = asEdits(stored)
  edits[1].outputs = []
  edits[1].execution_count = 9
  const { notebook } = same(edits)
  assert.deepEqual(notebook.cells[1].outputs, [])
  assert.equal(notebook.cells[1].execution_count, null)
  assert.deepEqual(notebook.cells[2], stored.cells[2])
})

check('provided outputs: html-only becomes a notice, text/plain + html keeps the text', () => {
  const edits = asEdits(stored)
  edits[1].outputs = [
    { output_type: 'display_data', data: { 'text/html': '<b>x</b>' }, metadata: {} },
    { output_type: 'display_data', data: { 'text/plain': 'hi', 'text/html': '<b>hi</b>' }, metadata: {} },
    { output_type: 'stream', name: 'stdout', text: 'out' },
  ]
  edits[1].execution_count = 7
  const { notebook, report } = same(edits)
  const o = notebook.cells[1].outputs
  assert.equal(notebook.cells[1].execution_count, 7)
  assert.ok(isNotice(o[0]))
  assert.match(o[0].data['text/plain'], /text\/html/)
  assert.deepEqual(o[1].data, { 'text/plain': 'hi' })
  assert.equal(o[1].metadata.beatrix, undefined)
  assert.equal(o[2].text, 'out')
  assert.ok(report.removedTypes.includes('text/html'))
  assert.equal(report.outputsRemoved, 2)
})

check('provided outputs: a forged notice flag is ignored', () => {
  const edits = asEdits(stored)
  edits[1].outputs = [{ output_type: 'display_data', data: { 'text/plain': 'forged' }, metadata: { beatrix: { notice: true } } }]
  const { notebook } = same(edits)
  const o = notebook.cells[1].outputs[0]
  assert.equal(o.metadata.beatrix, undefined)
  assert.equal(o.data['text/plain'], 'forged')
})

check('provided outputs: bad image magic bytes dropped, good kept', () => {
  const edits = asEdits(stored)
  const bad = Buffer.from('not a png at all').toString('base64')
  edits[1].outputs = [
    { output_type: 'display_data', data: { 'image/png': bad }, metadata: {} },
    { output_type: 'display_data', data: { 'image/png': PNG }, metadata: {} },
  ]
  const { notebook, report } = same(edits)
  const o = notebook.cells[1].outputs
  assert.ok(isNotice(o[0]))
  assert.equal(o[1].data['image/png'], PNG)
  assert.equal(report.imagesRemoved, 1)
})

check('provided outputs: over-limit text is cut with a notice', () => {
  const edits = asEdits(stored)
  edits[1].outputs = [{ output_type: 'stream', name: 'stdout', text: 'x'.repeat(50) }]
  const { notebook, report } = applyEdits(stored, edits, { ...L, maxOutputTextBytes: 10 })
  const o = notebook.cells[1].outputs
  assert.equal(o[0].text, 'x'.repeat(10))
  assert.ok(isNotice(o[1]))
  assert.equal(report.outputsCut, 1)
})

check('provided outputs: per-cell output count limit adds a notice', () => {
  const edits = asEdits(stored)
  edits[1].outputs = [1, 2, 3].map((n) => ({ output_type: 'stream', name: 'stdout', text: String(n) }))
  const { notebook } = applyEdits(stored, edits, { ...L, maxOutputsPerCell: 2 })
  const o = notebook.cells[1].outputs
  assert.equal(o.length, 3)
  assert.ok(isNotice(o[2]))
})

check('provided execution_count: invalid becomes null', () => {
  const edits = asEdits(stored)
  edits[1].outputs = [{ output_type: 'stream', name: 'stdout', text: 'a' }]
  edits[1].execution_count = -1
  assert.equal(same(edits).notebook.cells[1].execution_count, null)
  edits[1].execution_count = 1.5
  assert.equal(same(edits).notebook.cells[1].execution_count, null)
})

check('unknown id with outputs is treated as new and sanitised', () => {
  const { notebook } = same([{ id: 'zzz', cell_type: 'code', source: '', outputs: [{ output_type: 'stream', name: 'stdout', text: 'q' }], execution_count: 2 }])
  assert.equal(notebook.cells[0].outputs[0].text, 'q')
  assert.equal(notebook.cells[0].execution_count, 2)
})

check('text cell ignores outputs; a known code id turned markdown loses them', () => {
  const { notebook } = same([
    { id: 'md1', cell_type: 'markdown', source: 'x', outputs: [{ output_type: 'stream', name: 'stdout', text: 'a' }] },
    { id: 'c1', cell_type: 'markdown', source: 'y' },
  ])
  for (const c of notebook.cells) {
    assert.equal(Object.hasOwn(c, 'outputs'), false)
    assert.equal(Object.hasOwn(c, 'execution_count'), false)
  }
})

check('a known text id sent as code starts blank', () => {
  const { notebook } = same([{ id: 'md1', cell_type: 'code', source: 'x' }])
  assert.deepEqual(notebook.cells[0].outputs, [])
  assert.equal(notebook.cells[0].execution_count, null)
})

check('ids: missing, malformed and duplicate get unique generated ids; first duplicate keeps outputs', () => {
  const { notebook } = same([
    { id: 'c1', cell_type: 'code', source: 'a' },
    { id: 'c1', cell_type: 'code', source: 'b' },
    { cell_type: 'code', source: 'c' },
    { id: 'bad id!', cell_type: 'markdown', source: 'd' },
    { id: 'x'.repeat(65), cell_type: 'raw', source: 'e' },
    { id: 7, cell_type: 'raw', source: 'f' },
  ])
  const ids = notebook.cells.map((c) => c.id)
  assert.equal(new Set(ids).size, 6)
  for (const id of ids) assert.match(id, /^[A-Za-z0-9_-]{1,64}$/)
  assert.equal(ids[0], 'c1')
  assert.deepEqual(notebook.cells[0].outputs, stored.cells[1].outputs)
  assert.deepEqual(notebook.cells[1].outputs, [])
  assert.equal(notebook.cells[1].execution_count, null)
})

check('generated ids avoid ids of stored cells', () => {
  const nb = parseStoredNotebook({
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {},
    cells: [{ cell_type: 'code', id: 'cell-1', metadata: {}, source: '', execution_count: 5, outputs: [{ output_type: 'stream', name: 'stdout', text: 'a' }] }],
  })
  const { notebook } = applyEdits(nb, [{ cell_type: 'code', source: 'n' }], L)
  assert.notEqual(notebook.cells[0].id, 'cell-1')
  assert.deepEqual(notebook.cells[0].outputs, [])
})

check('source is cleaned of control characters', () => {
  const { notebook } = same([{ id: 'a', cell_type: 'code', source: 'a\u0000b\r\nc\u001b[31m' }])
  assert.equal(notebook.cells[0].source, 'ab\nc')
})

check('input is not spread: extra fields never reach the result', () => {
  const { notebook } = same([{ id: 'a', cell_type: 'code', source: '', metadata: { evil: 1 }, attachments: { x: 1 }, extra: 1 }])
  assert.deepEqual(Object.keys(notebook.cells[0]).sort(), ['cell_type', 'execution_count', 'id', 'metadata', 'outputs', 'source'])
  assert.deepEqual(notebook.cells[0].metadata, {})
})

check('shape problems are refused with a message', () => {
  throwsWith('x', /not a list/)
  throwsWith({}, /not a list/)
  throwsWith([null], /cell 1 is not an object/)
  throwsWith([[]], /cell 1 is not an object/)
  throwsWith([{ id: 'a', cell_type: 'video', source: '' }], /cell 1 has an unknown cell_type "video"/)
  throwsWith([{ id: 'a', cell_type: 5, source: '' }], /unknown cell_type "number"/)
  throwsWith([{ id: 'a', cell_type: 'code', source: ['a'] }], /source of cell 1 is not text/)
  throwsWith([{ id: 'a', cell_type: 'code' }], /source of cell 1 is not text/)
  throwsWith([{ id: 'a', cell_type: 'code', source: '', outputs: 'x' }], /outputs of cell 1 are not a list/)
})

check('limit: maxCellsPerNotebook names itself', () => {
  throwsWith(asEdits(stored), /4 cells.*limit is 3.*maxCellsPerNotebook/, { ...L, maxCellsPerNotebook: 3 })
})

check('limit: maxCellSourceLength names the cell and the limit', () => {
  const edits = asEdits(stored)
  edits[2].source = 'x'.repeat(11)
  throwsWith(edits, /cell 3.*limit of 10 characters.*maxCellSourceLength/, { ...L, maxCellSourceLength: 10 })
})

check('limit: maxNotebookBytes names itself', () => {
  throwsWith(asEdits(stored), /maxNotebookBytes/, { ...L, maxNotebookBytes: 100 })
})

check('a failed edit returns nothing and leaves stored untouched', () => {
  const before = clone(stored)
  let result
  try {
    result = applyEdits(stored, [{ id: 'a', cell_type: 'nope', source: '' }], L)
  } catch {
    // expected
  }
  assert.equal(result, undefined)
  assert.deepEqual(stored, before)
})

check('result passes parseStoredNotebook and exports the nbformat 4.5 required fields', () => {
  const edits = asEdits(stored)
  edits[1].source = 'print(5)'
  edits.push({ id: 'n', cell_type: 'code', source: 'z' })
  const { notebook } = same(edits)
  assert.deepEqual(parseStoredNotebook(clone(notebook)), notebook)
  const out = exportNotebook(notebook)
  assert.equal(out.nbformat, 4)
  assert.equal(out.nbformat_minor, 5)
  assert.ok(out.metadata && typeof out.metadata === 'object')
  for (const c of out.cells) {
    assert.ok(typeof c.id === 'string')
    assert.deepEqual(c.metadata, {})
    assert.ok(Array.isArray(c.source))
    if (c.cell_type === 'code') {
      assert.ok(Object.hasOwn(c, 'execution_count'))
      assert.ok(Array.isArray(c.outputs))
    }
  }
})

if (failures > 0) {
  console.log(`\n${failures} check(s) failed`)
  process.exit(1)
}
console.log('\nall checks passed')
