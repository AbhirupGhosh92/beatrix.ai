#!/usr/bin/env node
// Contract check for the owner-entered JupyterLab address (OpenSpec change `jupyterlab-endpoint`, design D2):
// the parser matrix, the "no reason ever echoes the input or the token" property, the own-port guard and the
// browser store over a fake localStorage. Pure: no server, no browser, no network.
// Run: node --experimental-strip-types --no-warnings scripts/check-jupyter-address.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const addr = await import(path.join(root, 'src/lib/jupyterAddress.ts'))
const { parseJupyterAddress: parse, endpointFromParts, pointsAtOwnSite } = addr

let passed = 0
const ok = (name) => {
  passed++
  console.log(`ok - ${name}`)
}
const T = 'abcDEF0123-_.~xyz'

// ---- accepted -------------------------------------------------------------------------------------
{
  const accepted = [
    [`http://localhost:9000/lab?token=${T}`, 'http://localhost:9000'],
    [`http://127.0.0.1:8888/lab/tree/a.ipynb?token=${T}`, 'http://127.0.0.1:8888'],
    [`http://[::1]:9000/jupyter/lab?token=${T}`, 'http://[::1]:9000/jupyter'],
    [`http://localhost:9000/?token=${T}`, 'http://localhost:9000'],
    [`http://localhost:9000?token=${T}`, 'http://localhost:9000'],
    [`http://localhost:9000/lab/?token=${T}`, 'http://localhost:9000'],
    [`http://localhost:9000/a/b-c/lab/tree/x?token=${T}`, 'http://localhost:9000/a/b-c'],
    [`http://localhost:9000/proxy/9000/tree?token=${T}`, 'http://localhost:9000/proxy/9000'],
    [`http://localhost:9000/jupyter/?token=${T}`, 'http://localhost:9000/jupyter'],
    [`http://localhost:9000/jupyter?token=${T}`, 'http://localhost:9000/jupyter'],
    [`http://localhost:9000/lab?token=${T}#/some/fragment`, 'http://localhost:9000'],
    [`http://localhost:9000/lab?x=1&token=${T}&y=2`, 'http://localhost:9000'],
    [`  http://localhost:9000/lab?token=${T}  `, 'http://localhost:9000'],
    [`HTTP://LOCALHOST:9000/notebooks/a.ipynb?token=${T}`, 'http://localhost:9000'],
    [`https://localhost:9443/lab?token=${T}`, 'https://localhost:9443'],
    [`http://localhost/lab?token=${T}`, 'http://localhost'],
    [`http://localhost:9000/voila?token=${T}`, 'http://localhost:9000'],
    // the owner's real base path (underscores), in every shape a pasted URL can have
    [`http://localhost:9000/agentic_ai_practice/lab?token=${T}`, 'http://localhost:9000/agentic_ai_practice'],
    [`http://localhost:9000/agentic_ai_practice/?token=${T}`, 'http://localhost:9000/agentic_ai_practice'],
    [`http://localhost:9000/agentic_ai_practice?token=${T}`, 'http://localhost:9000/agentic_ai_practice'],
    [`http://localhost:9000/agentic_ai_practice/lab/tree/a.ipynb?token=${T}`, 'http://localhost:9000/agentic_ai_practice'],
    [`http://localhost:9000/agentic_ai_practice/tree/sub/dir?token=${T}`, 'http://localhost:9000/agentic_ai_practice'],
    [`http://localhost:9000/agentic_ai_practice/notebooks/x.ipynb?token=${T}`, 'http://localhost:9000/agentic_ai_practice'],
    [`http://localhost:9000/agentic_ai_practice//lab?token=${T}`, 'http://localhost:9000/agentic_ai_practice'],
    [`http://localhost:9000/agentic_ai_practice//?token=${T}`, 'http://localhost:9000/agentic_ai_practice'],
    [`http://localhost:09000/doc/tree/x?token=${T}`, 'http://localhost:9000'],
  ]
  for (const [input, base] of accepted) {
    const r = parse(input)
    assert.equal(r.ok, true, input)
    assert.equal(r.base, base, input)
    assert.equal(r.token, T, input)
    assert.ok(!JSON.stringify(r).includes('#'), 'fragment leaked')
    assert.ok(!r.base.includes('?') && !r.base.includes('token'), 'query leaked into base')
  }
  ok('accepted forms and base-path reduction')
}

// ---- refused --------------------------------------------------------------------------------------
const refused = [
  `http://example.com:9000/lab?token=${T}`,
  `http://localhost.evil.com:9000/lab?token=${T}`,
  `http://127.0.0.1.evil.com:9000/lab?token=${T}`,
  `http://evil.com/localhost/lab?token=${T}`,
  `http://localhost@evil.com:9000/lab?token=${T}`,
  `http://user@localhost:9000/lab?token=${T}`,
  `http://user:pw@localhost:9000/lab?token=${T}`,
  `http://:pw@localhost:9000/lab?token=${T}`,
  `http://evil.com@localhost:9000/lab?token=${T}`,
  `ftp://localhost:9000/lab?token=${T}`,
  `javascript:alert(1)//localhost:9000/lab?token=${T}`,
  `file:///etc/passwd?token=${T}`,
  `//localhost:9000/lab?token=${T}`,
  `localhost:9000/lab?token=${T}`,
  `http://2130706433:9000/lab?token=${T}`,
  `http://0x7f000001:9000/lab?token=${T}`,
  `http://0x7f.0.0.1:9000/lab?token=${T}`,
  `http://017700000001:9000/lab?token=${T}`,
  `http://0177.0.0.1:9000/lab?token=${T}`,
  `http://127.1:9000/lab?token=${T}`,
  `http://127.0.0.2:9000/lab?token=${T}`,
  `http://0.0.0.0:9000/lab?token=${T}`,
  `http://[::]:9000/lab?token=${T}`,
  `http://[::ffff:127.0.0.1]:9000/lab?token=${T}`,
  `http://localhost.:9000/lab?token=${T}`,
  `http://localhost:0/lab?token=${T}`,
  `http://localhost:65536/lab?token=${T}`,
  `http://localhost:99999/lab?token=${T}`,
  `http://localhost:abc/lab?token=${T}`,
  `http://localhost:/lab?token=${T}`,
  'http://localhost:9000/lab',
  'http://localhost:9000/lab?token=',
  'http://localhost:9000/lab?other=1',
  'http://localhost:9000/lab?token=short',
  `http://localhost:9000/lab?token=${'a'.repeat(7)}`,
  `http://localhost:9000/lab?token=${'a'.repeat(257)}`,
  'http://localhost:9000/lab?token=abc%20defghijk',
  'http://localhost:9000/lab?token=abc$defghijk',
  'http://localhost:9000/lab?token=abcdefgh!',
  `http://localhost:9000/lab?token=${T}&token=${T}`,
  `http://localhost:9000/../lab?token=${T}`,
  `http://localhost:9000/a/../b/lab?token=${T}`,
  `http://localhost:9000/a/./lab?token=${T}`,
  `http://localhost:9000/%2e%2e/lab?token=${T}`,
  `http://localhost:9000/a%2fb/lab?token=${T}`,
  `http://localhost:9000/a%2Fb/lab?token=${T}`,
  `http://localhost:9000/a%5cb/lab?token=${T}`,
  `http://localhost:9000/a\\b/lab?token=${T}`,
  `http://localhost:9000/a//b/lab?token=${T}`,
  `http://localhost:9000/a b/lab?token=${T}`,
  `http://localhost:9000/ü/lab?token=${T}`,
  `http://local\thost:9000/lab?token=${T}`,
  `http://localhost:9000/lab?token=${T}\n`.replace(/\n$/, '\nx'),
  `http://localhost:9000/lab?token=${T}${'x'.repeat(2000)}`,
  `http://localhost:9000/${'a'.repeat(2000)}/lab?token=${T}`,
  '',
  '   ',
  'not a url',
]
{
  for (const input of refused) {
    const r = parse(input)
    assert.equal(r.ok, false, JSON.stringify(input.slice(0, 80)))
  }
  for (const bad of [null, undefined, 5, {}, [], true]) assert.equal(parse(bad).ok, false)
  ok('refused forms (hosts, userinfo, schemes, IP spellings, ports, tokens, paths, length)')
}

// ---- no reason echoes the input or any part of it -------------------------------------------------
{
  const inputs = [
    ...refused,
    `http://localhost:9000/lab?token=SECRETSECRET1234&token=OTHERSECRET5678`,
    `http://evil-host-name.example/secretpath/lab?token=SECRETSECRET1234`,
    `http://secretuser:secretpass@localhost:9000/lab?token=SECRETSECRET1234`,
    `http://localhost:9000/secret%2fpath/lab?token=SECRETSECRET1234`,
    `http://localhost:9000/lab?token=SECRET SECRET1234`,
  ]
  for (const input of inputs) {
    const r = parse(input)
    if (r.ok) continue
    assert.equal(typeof r.reason, 'string')
    assert.ok(r.reason.length > 0 && r.reason.length < 120, r.reason)
    // every reason is one of the fixed strings
    assert.ok(Object.values(addr.ADDRESS_REASONS).includes(r.reason), r.reason)
    for (const f of ['SECRET', 'OTHERSECRET', 'secretpath', 'secretuser', 'secretpass', 'evil', T, 'abcDEF']) {
      assert.ok(!r.reason.includes(f), `reason contains ${f}: ${r.reason}`)
    }
    // the token value of the input never appears either
    const tokenValue = /token=([^&#]+)/.exec(input)?.[1]
    if (tokenValue && tokenValue.length >= 4) assert.ok(!r.reason.includes(tokenValue), r.reason)
  }
  for (const reason of Object.values(addr.ADDRESS_REASONS)) assert.ok(!/token=\w|https?:\/\/\w/.test(reason.replace('http:// or https://', '')), reason)
  ok('reasons are fixed strings and never contain the input or the token')
}

// ---- the same parser for the two headers ---------------------------------------------------------
{
  assert.deepEqual(endpointFromParts('http://localhost:9000', T), { ok: true, base: 'http://localhost:9000', token: T })
  assert.deepEqual(endpointFromParts('http://[::1]:9000/jupyter', T), { ok: true, base: 'http://[::1]:9000/jupyter', token: T })
  for (const [b, t] of [
    ['http://localhost:9000/lab', T], // not a reduced base
    ['http://localhost:9000/', T], // trailing slash is not the canonical base
    ['http://localhost:9000?token=aaaaaaaa', T],
    ['http://localhost:9000#x', T],
    ['http://evil.com', T],
    ['http://localhost:9000', 'short'],
    ['http://localhost:9000', `${T}&token=x`],
    ['http://localhost:9000', 'a b c d e f g h'],
    [5, T],
    ['http://localhost:9000', null],
  ]) {
    const r = endpointFromParts(b, t)
    assert.equal(r.ok, false, `${b} ${t}`)
    assert.ok(Object.values(addr.ADDRESS_REASONS).includes(r.reason))
  }
  ok('endpointFromParts re-validates base and token strictly')
}

// ---- own port ------------------------------------------------------------------------------------
{
  assert.equal(pointsAtOwnSite('http://localhost:3000', 'localhost:3000'), true)
  assert.equal(pointsAtOwnSite('http://127.0.0.1:3000/jupyter', 'localhost:3000'), true)
  assert.equal(pointsAtOwnSite('http://[::1]:3000', '127.0.0.1:3000'), true)
  assert.equal(pointsAtOwnSite('http://localhost:9000', 'localhost:3000'), false)
  assert.equal(pointsAtOwnSite('http://localhost', 'localhost'), true) // both default 80
  assert.equal(pointsAtOwnSite('https://localhost', 'localhost:3000'), false)
  assert.equal(pointsAtOwnSite('http://localhost:9000', null), false)
  ok("the site's own port is detected")
}

// ---- the browser store over a fake localStorage ---------------------------------------------------
{
  const { createEndpointStore, JUPYTER_ENDPOINT_KEY } = await import(path.join(root, 'src/lib/jupyterEndpointStore.ts'))
  const fake = () => {
    const m = new Map()
    return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) }
  }
  const ep = { base: 'http://localhost:9000', token: T }

  const f = fake()
  const s = createEndpointStore(() => f)
  assert.equal(s.get(), null)
  let notified = 0
  const unsub = s.subscribe(() => notified++)
  assert.equal(s.set(ep), true)
  assert.deepEqual(JSON.parse(f.m.get(JUPYTER_ENDPOINT_KEY)), ep)
  assert.deepEqual(s.get(), ep)
  assert.equal(s.get(), s.get(), 'stable snapshot')
  assert.equal(notified, 1)
  // a second store over the same storage (another page load) sees it
  assert.deepEqual(createEndpointStore(() => f).get(), ep)
  s.clear()
  assert.equal(s.get(), null)
  assert.equal(f.m.has(JUPYTER_ENDPOINT_KEY), false)
  assert.equal(notified, 2)
  unsub()
  s.set(ep)
  assert.equal(notified, 2, 'unsubscribed')

  // an invalid endpoint is never stored
  assert.equal(s.set({ base: 'http://evil.com', token: T }), false)
  assert.equal(s.set({ base: 'http://localhost:9000', token: 'x' }), false)

  // blocked storage (getter throws, or every method throws): in-memory fallback
  const blockedGetter = createEndpointStore(() => {
    throw new Error('SecurityError')
  })
  assert.equal(blockedGetter.get(), null)
  assert.equal(blockedGetter.set(ep), true)
  assert.deepEqual(blockedGetter.get(), ep)
  blockedGetter.clear()
  assert.equal(blockedGetter.get(), null)
  const throwing = {
    getItem: () => {
      throw new Error('blocked')
    },
    setItem: () => {
      throw new Error('blocked')
    },
    removeItem: () => {
      throw new Error('blocked')
    },
  }
  const blocked = createEndpointStore(() => throwing)
  assert.equal(blocked.set(ep), true)
  assert.deepEqual(blocked.get(), ep)
  blocked.clear()
  assert.equal(blocked.get(), null)
  const noStorage = createEndpointStore(() => null)
  noStorage.set(ep)
  assert.deepEqual(noStorage.get(), ep)

  // corrupt or hostile stored values are ignored
  for (const raw of ['not json', '{}', '[]', 'null', '"x"', JSON.stringify({ base: 'http://evil.com', token: T }), JSON.stringify({ base: 'http://localhost:9000', token: 'short' }), JSON.stringify({ base: 5, token: T })]) {
    const g = fake()
    g.m.set(JUPYTER_ENDPOINT_KEY, raw)
    assert.equal(createEndpointStore(() => g).get(), null, raw)
  }
  ok('store: set/get/clear, blocked storage falls back to memory, corrupt value ignored')
}

console.log(`\n${passed} groups passed`)
