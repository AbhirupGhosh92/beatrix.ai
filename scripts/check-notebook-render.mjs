// Renders hostile notebooks through NotebookContent (react-dom/server) and asserts the HTML has no
// script, event handler attribute, javascript: link or svg. Run: node --experimental-strip-types scripts/check-notebook-render.mjs
// Node strips types from .ts files; a small loader hook below turns .tsx files into JS with the
// TypeScript compiler (a dev dependency), so no bundler is needed.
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
const { validateNotebook } = await import('../src/lib/notebookDoc.ts')

let failures = 0
function check(name, ok, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${detail}`}`)
  if (!ok) failures++
}

// 1x1 PNG
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const base = { format: 'beatrix-notebook', version: 1, language: 'python' }
const hostile = validateNotebook({
  ...base,
  cells: [
    { id: 't1', type: 'text', source: '<script>alert(1)</script>\n\n[x](javascript:alert(1))\n\n![i](https://example.com/a.png)\n\n<img src=x onerror=alert(1)>' },
    {
      id: 'c1',
      type: 'code',
      source: 'print("<script>alert(2)</script>")',
      executionCount: 1,
      outputs: [
        { type: 'stream', name: 'stdout', text: '<img src=x onerror=alert(1)>' },
        { type: 'result', text: '<svg onload=alert(1)></svg>' },
        { type: 'table', columns: ['<b>a</b>'], rows: [['<script>x</script>']] },
        { type: 'image', mime: 'image/png', dataBase64: PNG },
      ],
    },
  ],
})

const html = renderToStaticMarkup(createElement(NotebookContent, { notebook: hostile, showRunInfo: true }))
check('no <script element', !/<script/i.test(html))
check('no onerror attribute', !/<[^>]*\sonerror\s*=/i.test(html))
check('no onload attribute', !/<[^>]*\sonload\s*=/i.test(html))
check('no javascript: href', !/href="\s*javascript:/i.test(html))
check('no <svg element', !/<svg/i.test(html))
check('no <img from text cells (only the png output)', (html.match(/<img/g) ?? []).length === 1)
check('text is shown literally', html.includes('&lt;script&gt;alert(2)&lt;/script&gt;'))
check('png output rendered as data URL', html.includes('src="data:image/png;base64,'))

// SVG output is refused by the validator and never reaches the renderer.
let refused = false
try {
  validateNotebook({
    ...base,
    cells: [{ id: 'c', type: 'code', source: '', executionCount: null, outputs: [{ type: 'image', mime: 'image/svg+xml', dataBase64: 'PHN2Zz48L3N2Zz4=' }] }],
  })
} catch {
  refused = true
}
check('svg image output is refused by the validator', refused)

// Defence in depth: a mime/bytes mismatch or svg mime that bypassed the validator renders nothing.
const forged = { ...base, cells: [{ id: 'c', type: 'code', source: '', executionCount: null, outputs: [
  { type: 'image', mime: 'image/svg+xml', dataBase64: 'PHN2Zz48L3N2Zz4=' },
  { type: 'image', mime: 'image/png', dataBase64: 'PHN2Zz48L3N2Zz4=' },
] }] }
const forgedHtml = renderToStaticMarkup(createElement(NotebookContent, { notebook: forged }))
check('forged image outputs render nothing', !/<img/i.test(forgedHtml) && !/<svg/i.test(forgedHtml))

if (failures) {
  console.error(`${failures} check(s) failed`)
  process.exit(1)
}
console.log('notebook render checks passed')
