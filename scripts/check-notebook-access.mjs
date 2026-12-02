// Access matrix for notebooks: roles x permissions and route policy. Run:
// node --experimental-strip-types --no-warnings scripts/check-notebook-access.mjs
import assert from 'node:assert/strict'
import { can, requiredPermission, isNotebookRoute, isPublicPath } from '../src/lib/access.ts'

const write = { reader: false, 'user-base': false, 'user-advanced': false, admin: true, 'notebook-creator': true }
for (const [role, expected] of Object.entries(write)) {
  assert.equal(can(role, 'notebook:write'), expected, `${role} notebook:write`)
  assert.equal(can(role, 'site:view'), true, `${role} site:view`)
}
for (const p of ['features:basic', 'features:advanced', 'cms:write', 'blog:write']) {
  assert.equal(can('notebook-creator', p), false, `notebook-creator must not hold ${p}`)
}
assert.equal(can(null, 'notebook:write'), false)
for (const path of ['/notebooks', '/notebooks/x', '/api/notebooks', '/api/notebooks/x/run']) {
  assert.equal(requiredPermission(path), 'notebook:write', path)
  assert.equal(isNotebookRoute(path), true, path)
}
for (const path of ['/notebook', '/notebook/abc', '/api/notebook/headers']) {
  assert.equal(requiredPermission(path), null, path)
  assert.equal(isNotebookRoute(path), false, path)
}
for (const path of ['/notebook/a/b', '/api/notebook/x', '/api/notebook']) {
  assert.equal(isPublicPath(path), false, `${path} must not be public`)
}
console.log('notebook access checks passed')
