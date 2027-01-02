'use strict'

const fs = require('fs')
const path = require('path')
const { createHash } = require('crypto')
const root = path.resolve(__dirname, '..')
const file = 'bundle-manifest.json'
const required = ['SKILL.md', 'bin/quescha-bot.js', 'src/cli.js', 'src/workspace.js', 'src/review.js',
  'checks/dryrun.js', 'checks/workflow-coverage.js', 'checks/run-budget.js', 'checks/run-progress.js',
  'checks/workflow-cases.js', 'checks/workflow-source.js', 'checks/workflow-contracts.js', 'checks/workflow-smoke.js',
  'checks/workflow-operations.js', 'checks/workflow-script.js', 'checks/stend-variants.js',
  'checks/workflow-route.js', 'checks/workflow-journey.js', 'checks/workflow-session.js', 'checks/workflow-transitions.js',
  'checks/workflow-human.js', 'checks/extractschema.js',
  'references/coverage-example.json', 'references/planning.md',
  'compiler/index.js', 'references/checks.md', 'references/traps.md',
  'references/generation-guide.md', 'references/format.md', 'references/instruction-manifest.json',
  'references/genbot_instructions_ru_max.txt', 'references/genbot_instructions_en_max.txt']

function inventory (dir = root, prefix = '', result = {}) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
    if (['dist', 'node_modules', '.gitignore'].includes(entry.name)) continue
    const relative = prefix + entry.name
    if (relative === file) continue
    const target = path.join(dir, entry.name)
    if (entry.isDirectory()) inventory(target, relative + '/', result)
    else if (entry.isFile() && /\.(js|json|md|txt)$/.test(relative)) {
      const data = fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n')
      result[relative] = createHash('sha256').update(data).digest('hex')
    }
  }
  return result
}

function generate (version) {
  const files = inventory()
  for (const name of required) if (!files[name]) throw new Error('Отсутствует ' + name)
  fs.writeFileSync(path.join(root, file), JSON.stringify({ version, files }, null, 2) + '\n')
}

function verify (dir = root) {
  const { version, files } = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))
  const actual = inventory(dir)
  const problems = [...new Set([...required, ...Object.keys(files)])].filter(name => !files[name] || actual[name] !== files[name])
  return {
    ok: problems.length === 0, version, problems, count: Object.keys(files).length,
    message: 'quescha-bot ' + version + (problems.length ? ' — отсутствуют или изменены: ' + problems.join(', ') : ' — комплект проверен')
  }
}

module.exports = { generate, verify }
