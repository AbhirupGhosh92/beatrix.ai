// Cross-check: every `nb*` action the site's notebook service sends to the `blog` function is a key of
// the function's actions table, and the table is merged into ACTIONS in blog.ts. A rename on one side
// would otherwise show up only as "Unknown action." at runtime. Run:
// node --experimental-strip-types --no-warnings scripts/check-notebook-actions.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const service = readFileSync('src/middleware/notebookService.ts', 'utf8')
const functionSource = readFileSync('functions/src/notebooks.ts', 'utf8')
const blog = readFileSync('functions/src/blog.ts', 'utf8')

const sent = new Set([...service.matchAll(/'(nb[A-Za-z]+)'/g)].map((m) => m[1]))
assert.ok(sent.size >= 8, `the service sends the notebook actions (found ${[...sent].join(', ')})`)

const returned = functionSource.match(/return \{ (nbList[^}]*)\};/)
assert.ok(returned, 'functions/src/notebooks.ts returns its actions table')
const keys = new Set([...returned[1].matchAll(/\b(nb[A-Za-z]+)\b/g)].map((m) => m[1]))
for (const action of sent) assert.ok(keys.has(action), `the function has no action "${action}" that the service sends`)

assert.match(blog, /\.\.\.notebooks\b/, 'blog.ts merges the notebook actions into ACTIONS')
assert.match(blog, /createNotebookActions\(/, 'blog.ts creates the notebook actions')
console.log(`notebook actions agree (${[...sent].sort().join(', ')})`)
