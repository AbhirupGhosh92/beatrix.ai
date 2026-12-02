#!/usr/bin/env node
// Contract check for parseJupyterFileName (OpenSpec change jupyterlab-file-name): the accepted and refused
// matrix, fixed reasons that never contain the input, and the byte-for-byte mirror in functions/.
// Run: node --experimental-strip-types --no-warnings scripts/check-jupyter-file-name.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { fileNameKey, parseJupyterFileName } from '../src/lib/jupyterFileName.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let passed = 0
const test = (name, fn) => {
  try {
    fn()
    passed++
  } catch (e) {
    console.error(`FAIL ${name}\n${e.stack ?? e.message}`)
    process.exitCode = 1
  }
}

const UUID = '0b8d6a52-1c4e-4d1a-9f3b-7a2c5e8d9f01'
const accepted = [
  ['agent_loop', 'agent_loop.ipynb'],
  ['agent_loop.ipynb', 'agent_loop.ipynb'],
  ['  agent_loop  ', 'agent_loop.ipynb'],
  ['Agent Loop 2', 'Agent Loop 2.ipynb'],
  ['a.b-c_d', 'a.b-c_d.ipynb'],
  ['_private', '_private.ipynb'],
  ['AGENT.IPYNB', 'AGENT.ipynb'],
  ['Notes.Ipynb', 'Notes.ipynb'],
  ['x'.repeat(100 - 6), 'x'.repeat(94) + '.ipynb'],
  ['9lives', '9lives.ipynb'],
]
test('accepted names are normalised', () => {
  for (const [input, name] of accepted) assert.deepEqual(parseJupyterFileName(input), { ok: true, name }, input)
})
test('empty or blank means the automatic name', () => {
  for (const input of ['', '   ', '\t\n']) assert.deepEqual(parseJupyterFileName(input), { ok: true, name: null })
})

const refused = [
  '.ipynb',
  ' .ipynb',
  '.hidden',
  'a/b',
  'a\\b',
  '..',
  'a..b',
  '../x',
  '-x',
  'a .ipynb',
  'a..ipynb',
  'a.',
  'a. .ipynb',
  'café',
  'naïve.ipynb',
  '日本語',
  'a\u0000b',
  'a\nb',
  'a\tb',
  'a\u007fb',
  'x'.repeat(95),
  'x'.repeat(95) + '.ipynb',
  `x__${UUID}`,
  `x__${UUID}.ipynb`,
  `X__${UUID.toUpperCase()}`,
  'a:b',
  'a*b',
  'C:x',
]
test('refused names', () => {
  for (const input of refused) {
    const r = parseJupyterFileName(input)
    assert.equal(r.ok, false, JSON.stringify(input))
    assert.equal(typeof r.reason, 'string')
    assert.ok(r.reason.length > 0)
  }
})
test('non-strings are refused', () => {
  for (const input of [undefined, null, 0, 7, true, {}, [], ['a'], () => 'a']) {
    assert.equal(parseJupyterFileName(input).ok, false)
  }
})
test('no reason ever contains the input', () => {
  const inputs = [...refused, ...accepted.map(([i]) => i), 'secret-token', 'zzz/yyy', 'a'.repeat(300), `y__${UUID}`]
  for (const input of inputs) {
    const r = parseJupyterFileName(input)
    if (r.ok) continue
    const trimmed = input.trim()
    if (trimmed.length >= 2) assert.ok(!r.reason.includes(trimmed), JSON.stringify(input))
    assert.ok(!r.reason.includes(input) || input === '', JSON.stringify(input))
  }
})
test('a normalised name parses to itself', () => {
  for (const [, name] of accepted) assert.deepEqual(parseJupyterFileName(name), { ok: true, name })
})
test('uniqueness key ignores case', () => {
  assert.equal(fileNameKey('Agent.ipynb'), fileNameKey('agent.IPYNB'))
})
test('the function mirror is byte for byte identical', () => {
  const a = readFileSync(path.join(root, 'src/lib/jupyterFileName.ts'))
  const b = readFileSync(path.join(root, 'functions/src/jupyterFileName.ts'))
  assert.ok(a.equals(b), 'src/lib/jupyterFileName.ts and functions/src/jupyterFileName.ts differ')
})

console.log(`check-jupyter-file-name: ${passed} passed`)
