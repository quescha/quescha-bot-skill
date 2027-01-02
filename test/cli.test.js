'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const AdmZip = require('adm-zip')

const bin = path.join(__dirname, '../skills/quescha-bot/bin/quescha-bot.js')
function run (args, cwd) {
  const result = spawnSync(process.execPath, [bin, ...args, '--json'], { cwd, encoding: 'utf8' })
  let body
  try { body = JSON.parse(result.stdout) } catch (e) { body = { stdout: result.stdout, stderr: result.stderr } }
  return { ...result, body }
}

test('budget detects short scenario and outer limits without running a bot', () => {
  const args = ['budget', '--steps', '236', '--step-ms', '5000']
  const short = run([...args, '--timeout-ms', '650000', '--outer-ms', '900000'])
  assert.equal(short.status, 1)
  assert.equal(short.body.ok, false)
  assert.equal(short.body.problems.length, 2)
  assert.equal(short.body.minimumMs, 1180000)
  assert.equal(short.body.recommendedMs, 1830000)
  assert.equal(short.body.recommendedOuterMs, 2130000)
  const sufficient = run([...args, '--timeout-ms', '1830000', '--outer-ms', '2130000'])
  assert.equal(sufficient.status, 0)
  assert.equal(sufficient.body.ok, true)
  assert.equal(sufficient.body.pollMs, 60000)
  assert.equal(sufficient.body.checkProgressAfterMs, 120000)
  const longer = run([...args, '--timeout-ms', '2200000', '--outer-ms', '2400000'])
  assert.equal(longer.status, 1)
  assert.equal(longer.body.recommendedOuterMs, 2500000)
  assert.equal(longer.body.problems.length, 1)
})

test('progress checks allow slow steps and never extend the scenario deadline', () => {
  const slow = run(['budget', '--steps', '10', '--step-ms', '180000'])
  assert.equal(slow.status, 0)
  assert.equal(slow.body.pollMs, 60000)
  assert.equal(slow.body.checkProgressAfterMs, 540000)
  assert.equal(slow.body.recommendedMs, 2760000)
  assert.equal(slow.body.recommendedOuterMs, 3060000)
  const brief = run(['budget', '--steps', '1', '--step-ms', '100'])
  assert.equal(brief.status, 0)
  assert.equal(brief.body.checkProgressAfterMs, brief.body.recommendedMs)
  assert.ok(brief.body.pollMs <= brief.body.checkProgressAfterMs)
})

test('budget rejects missing, duplicated, invalid and overflowing values', () => {
  const args = ['budget', '--step-ms', '5000']
  for (const extra of [[], ['--steps', '0'], ['--steps', '-1'], ['--steps', '1.5'],
    ['--steps', '9999999'], ['--steps', '1', '--steps', '2'], ['--steps', '2', '--outer-ms'],
    ['--steps', '2', '--timout-ms', '20']]) {
    const result = run([...args, ...extra])
    assert.equal(result.status, 2)
    assert.equal(result.body.ok, false)
    assert.ok(result.body.message)
  }
})

test('E2E init → edit → build → inspect → unpack', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quescha-e2e-'))
  try {
    let result = run(['init', 'bot', '--name', 'Тестовый бот', '--slug', 'test-bot'], dir)
    assert.equal(result.status, 0, result.stderr)
    const workspace = path.join(dir, 'bot')
    const source = path.join(workspace, 'bot.json')
    const bot = JSON.parse(fs.readFileSync(source, 'utf8'))
    bot.groups[0].name = 'Изменённый бот'
    fs.writeFileSync(source, JSON.stringify(bot, null, 2))
    fs.writeFileSync(path.join(workspace, 'upload', 'readme.txt'), 'public attachment')

    result = run(['build', 'bot'], dir)
    assert.equal(result.status, 0, result.stderr)
    const archive = path.join(workspace, 'dist', 'test-bot.zip')
    assert.ok(fs.existsSync(archive))
    const zip = new AdmZip(archive)
    assert.equal(JSON.parse(zip.readAsText('data.txt')).groups[0].name, 'Изменённый бот')
    assert.equal(zip.readAsText('upload/readme.txt'), 'public attachment')

    result = run(['inspect', archive], dir)
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.body.ok, true)
    assert.equal(result.body.errors, 0)

    fs.writeFileSync(path.join(workspace, 'dryrun.js'), 'module.exports = {}')
    result = run(['inspect', archive, '--workspace', 'bot'], dir)
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.body.ok, true)
    fs.writeFileSync(path.join(workspace, 'dryrun.js'), "throw Error('workspace read')")
    result = run(['inspect', archive, '--workspace', 'bot'], dir)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr + result.stdout, /workspace read/)

    result = run(['unpack', archive, 'copy'], dir)
    assert.equal(result.status, 0, result.stderr)
    assert.equal(fs.readFileSync(path.join(dir, 'copy', 'upload', 'readme.txt'), 'utf8'), 'public attachment')
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'copy', 'bot.json'), 'utf8')).groups[0].name, 'Изменённый бот')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('CLI refuses to build a broken bot', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quescha-fail-'))
  try {
    assert.equal(run(['init', 'bot'], dir).status, 0)
    const source = path.join(dir, 'bot', 'bot.json')
    const bot = JSON.parse(fs.readFileSync(source, 'utf8'))
    bot.chains[0].subscription = false
    bot.chains[0].keywords = 'null'
    fs.writeFileSync(source, JSON.stringify(bot))
    const result = run(['build', 'bot'], dir)
    assert.equal(result.status, 1)
    assert.equal(result.body.ok, false)
    assert.equal(result.body.stage, 'check')
    assert.equal(fs.existsSync(path.join(dir, 'bot', 'dist', 'coffee-guide.zip')), false)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('single working build runs each baseline once, checks all mutations, and preserves last good ZIP on batch failure', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quescha-batch-'))
  try {
    assert.equal(run(['init', 'bot', '--slug', 'sample'], dir).status, 0)
    const root = path.join(dir, 'bot')
    const target = path.join(root, 'dist', 'sample.zip')
    const calls = 'T'.repeat(1 + require(path.join(root, 'mutations.js')).length)
    const log = path.join(root, 'calls.txt')
    fs.appendFileSync(path.join(root, 'tests.js'), "\nmodule.exports.push({name:'count',run(bot) {require('fs').appendFileSync(require('path').join(__dirname,'calls.txt'),'T')}})\n")
    const result = run(['build', 'bot'], dir)
    assert.equal(result.status, 0, JSON.stringify(result.body))
    assert.equal(fs.readFileSync(log, 'utf8'), calls)
    const time = new Date(2016, 0, 1)
    fs.utimesSync(target, time, time)
    assert.equal(run(['build', 'bot'], dir).status, 0)
    assert.equal(fs.readFileSync(log, 'utf8'), calls + calls)
    assert.equal(fs.statSync(target).mtimeMs, +time)
    const data = fs.readFileSync(target)
    fs.appendFileSync(path.join(root, 'tests.js'), "\nfor (const name of ['one','two']) module.exports.push({name,run(){throw Error(name)}})\n")
    const bad = run(['build', 'bot'], dir)
    assert.equal(bad.status, 1)
    assert.equal(bad.body.failed, 2)
    assert.deepEqual(fs.readFileSync(target), data)
    assert.equal(run(['mutate', 'bot'], dir).status, 2)
  } finally {
    assert.equal(path.dirname(dir), os.tmpdir())
    assert.match(path.basename(dir), /^quescha-batch-[\w-]+$/)
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
