// Access matrix for static sites: roles x permissions and route policy. Run:
// node --experimental-strip-types --no-warnings scripts/check-sites-access.mjs
import assert from 'node:assert/strict'
import { can, requiredPermission, isSitesRoute, isHostedSitePath, isPublicPath, isNullOriginApiRequest } from '../src/lib/access.ts'

const roles = ['reader', 'user-base', 'user-advanced', 'admin', 'notebook-creator']
const perms = ['site:view', 'features:basic', 'features:advanced', 'cms:write', 'blog:write', 'notebook:write', 'sites:write']
for (const role of roles) console.log(role.padEnd(18), perms.map((p) => `${p}=${can(role, p)}`).join(' '))

const sites = { reader: false, 'user-base': false, 'user-advanced': false, admin: true, 'notebook-creator': true }
for (const [role, expected] of Object.entries(sites)) assert.equal(can(role, 'sites:write'), expected, `${role} sites:write`)
assert.equal(can('notebook-creator', 'features:basic'), false)
assert.equal(can('notebook-creator', 'cms:write'), false)
assert.equal(can(null, 'sites:write'), false)

const TOKEN = 'A'.repeat(43)
const publicPaths = [
  '/sites/all', '/api/site/headers', '/sites/my-site', '/sites/config', '/sites/new', '/sites/abc/f/index.html',
  '/sites/abc/f/a/b/c/d/e/f/g/h.js', `/site-preview/${TOKEN}/index.html`, `/site-preview/${TOKEN}/css/app.css`,
]
for (const path of publicPaths) {
  assert.equal(requiredPermission(path), null, `${path} public`)
  assert.equal(isSitesRoute(path), false, `${path} not a sites route`)
}
for (const path of ['/sites/abc/f/index.html', `/site-preview/${TOKEN}/x.js`]) assert.equal(isHostedSitePath(path), true, path)
for (const path of ['/sites/abc', '/sites/all', '/api/site/headers']) assert.equal(isHostedSitePath(path), false, path)

for (const path of ['/sites', '/api/sites', '/api/sites/x/publish', '/api/sites/headers']) {
  assert.equal(requiredPermission(path), 'sites:write', path)
  assert.equal(isSitesRoute(path), true, path)
}
for (const path of [
  '/sites/a/f/../x', '/sites/abc/f/../x', '/sites/abc/f/./x', '/sites/ab', '/sites/a/b', '/sites/ABC', '/site-preview/short/x',
  `/site-preview/${TOKEN}`, `/site-preview/${TOKEN}/../x`, '/api/site/x', '/api/site', '/api/sites/headers',
  '/sites/abc/f/a%2Fb', '/sites/abc/f/a/b/c/d/e/f/g/h/i', '/sites/abc/f/',
]) {
  assert.equal(isPublicPath(path), false, `${path} must not be public`)
}
assert.equal(isNullOriginApiRequest('/api/resumes', 'null'), true)
assert.equal(isNullOriginApiRequest('/api/sites', 'null'), true)
assert.equal(isNullOriginApiRequest('/api/resumes', 'https://x.test'), false)
assert.equal(isNullOriginApiRequest('/api/resumes', null), false)
assert.equal(isNullOriginApiRequest('/sites/abc/f/x.js', 'null'), false)
assert.equal(isNullOriginApiRequest('/api/site/headers', 'null'), false)
assert.equal(isNullOriginApiRequest('/api/auth/session', 'null'), false)
console.log('sites access checks passed')
