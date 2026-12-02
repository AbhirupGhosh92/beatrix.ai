// Renders hostile nbformat notebooks through NotebookContent (react-dom/server) and asserts the HTML has
// no script, event handler attribute, javascript: link or svg. Run:
//   node --experimental-strip-types --no-warnings scripts/check-notebook-render.mjs
// Node strips types from .ts files; a small loader hook below turns .tsx files into JS with the
// TypeScript compiler (a dev dependency), so no bundler is needed.
import { readFileSync } from 'node:fs'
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
const { default: NotebookContent } = await import('../src/components/notebooks/NotebookContent.tsx')
const { sanitizeNotebook, DEFAULT_NB_LIMITS } = await import('../src/lib/nbformat.ts')

let failures = 0
function check(name, ok, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${detail}`}`)
  if (!ok) failures++
}
const render = (notebook, props = {}) => renderToStaticMarkup(createElement(NotebookContent, { notebook, ...props }))

// 1x1 PNG
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const meta = { kernelspec: { name: 'python3', display_name: 'Python 3', language: 'python' } }
const code = (id, outputs, source = 'x') => ({ cell_type: 'code', id, metadata: {}, source, execution_count: 1, outputs })

// 1. Hostile content stored as real text.
const hostile = {
  nbformat: 4,
  nbformat_minor: 5,
  metadata: meta,
  cells: [
    {
      cell_type: 'markdown',
      id: 't1',
      metadata: {},
      source:
        '<script>alert(1)</script>\n\n[x](javascript:alert(1))\n\n![i](https://example.com/a.png)\n\n<img src=x onerror=alert(1)>\n\n[ok](https://example.com)',
    },
    { cell_type: 'raw', id: 'r1', metadata: {}, source: '<svg onload=alert(1)></svg><script>alert(5)</script>' },
    code(
      'c1',
      [
        { output_type: 'stream', name: 'stdout', text: '<img src=x onerror=alert(1)>' },
        { output_type: 'execute_result', data: { 'text/plain': '<svg onload=alert(1)></svg>' }, metadata: {}, execution_count: 1 },
        { output_type: 'error', ename: '<b>E</b>', evalue: '<script>x</script>', traceback: ['<script>t</script>'] },
        { output_type: 'display_data', data: { 'image/png': PNG }, metadata: {} },
      ],
      'print("<script>alert(2)</script>")',
    ),
  ],
}
const html = render(hostile, { showRunInfo: true })
check('no <script element', !/<script/i.test(html))
check('no onerror attribute', !/<[^>]*\sonerror\s*=/i.test(html))
check('no onload attribute', !/<[^>]*\sonload\s*=/i.test(html))
check('no javascript: href', !/href="\s*javascript:/i.test(html))
check('no <svg element', !/<svg/i.test(html))
check('no <b> element from text', !/<b>/i.test(html))
check('only the png output is an <img>', (html.match(/<img/g) ?? []).length === 1)
check('text is shown literally', html.includes('&lt;script&gt;alert(2)&lt;/script&gt;') && html.includes('&lt;svg onload=alert(1)&gt;'))
check('the safe link is kept with rel', /<a href="https:\/\/example.com"[^>]*rel="noopener noreferrer nofollow"/.test(html))
check('png output rendered as data URL', html.includes('src="data:image/png;base64,' + PNG + '"'))
check('kernel name shown', html.includes('Python 3'))
check('execution count shown with showRunInfo', html.includes('In [1]'))

// 2. A forged mime or wrong bytes that bypassed the sanitiser renders nothing (defence in depth).
const forged = {
  nbformat: 4,
  nbformat_minor: 5,
  metadata: {},
  cells: [
    code('c', [
      { output_type: 'display_data', data: { 'image/svg+xml': 'PHN2Zz48L3N2Zz4=' }, metadata: {} },
      { output_type: 'display_data', data: { 'image/png': 'PHN2Zz48L3N2Zz4=' }, metadata: {} },
      { output_type: 'display_data', data: { 'image/png': 'a" onerror="alert(1)' }, metadata: {} },
      { output_type: 'display_data', data: { 'text/html': '<script>alert(1)</script>' }, metadata: {} },
      { output_type: 'who_knows', text: 'x' },
    ]),
  ],
}
const forgedHtml = render(forged)
check('forged image outputs render nothing', !/<img/i.test(forgedHtml) && !/<svg/i.test(forgedHtml))
check('unknown mime and output types render nothing', !forgedHtml.includes('alert') && !/<script/i.test(forgedHtml))

// 3. Notices are visually distinct.
const noticeHtml = render({
  nbformat: 4,
  nbformat_minor: 5,
  metadata: {},
  cells: [
    code('n', [
      { output_type: 'display_data', data: { 'text/plain': '[output removed: text/html]' }, metadata: { beatrix: { notice: true } } },
      { output_type: 'display_data', data: { 'text/plain': 'plain result' }, metadata: {} },
    ]),
  ],
})
check(
  'notice output has the notice class, a plain output does not',
  /class="notebook-output notebook-notice"[^>]*>\[output removed: text\/html\]/.test(noticeHtml) &&
    /<pre class="notebook-output notebook-result">plain result/.test(noticeHtml),
)

// 4. The real fixture, sanitised then rendered.
const fixture = JSON.parse(readFileSync(new URL('./fixtures/notebooks/jupyterlab.ipynb', import.meta.url), 'utf8'))
const { notebook } = sanitizeNotebook(fixture, DEFAULT_NB_LIMITS)
const labHtml = render(notebook)
check(
  'fixture: no script, handlers, svg or javascript: links',
  !/<script/i.test(labHtml) && !/<[^>]*\son(error|load|click)\s*=/i.test(labHtml) && !/<svg/i.test(labHtml) && !/href="\s*javascript:/i.test(labHtml),
)
check('fixture: exactly one image (the matplotlib png)', (labHtml.match(/<img/g) ?? []).length === 1 && labHtml.includes('src="data:image/png;base64,'))
check(
  'fixture: removed outputs show notices',
  labHtml.includes('[output removed: image/svg+xml]') && labHtml.includes('[output removed: text/html]') && labHtml.includes('[output removed: application/javascript]'),
)
check('fixture: traceback is plain text without escape codes', labHtml.includes('ZeroDivisionError') && !labHtml.includes('\u001b'))
check('fixture: table shown as its plain text', labHtml.includes('0  1  x'))

if (failures) {
  console.error(`${failures} check(s) failed`)
  process.exit(1)
}
console.log('notebook render checks passed')
