// Checks the JupyterLab hand-off UI without a browser: the pure sync decision matrix and a server render
// of the presentational panel for each state. Run:
//   node --experimental-strip-types --no-warnings scripts/check-notebook-jupyter-ui.mjs
// A small loader hook turns .tsx files into JS with the TypeScript compiler (a dev dependency).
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
const { decideSync } = await import('../src/lib/jupyterSyncDecision.ts')
const { JupyterPanelView } = await import('../src/components/notebooks/JupyterPanel.tsx')

let failures = 0
function check(name, ok, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${detail}`}`)
  if (!ok) failures++
}

// 1. decideSync matrix.
const base = { running: true, exists: true, changed: true, lastModified: 'm2', lastSynced: 'm1', siteVersion: 3, lastSyncedVersion: 3 }
const cases = [
  ['not running', { running: false }, 'not-running'],
  ['no local file', { exists: false }, 'idle'],
  ['unchanged', { changed: false }, 'idle'],
  ['changed, site unmoved: pull', {}, 'pull'],
  ['changed, site moved: conflict', { siteVersion: 4 }, 'conflict'],
  ['already synced modification', { lastModified: 'm1' }, 'idle'],
  ['nothing recorded: no baseline', { lastSynced: null, lastSyncedVersion: null }, 'idle'],
  ['rejected file is not retried', { rejectedModified: 'm2' }, 'idle'],
  ['a newer file after a rejection is tried', { rejectedModified: 'm1' }, 'pull'],
  ['rejected and site moved: still no retry', { rejectedModified: 'm2', siteVersion: 4 }, 'idle'],
]
for (const [name, patch, want] of cases) {
  const got = decideSync({ ...base, ...patch })
  check(`decideSync: ${name}`, got === want, `got ${got}, want ${want}`)
}

// 2. Panel states (the hook-driven wrapper renders nothing unless the status says available, so it is
//    covered by the build; the presentational view is rendered here).
const noop = () => {}
const render = (state, opening = false) =>
  renderToStaticMarkup(createElement(JupyterPanelView, { state, opening, onOpen: noop, onSyncNow: noop, onUseJupyter: noop, onOverwrite: noop }))

const notRunning = render({ kind: 'not-running' })
check('not running shows the start instruction', notRunning.includes('npm run jupyterlab') && notRunning.includes('not running'))
check('not running disables Open and Sync now', (notRunning.match(/disabled=""/g) ?? []).length === 2)

const ready = render({ kind: 'ready' })
check('ready: Open in JupyterLab enabled', ready.includes('Open in JupyterLab') && !ready.includes('disabled'))

const syncing = render({ kind: 'syncing' })
check('syncing text', syncing.includes('syncing...'))

const synced = render({ kind: 'synced', at: '2026-01-02T03:04:05Z' })
check('synced shows a time', /Synced \d/.test(synced))

const rejected = render({ kind: 'rejected', message: 'Notebook has too many cells.' })
check('rejected shows the message and that the site was kept', rejected.includes('Rejected: Notebook has too many cells.') && rejected.includes('site content was kept'))

const conflict = render({ kind: 'conflict' })
check('conflict has both buttons', conflict.includes('Use JupyterLab&#x27;s version') && conflict.includes('Overwrite JupyterLab with the site version'))
check('other states have no conflict buttons', !ready.includes('Overwrite') && !rejected.includes('Overwrite'))
check('no script or raw html in any state', ![notRunning, ready, syncing, synced, rejected, conflict].some((html) => /<script|javascript:/i.test(html)))

process.exit(failures ? 1 : 0)
