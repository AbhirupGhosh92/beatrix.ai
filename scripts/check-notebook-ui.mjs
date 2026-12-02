// Contract check for the notebook editor (OpenSpec change notebook-creation): the pure reducer and
// save payload, and a server render of the presentational editor body, with no module registered (no run,
// interrupt, restart or kernel control or text) and with a test-only module (the slot appears). Run:
//   node --experimental-strip-types --no-warnings scripts/check-notebook-ui.mjs
import { register } from 'node:module'
import { pathToFileURL } from 'node:url'

const hooks = `
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
const ts = createRequire(${JSON.stringify(pathToFileURL(process.cwd() + '/').href)})('typescript')
export async function load(url, context, nextLoad) {
  if (url.endsWith('.tsx')) {
    const source = readFileSync(fileURLToPath(url), 'utf8')
    const out = ts.transpileModule(source, {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    })
    return { format: 'module', source: out.outputText, shortCircuit: true }
  }
  return nextLoad(url, context)
}
`
register('data:text/javascript,' + encodeURIComponent(hooks), pathToFileURL('./'))

const { createElement } = await import('react')
const { renderToStaticMarkup } = await import('react-dom/server')
const S = await import('../src/lib/notebookEditorState.ts')
const M = await import('../src/lib/notebookModules.ts')
const { default: Body } = await import('../src/components/notebooks/NotebookEditorBody.tsx')
const { NB_CELL_ID } = await import('../src/lib/nbformat.ts')

let failures = 0
function check(name, ok, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${detail}`}`)
  if (!ok) failures++
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)

const out1 = { output_type: 'stream', name: 'stdout', text: 'hi\n' }
const stored = {
  id: 'n1',
  title: 'T',
  description: 'D',
  status: 'draft',
  cellCount: 3,
  version: 4,
  createdAt: '',
  updatedAt: '',
  publishedAt: null,
  notebook: {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {},
    cells: [
      { cell_type: 'markdown', id: 'a', metadata: {}, source: 'text' },
      { cell_type: 'code', id: 'b', metadata: {}, source: 'print(1)', execution_count: 3, outputs: [out1] },
      { cell_type: 'code', id: 'c', metadata: {}, source: 'x', execution_count: null, outputs: [] },
    ],
  },
}
const run = (s, ...actions) => actions.reduce(S.editorReducer, s)
const ids = (s) => s.doc.cells.map((c) => c.id).join(',')
const start = S.initialState(stored)

check('loads cells in order with outputs and count', ids(start) === 'a,b,c' && start.doc.cells[1].outputs.length === 1 && start.doc.cells[1].executionCount === 3)
check('clean after load', !S.isDirty(start))
check('newCellId matches the id pattern and is unique', NB_CELL_ID.test(S.newCellId()) && S.newCellId() !== S.newCellId())

let s = run(start, { type: 'addCell', position: 0, cellType: 'markdown', id: 'n-top' })
check('add above first', ids(s) === 'n-top,a,b,c' && s.doc.cells[0].source === '' && S.isDirty(s))
s = run(start, { type: 'addCell', position: 3, cellType: 'code', id: 'n-end' })
check('add below last', ids(s) === 'a,b,c,n-end' && s.doc.cells[3].cell_type === 'code')
s = run(start, { type: 'addCell', position: 2, cellType: 'code', id: 'n-mid' })
check('add in the middle', ids(s) === 'a,b,n-mid,c')
check('add with a taken id is ignored', run(start, { type: 'addCell', position: 0, cellType: 'code', id: 'a' }) === start)

s = run(start, { type: 'moveCell', cellId: 'c', direction: 'up' })
check('move up', ids(s) === 'a,c,b')
s = run(start, { type: 'moveCell', cellId: 'a', direction: 'down' })
check('move down', ids(s) === 'b,a,c')
check(
  'move first up / last down is a no-op',
  run(start, { type: 'moveCell', cellId: 'a', direction: 'up' }) === start && run(start, { type: 'moveCell', cellId: 'c', direction: 'down' }) === start,
)

s = run(start, { type: 'deleteCell', cellId: 'b' })
check('delete', ids(s) === 'a,c' && S.isDirty(s))
s = run(start, { type: 'updateSource', cellId: 'a', source: 'new' })
check('update source changes only that cell', s.doc.cells[0].source === 'new' && s.doc.cells[1] === start.doc.cells[1] && S.isDirty(s))
check('restoring the source is clean again', !S.isDirty(run(s, { type: 'updateSource', cellId: 'a', source: 'text' })))

s = run(start, { type: 'duplicateCell', cellId: 'b', id: 'b2' })
check(
  'duplicate: new id after the original, same source, no outputs, none to send',
  ids(s) === 'a,b,b2,c' &&
    s.doc.cells[2].source === 'print(1)' &&
    s.doc.cells[2].outputs.length === 0 &&
    s.doc.cells[2].outputsChanged === false &&
    s.doc.cells[2].executionCount === null,
)
check('duplicate keeps the original outputs', s.doc.cells[1].outputs.length === 1)

s = run(start, { type: 'clearOutputs', cellId: 'b' })
check('clear outputs empties and marks changed', s.doc.cells[1].outputs.length === 0 && s.doc.cells[1].outputsChanged && S.isDirty(s))
s = run(start, { type: 'setOutputs', cellId: 'c', outputs: [out1], executionCount: 7 })
check('setOutputs sets outputs and count and marks changed', s.doc.cells[2].outputs.length === 1 && s.doc.cells[2].executionCount === 7 && s.doc.cells[2].outputsChanged)
check('setOutputs on a text cell is ignored', run(start, { type: 'setOutputs', cellId: 'a', outputs: [out1], executionCount: 1 }).doc.cells[0].outputs.length === 0)

const plain = S.toSavePayload(run(start, { type: 'updateSource', cellId: 'a', source: ' x ' }), 4)
check('payload: no outputs for untouched cells', plain.cells.every((c) => !('outputs' in c)) && plain.version === 4 && plain.cells[0].source === ' x ')
check(
  'payload: ids, types and order',
  eq(
    plain.cells.map((c) => [c.id, c.cell_type]),
    [
      ['a', 'markdown'],
      ['b', 'code'],
      ['c', 'code'],
    ],
  ),
)
const cleared = S.toSavePayload(run(start, { type: 'clearOutputs', cellId: 'b' }), 4)
check(
  'payload: cleared cell sends [] only for it',
  eq(cleared.cells[1].outputs, []) && cleared.cells[1].execution_count === null && !('outputs' in cleared.cells[0]) && !('outputs' in cleared.cells[2]),
)
const written = S.toSavePayload(run(start, { type: 'setOutputs', cellId: 'c', outputs: [out1], executionCount: 7 }), 4)
check('payload: set outputs sent with the count', written.cells[2].outputs.length === 1 && written.cells[2].execution_count === 7)
const meta = S.toSavePayload(run(start, { type: 'setMeta', title: '  New ', description: ' d ' }), 4, false)
check('payload: metadata-only has no cells and trims', !('cells' in meta) && meta.title === 'New' && meta.description === 'd')

const savedStored = { ...stored, version: 5, notebook: { ...stored.notebook, cells: stored.notebook.cells.map((c) => (c.id === 'b' ? { ...c, outputs: [], execution_count: null } : c)) } }
const saved = run(start, { type: 'clearOutputs', cellId: 'b' }, { type: 'markSaved', stored: savedStored })
check('markSaved merges the stored notebook and is clean', !S.isDirty(saved) && saved.doc.cells[1].outputs.length === 0 && !saved.doc.cells[1].outputsChanged)
const legacy = S.initialState({ ...stored, notebook: undefined, legacy: true })
check(
  'metadata-only markSaved keeps the cells and is clean',
  !S.isDirty(run(legacy, { type: 'setMeta', title: 'x', description: '' }, { type: 'markSaved', stored: { ...stored, title: 'x', description: '', notebook: undefined } })),
)

check('registry is empty by default', M.getNotebookModules().length === 0)

const config = { maxTitleLength: 100, maxDescriptionLength: 200, maxCellsPerNotebook: 50, maxCellSourceLength: 5000 }
const render = (doc = start.doc, showCells = true) => renderToStaticMarkup(createElement(Body, { notebookId: 'n1', doc, config, showCells, disabled: false, dispatch: () => {} }))
const FORBIDDEN = /\brun\b|interrupt|restart|kernel/i

let html = render()
check(
  'body renders cells, counters and outputs',
  html.includes('Code cell 2') && html.includes('Text cell 1') && html.includes('3 / 50') && html.includes('hi') && html.includes('Clear outputs'),
)
check('no run, interrupt, restart or kernel control or text without a module', !FORBIDDEN.test(html), (html.match(FORBIDDEN) ?? [''])[0])
check('no module slot without a module', !html.includes('notebook-module-slot'))
check('legacy view shows no cell editor', !render(legacy.doc, false).includes('Notebook cells'))

M.registerNotebookModule({
  id: 'test-module',
  cellActions: (ctx) => createElement('button', { type: 'button', 'data-test': ctx.cell.id }, 'Test cell action'),
  notebookActions: (ctx) => createElement('span', null, `Test notebook action ${ctx.notebookId}`),
})
html = render()
check('module cell slot appears on every cell', (html.match(/Test cell action/g) ?? []).length === 3 && html.includes('data-module="test-module"'))
check('module notebook slot appears', html.includes('Test notebook action n1'))
M.__resetNotebookModulesForTest()
check('registry can be reset', !render().includes('Test cell action'))

if (failures) {
  console.error(`\n${failures} check(s) failed`)
  process.exit(1)
}
console.log('\nAll notebook UI checks passed')
