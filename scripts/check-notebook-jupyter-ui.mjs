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

// 4. The file name form (OpenSpec change jupyterlab-file-name, D4 and D5).
const { JupyterFileNameForm } = await import('../src/components/notebooks/JupyterFileNameForm.tsx')
const { parseJupyterFileName, FILE_NAME_REASONS } = await import('../src/lib/jupyterFileName.ts')
const { notebookFileName } = await import('../src/lib/jupyterLocal.ts')
const { renameNotice, rebaselineRecord, readSyncRecord } = await import('../src/lib/jupyterSyncDecision.ts')
const ID = '123e4567-e89b-42d3-a456-426614174000'
const AUTO = notebookFileName('Agent Loop', ID)
const nameForm = (props) =>
  renderToStaticMarkup(
    createElement(JupyterFileNameForm, {
      automaticName: AUTO,
      chosenName: null,
      error: null,
      warning: null,
      busy: false,
      rename: null,
      pushing: false,
      canPush: true,
      onSave: noop,
      onUseAutomatic: noop,
      onPush: noop,
      ...props,
    }),
  )
const nameEmpty = nameForm({})
check('name form empty: label, automatic name as placeholder, Save name', nameEmpty.includes('File name in JupyterLab') && nameEmpty.includes(`placeholder="${AUTO}"`) && nameEmpty.includes('>Save name<'))
check('name form empty: no value, no Use automatic name, no notice', !/\svalue="[^"]/.test(nameEmpty) && !nameEmpty.includes('Use automatic name') && !nameEmpty.includes('Push'))
const nameSet = nameForm({ chosenName: 'agent_loop.ipynb' })
check('name form set: shows the chosen name and offers Use automatic name', nameSet.includes('value="agent_loop.ipynb"') && nameSet.includes('Use automatic name'))
for (const reason of Object.values(FILE_NAME_REASONS)) {
  const html = nameForm({ error: reason })
  check(`refusal shown: ${reason.slice(0, 40)}`, html.includes('role="alert"') && html.includes('aria-invalid="true"') && html.includes(reason.replace(/'/g, '&#x27;')))
}
for (const text of ['a/b', '.hidden', '..', `x__${ID}`, 'é']) {
  const r = parseJupyterFileName(text)
  check(`client parse refuses ${text}`, !r.ok && Object.values(FILE_NAME_REASONS).includes(r.reason))
}
const accepted1 = parseJupyterFileName('agent_loop')
const accepted2 = parseJupyterFileName('agent_loop.ipynb')
check('agent_loop and agent_loop.ipynb both give agent_loop.ipynb', accepted1.ok && accepted2.ok && accepted1.name === 'agent_loop.ipynb' && accepted2.name === 'agent_loop.ipynb')
const used = 'That file name is already used by the notebook "Other notebook".'
const nameUsed = nameForm({ error: used })
check('409 text shown as is', nameUsed.includes('That file name is already used by the notebook &quot;Other notebook&quot;.'))
const notStored = 'The server did not store the file name. The dev function may need to be redeployed.'
const nameWarn = nameForm({ warning: notStored })
check('not-stored warning shown, not as success', nameWarn.includes(notStored) && nameWarn.includes('role="status"') && !nameWarn.includes('role="alert"'))
check('error wins over warning', !nameForm({ error: used, warning: notStored }).includes('did not store'))
const nameRename = nameForm({ rename: { from: 'old_name.ipynb', to: 'new_name.ipynb' } })
check(
  'rename notice names both files, says nothing moved, and has Push',
  nameRename.includes('This notebook is now linked to <code>new_name.ipynb</code>') &&
    nameRename.includes('<code>old_name.ipynb</code> stays in JupyterLab untouched') &&
    nameRename.includes('It is not in JupyterLab under the new name yet.') &&
    nameRename.includes('>Push<'),
)
check('rename Push disabled when JupyterLab is not running', /disabled=""[^>]*>Push</.test(nameForm({ rename: { from: 'a.ipynb', to: 'b.ipynb' }, canPush: false })))
check('busy disables the field and Save name', (nameForm({ busy: true }).match(/disabled=""/g) ?? []).length === 2)

// The panel view shows the effective name next to Open.
const withName = renderToStaticMarkup(createElement(JupyterPanelView, { state: { kind: 'ready' }, opening: false, onOpen: noop, onSyncNow: noop, onUseJupyter: noop, onOverwrite: noop, effectiveName: 'agent_loop.ipynb', fileNameForm: createElement('i', null, 'FORM') }))
check('panel shows the effective name and the file name form', withName.includes('File: <code>agent_loop.ipynb</code>') && withName.includes('FORM'))
check('panel without a name shows no File line', !ready.includes('File:'))

// Rename-notice decision.
const rec = { lastModified: 'm1', version: 3, fileName: 'old.ipynb' }
check('rename notice: no record, no notice', renameNotice(null, 'new.ipynb') === null)
check('rename notice: same name, no notice', renameNotice(rec, 'old.ipynb') === null)
check('rename notice: different name gives a notice', JSON.stringify(renameNotice(rec, 'new.ipynb')) === JSON.stringify({ from: 'old.ipynb', to: 'new.ipynb' }))
check('rename notice: record without a name, no notice', renameNotice({ lastModified: 'm1', version: 3 }, 'new.ipynb') === null)
check('rename notice: no effective name, no notice', renameNotice(rec, null) === null)

// Re-baseline after a metadata save.
const re = rebaselineRecord(rec, 3, 4)
check('rebaseline: in sync follows the new version and keeps the synced name', re && re.version === 4 && re.fileName === 'old.ipynb' && re.lastModified === 'm1')
check('rebaseline: not in sync (record older) changes nothing', rebaselineRecord({ ...rec, version: 2 }, 3, 4) === null)
check('rebaseline: no record changes nothing', rebaselineRecord(null, 3, 4) === null)
check('rebaseline: same version changes nothing', rebaselineRecord(rec, 3, 3) === null)
check('rebaseline makes the next poll no conflict', decideSync({ ...base, siteVersion: 4, lastSyncedVersion: re.version }) === 'pull')
check('without rebaseline the next poll would be a false conflict', decideSync({ ...base, siteVersion: 4, lastSyncedVersion: 3 }) === 'conflict')

// The stored record holds only the name, never a token (read back through a fake storage).
const store = new Map()
globalThis.window = { localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) } }
store.set('notebook-jupyter-sync:x', JSON.stringify({ lastModified: 'm', version: 1, fileName: 'a.ipynb', token: SECRET }))
const readBack = readSyncRecord('x')
check('record read keeps the file name and drops unknown fields', readBack && readBack.fileName === 'a.ipynb' && !JSON.stringify(readBack).includes(SECRET))
store.set('notebook-jupyter-sync:y', JSON.stringify({ lastModified: 'm', version: 1 }))
check('old record without a name still reads', readSyncRecord('y')?.fileName === undefined && readSyncRecord('y')?.version === 1)
delete globalThis.window

check('no token or script in the name form markup', ![nameEmpty, nameSet, nameUsed, nameWarn, nameRename, withName].some((html) => html.includes(SECRET) || /<script|javascript:/i.test(html)))

// The panel stays absent where the hand-off is unavailable: the wrapper returns null unless the status says
// available (read from the source so a change to that guard fails here).
const { readFileSync } = await import('node:fs')
const panelSource = readFileSync('src/components/notebooks/JupyterPanel.tsx', 'utf8')
check('unavailable: the wrapper renders nothing', /if \(!status\.data\?\.available\) return null/.test(panelSource))

process.exit(failures ? 1 : 0)
