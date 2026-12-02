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

// 3. The address form (OpenSpec change jupyterlab-endpoint, D4). The form has no token prop at all; the
//    distinctive fake token is put wherever a caller could leak it (a base, a message built from the parse)
//    and must never reach the HTML.
const { JupyterEndpointForm } = await import('../src/components/notebooks/JupyterEndpointForm.tsx')
const { parseJupyterAddress, ADDRESS_REASONS } = await import('../src/lib/jupyterAddress.ts')
const SECRET = 'tok_SECRET_VALUE_12345'
const renderForm = (props) =>
  renderToStaticMarkup(
    createElement(JupyterEndpointForm, { source: null, running: true, error: null, busy: false, onConnect: async () => false, onForget: noop, ...props }),
  )
const panelWithForm = (state, formProps, enteredBase) =>
  renderToStaticMarkup(
    createElement(JupyterPanelView, {
      state,
      opening: false,
      onOpen: noop,
      onSyncNow: noop,
      onUseJupyter: noop,
      onOverwrite: noop,
      enteredBase,
      form: createElement(JupyterEndpointForm, { source: null, running: true, error: null, busy: false, onConnect: async () => false, onForget: noop, ...formProps }),
    }),
  )

const empty = renderForm({})
check('empty form: password input, placeholder and Connect', /type="password"/.test(empty) && empty.includes('Paste your JupyterLab URL with its token') && empty.includes('>Connect<'))
check('empty form: no source line and no Forget', !empty.includes('Using') && !empty.includes('Forget'))
check('empty form: the input has no value attribute', !/<input[^>]*\svalue=/.test(empty))

// Each failure message: the parser's fixed reasons (early feedback) plus the check route's messages.
const checkMessages = [
  ...Object.values(ADDRESS_REASONS),
  'The JupyterLab address is not valid.',
  'Only a JupyterLab on this computer is allowed.',
  'Cannot reach the JupyterLab at http://localhost:9000.',
  'JupyterLab did not accept the token.',
]
for (const message of checkMessages) {
  const html = renderForm({ error: message })
  check(`error shown: ${message.slice(0, 40)}`, html.includes('role="alert"') && html.includes('aria-invalid="true"'))
  check(`error has no token: ${message.slice(0, 40)}`, !message.includes(SECRET) && !html.includes(SECRET))
}

// The parser's reasons never carry the input, even when the pasted text is rejected after the token.
for (const text of [`http://evil.example/lab?token=${SECRET}`, `ftp://localhost/lab?token=${SECRET}`, `http://localhost:9000/lab?token=${SECRET}\u0001`, `http://localhost@evil.example/?token=${SECRET}`]) {
  const r = parseJupyterAddress(text)
  check(`parse refusal carries no token: ${text.slice(0, 24)}`, !r.ok && !r.reason.includes(SECRET))
}
const accepted = parseJupyterAddress(`http://localhost:9000/lab?token=${SECRET}`)
check('a good address parses to a base without the token', accepted.ok && accepted.base === 'http://localhost:9000' && !accepted.base.includes(SECRET))

const connected = renderForm({ source: 'entered', base: accepted.base })
check('connected: shows only the base and Forget', connected.includes('Using <code>http://localhost:9000</code> (address you entered)') && connected.includes('Forget') && !connected.includes('token='))
check('connected: token absent from the HTML', !connected.includes(SECRET))

const launcher = renderForm({ source: 'launcher', base: 'http://localhost:8888' })
check('launcher source line', launcher.includes('Using the launcher&#x27;s JupyterLab') && !launcher.includes('Forget'))

const enteredDown = renderForm({ source: 'entered', base: 'http://localhost:9000', running: false })
check('entered but down: says so and does not fall back', enteredDown.includes('Cannot reach the JupyterLab you entered') && enteredDown.includes('is not used instead') && enteredDown.includes('Forget'))

const busy = renderForm({ busy: true })
check('busy disables the field and Connect', (busy.match(/disabled=""/g) ?? []).length === 2 && busy.includes('Checking...'))

const panelDown = panelWithForm({ kind: 'not-running' }, { source: 'entered', base: 'http://localhost:9000', running: false }, 'http://localhost:9000')
check('panel with entered-but-down: names the address, not the launcher command', panelDown.includes('No JupyterLab answers at <code>http://localhost:9000</code>') && !panelDown.includes('npm run jupyterlab'))
const panelReady = panelWithForm({ kind: 'ready' }, { source: 'launcher', base: 'http://localhost:8888' })
check('panel hints that JupyterLab may ask to log in', panelReady.includes('does not carry your token') && panelReady.includes('log in'))
check('panel states unchanged with the form: Open enabled when ready', panelReady.includes('Open in JupyterLab') && panelReady.includes('Ready.'))
check('no token or script anywhere in the form markup', ![empty, connected, launcher, enteredDown, busy, panelDown, panelReady].some((html) => html.includes(SECRET) || /<script|javascript:/i.test(html)))

// The panel stays absent where the hand-off is unavailable: the wrapper returns null unless the status says
// available (read from the source so a change to that guard fails here).
const { readFileSync } = await import('node:fs')
const panelSource = readFileSync('src/components/notebooks/JupyterPanel.tsx', 'utf8')
check('unavailable: the wrapper renders nothing', /if \(!status\.data\?\.available\) return null/.test(panelSource))

process.exit(failures ? 1 : 0)
