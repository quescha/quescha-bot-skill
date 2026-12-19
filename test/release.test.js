'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const dir = path.resolve(__dirname, '../skills/quescha-bot')
const { verify } = require('../skills/quescha-bot/src/bundle')
const { readZip } = require('../skills/quescha-bot/src/zip')
const { coverage } = require('../skills/quescha-bot/src/review')

function project (t, template = 'starter') {
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'quescha-review-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.cpSync(path.join(dir, 'assets', template), root, { recursive: true })
  const file = name => path.join(root, name)
  const write = (name, data) => fs.writeFileSync(file(name), typeof data === 'string' ? data : JSON.stringify(data))
  const read = name => JSON.parse(fs.readFileSync(file(name), 'utf8'))
  function cli (...args) {
    const run = spawnSync(process.execPath, [path.join(dir, 'bin/quescha-bot.js'), ...args, '--json'], { cwd: root, encoding: 'utf8' })
    assert.ok(run.stdout, run.stderr)
    const report = JSON.parse(run.stdout)
    assert.equal(run.status === 0, report.ok)
    return report
  }
  return { root, file, read, write, cli }
}

test('semantic tests and dryrun option factories cannot change other tests or the archive', t => {
  const { write, cli, read } = project(t)
  write('dryrun.js', 'module.exports = b => { b.chains = []; return {} }')
  write('tests.js', 'module.exports=[{name:"modify",run(b){b.chains=[]}},{name:"original",run(b,a){a.ok(b.chains.length)}}]')
  write('mutations.js', 'module.exports=[{name:"remove",mutate(b){b.chains=[]}}]')
  const result = cli('build')
  assert.equal(result.verified, true, JSON.stringify(result))
  const data = readZip(result.archive.output).find(e => e.name === 'data.txt')
  assert.deepEqual(JSON.parse(data.data).chains, read('bot.json').chains)
  assert.equal(cli('inspect', result.archive.output).ok, true)
})

test('empty or missing tests block release and keep the last ZIP intact', t => {
  const { cli, file, write } = project(t)
  const zip = cli('build').archive.output
  const previous = fs.readFileSync(zip)
  write('tests.js', 'module.exports=[]')
  assert.equal(cli('test').ok, false)
  assert.equal(cli('build').ok, false)
  fs.unlinkSync(file('tests.js'))
  assert.equal(cli('build').ok, false)
  assert.deepEqual(fs.readFileSync(zip), previous)
})

test('warning requires a matching explanation and inspect accepts workspace policy', t => {
  const { cli, read, write } = project(t)
  const bot = read('bot.json')
  bot.chains[0].channel = '[1]'
  write('bot.json', bot)
  const blocked = cli('build')
  assert.equal(blocked.ok, false)
  assert.equal(blocked.unresolved, 1)
  const rule = { ...blocked.issues[0], reason: ' ' }
  const config = read('bot.config.json')
  config.allowWarnings = [rule]
  write('bot.config.json', config)
  assert.equal(cli('pack').ok, false)
  rule.reason = 'Канал выбран заказчиком для этого аккаунта'
  write('bot.config.json', config)
  const result = cli('build')
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(cli('inspect', result.archive.output).ok, false)
  assert.equal(cli('inspect', result.archive.output, '--workspace', '.').ok, true)
})

test('an unrelated failed semantic test cannot replace the expected code', t => {
  const { cli, write } = project(t)
  write('tests.js', 'module.exports=[{name:"name",run(b,a){a.notEqual(b.groups[0].name,"x")}}]')
  write('mutations.js', 'module.exports=[{name:"rename",expect:"E_CHAIN_TRIGGER",mutate(b){b.groups[0].name="x"}}]')
  assert.equal(cli('mutate').missed, 1)
  write('tests.js', 'module.exports=[{name:"broken",run(b,a){a.fail()}}]')
  assert.equal(cli('mutate').ok, false)
})

test('an imported workspace reports removed files and records by stable identifier', t => {
  const { cli, file, write, read } = project(t)
  fs.mkdirSync(file('upload'), { recursive: true })
  write('upload/menu.pdf', 'menu')
  const archive = cli('build').archive.output
  assert.equal(cli('unpack', archive, 'copy').ok, true)
  fs.unlinkSync(file('copy/upload/menu.pdf'))
  const blocked = cli('check', 'copy')
  assert.ok(blocked.issues.some(i => i.code === 'E_REMOVED' && i.path === 'upload/menu.pdf'))
  const config = read('copy/bot.config.json')
  config.allowRemovals = { 'upload/menu.pdf': 'Старое меню снято по заданию' }
  write('copy/bot.config.json', config)
  assert.equal(cli('build', 'copy').ok, true)
  const bot = read('copy/bot.json')
  const id = bot.global[0].id
  bot.global = []
  write('copy/bot.json', bot)
  assert.ok(cli('check', 'copy').issues.some(i => i.code === 'E_REMOVED' && i.path === 'global/' + id))
})

test('missing local media inside nested JSON blocks prevents packing', t => {
  const { cli, write, read, file } = project(t)
  const bot = read('bot.json')
  const blocks = JSON.parse(bot.messages[0].message)
  blocks[0].media = [{ url: 'upload/menu.pdf' }]
  bot.messages[0].message = JSON.stringify(blocks)
  write('bot.json', bot)
  assert.ok(cli('pack').issues.some(i => i.code === 'E_MEDIA_MISSING' && i.path === 'upload/menu.pdf'))
  fs.mkdirSync(file('upload'), { recursive: true })
  write('upload/menu.pdf', 'menu')
  assert.equal(cli('pack').ok, true)
})

test('business requirement must link the specific detecting test and mutation', t => {
  const { cli, read, write } = project(t, 'examples/booking')
  const config = read('bot.config.json')
  const result = cli('build')
  assert.equal(result.coverage.results.length, 5)
  config.requirements[0].test = 'missing test'
  write('bot.config.json', config)
  assert.equal(cli('build').stage, 'requirements')
  assert.equal(coverage(undefined).tracked, false)
})

test('workflow plan binds the brief to requirement tests and preserves the last confirmed ZIP', t => {
  const { cli, read, write, file } = project(t, 'examples/booking')
  const config = { ...read('bot.config.json'), coverageRequired: true }
  write('bot.config.json', config)
  assert.match(cli('build').message, /coverage.json/)
  const plan = require('../skills/quescha-bot/references/coverage-example.json')
  const noRoutes = { ...plan }
  delete noRoutes.routes
  write('coverage.json', noRoutes)
  assert.match(cli('plan', '--lock').message, /routes/)
  assert.equal(fs.existsSync(file('coverage.sha256')), false)
  const noReturn = structuredClone(plan)
  noReturn.routes.scenarios[0].jumps.pop()
  write('coverage.json', noReturn)
  assert.match(cli('plan').message, /availability.*нет перехода/)
  write('coverage.json', plan)
  const preview = cli('plan')
  assert.equal(preview.ok, true)
  assert.equal(preview.contracts, 5)
  assert.deepEqual([preview.routes.blocks, preview.routes.scenarios, preview.routes.actions], [7, 2, 6])
  assert.ok(preview.unquoted.some(fragment => fragment.includes('телефоном')))
  assert.match(cli('build').message, /coverage.sha256/)
  const lock = cli('plan', '--lock')
  assert.equal(lock.digest, preview.digest)
  assert.match(cli('pack').message, /build/)
  const built = cli('build')
  assert.equal(built.plan.digest, lock.digest)
  assert.deepEqual(built.plan.comparison.changed, [])
  const zip = built.archive.output
  assert.equal(cli('inspect', zip).sha256, built.archive.sha256)
  assert.deepEqual(readZip(zip).map(x => x.name).filter(n => n.startsWith('coverage')), [])
  write('coverage.json', { ...plan, brief: plan.brief + ' Новое обещание' })
  assert.match(cli('plan', '--lock').message, /Изменён/)
  assert.match(cli('build').message, /Изменён/)
  write('coverage.json', plan)
  config.requirements[0].test = 'unrelated test'
  write('bot.config.json', config)
  assert.match(cli('build').message, /Изменён/)
  assert.equal(cli('inspect', zip).sha256, built.archive.sha256)
  assert.equal(fs.readFileSync(file('coverage.sha256'), 'utf8').trim(), lock.digest)
})

test('portable manifest detects missing files and mismatched instructions', t => {
  const { root, file, write, cli } = project(t)
  assert.equal(cli('verify').ok, true)
  fs.cpSync(dir, root, { recursive: true })
  fs.unlinkSync(file('references/traps.md'))
  write('references/genbot_instructions_en_max.txt', 'old')
  assert.deepEqual(verify(root).problems.sort(), ['references/genbot_instructions_en_max.txt', 'references/traps.md'])
})
