// Regenerates the auto-managed README sections (npm scripts, source tree).
// Usage: node scripts/update-readme.mjs   (run automatically by .githooks/pre-push)
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

const README = 'README.md'
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))

const scriptsTable = [
  '| Command | Runs |',
  '| --- | --- |',
  ...Object.entries(pkg.scripts).map(([k, v]) => `| \`npm run ${k}\` | \`${v}\` |`),
].join('\n')

// Names git ignores (local-only files such as profile.json) stay out of the tree.
function ignored(path) {
  try {
    execFileSync('git', ['check-ignore', '-q', path], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

function tree(dir, prefix = '') {
  const entries = readdirSync(dir)
    .filter((n) => !n.startsWith('.') && !ignored(join(dir, n)))
    .sort((a, b) => Number(statSync(join(dir, a)).isDirectory()) - Number(statSync(join(dir, b)).isDirectory()) || a.localeCompare(b))
  return entries.flatMap((name, i) => {
    const last = i === entries.length - 1
    const isDir = statSync(join(dir, name)).isDirectory()
    const line = `${prefix}${last ? '└── ' : '├── '}${name}${isDir ? '/' : ''}`
    return isDir ? [line, ...tree(join(dir, name), prefix + (last ? '    ' : '│   '))] : [line]
  })
}
const structure = '```text\nsrc/\n' + tree('src').join('\n') + '\n```'

let text = readFileSync(README, 'utf8')
const replace = (name, body) => {
  const re = new RegExp(`(<!-- ${name}:start -->)[\\s\\S]*?(<!-- ${name}:end -->)`)
  if (!re.test(text)) throw new Error(`Missing markers for ${name} in ${README}`)
  text = text.replace(re, `$1\n${body}\n$2`)
}
replace('scripts', scriptsTable)
replace('structure', structure)
writeFileSync(README, text)
