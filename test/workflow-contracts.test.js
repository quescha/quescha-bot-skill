'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { contractRun, samePlan, verifyEvidence } = require('../skills/quescha-bot/checks/workflow-contracts')
const screen = { text: 'Цена 900', buttons: ['Сохранить'] }
const preview = { kind: 'preview', id: 'quote', screen, before: [], saved: [900], saveLabel: 'Сохранить' }
const revoked = { kind: 'result', id: 'revoked', expected: { files: [], writes: 0 } }
const expected = { text: 'Цена 900', version: 'V1', fields: { price: 900 }, layout: { pages: 1 } }
const pdf = { kind: 'document', id: 'pdf', policy: 'regenerated', name: 'a.pdf', to: '7', expected }

function actions (button, defect) {
  let state = []
  const show = () => defect === 'screen' ? { ...screen, text: 'Цена 1' } : screen
  return {
    read: () => state,
    submit () {
      if (defect === 'early') state.push(900)
      return button ? { text: 'Ввод', buttons: ['Открыть'] } : show()
    },
    open: button ? () => { if (defect === 'open') state.push(900); return show() } : undefined,
    save (label) {
      assert.equal(label, 'Сохранить')
      if (defect !== 'missing') state.push(900)
      if (defect === 'double') state.push(900)
    }
  }
}

test('automatic and explicit preview preserve the approved outcomes', async () => {
  const list = [preview, revoked]
  for (const button of [true, false]) {
    const run = contractRun(list)
    await run.preview('quote', actions(button))
    assert.ok(await run.result('revoked', { files: [], writes: 0 }) === undefined)
    const report = run.finish()
    verifyEvidence(list, report)
    assert.throws(() => verifyEvidence(list, { ...report, checks: report.checks.slice(1) }))
    assert.throws(() => run.finish())
  }
  for (const bad of ['early', 'open', 'screen', 'missing', 'double']) {
    const run = contractRun([preview])
    await assert.rejects(run.preview('quote', actions(true, bad)))
    assert.throws(() => run.finish())
  }
  const run = contractRun(list)
  await assert.rejects(run.result('revoked', revoked.expected))
  assert.throws(() => run.finish())
  const pending = contractRun(list)
  await pending.preview('quote', actions(false))
  assert.throws(() => pending.finish())
})

const file = (tag, data = expected) => ({ snapshot: Buffer.from('V1'),
  files: [{ to: pdf.to, name: pdf.name, bytes: Buffer.from('%PDF-' + tag + '\n' + JSON.stringify(data)) }] })
const parse = b => JSON.parse(b.toString().split('\n')[1])
async function check (repeat, contract = pdf) {
  const run = contractRun([contract])
  await run.document('pdf', { first: file('a'), repeat, parse })
  return run.finish()
}

test('only regenerated copies may vary in bytes, both deliveries and history are checked', async () => {
  const report = await check(file('b'))
  const { firstHash, repeatHash } = report.checks[0]
  assert.notEqual(firstHash, repeatHash)
  const original = { ...pdf, policy: 'original', originalSHA256: firstHash }
  verifyEvidence([original], await check(file('a'), original))
  await assert.rejects(check(file('b'), original))
  await assert.rejects(check(file('a'), { ...original, originalSHA256: repeatHash }))
  assert.throws(() => samePlan({ main: [original] }, { main: [pdf] }))
  assert.throws(() => samePlan({ main: [preview, revoked] }, { main: [preview] }))
  for (const diff of [{ version: 'V2' }, { text: 'Цена' }, { fields: { price: 0 } }, { layout: { pages: 2 } }]) {
    await assert.rejects(check(file('b', { ...expected, ...diff })))
  }
  for (const tamper of [x => { x.snapshot = Buffer.from('V2') }, x => { x.files[0].to = '8' },
    x => { x.files[0].name = 'b.pdf' }, x => { x.files.push(x.files[0]) }]) {
    const bad = file('b')
    tamper(bad)
    await assert.rejects(check(bad))
  }
  const first = file('a')
  await assert.rejects(contractRun([pdf]).document('pdf', { first, repeat: first, parse }))
})

test('locked workspace requires exactly one complete test per planned mode', async t => {
  const { runTests } = require('../skills/quescha-bot/src/workspace')
  const { workflow } = require('../skills/quescha-bot/checks/workflow-coverage')
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'q-contract-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const write = (name, data) => fs.writeFileSync(path.join(root, name), typeof data === 'string' ? data : JSON.stringify(data))
  const matrix = { ...require('../skills/quescha-bot/references/coverage-example.json'), testContracts: { main: [revoked] } }
  const requirements = matrix.contracts.map(c => ({ id: c.outcome, test: c.id, mutation: c.id, description: c.quote }))
  write('coverage.json', matrix)
  workflow(root, { requirements, design: requirements }, 'lock')
  write('bot.config.json', { requirements, coverageRequired: true })
  write('tests.js', "module.exports=[{name:'Access',contractMode:'main',async run(data,a,steps){if(data.read) await steps.result('revoked',data.read)}}]")
  assert.equal((await runTests(root, {})).ok, false)
  assert.equal((await runTests(root, { read: { files: [], writes: 1 } })).ok, false)
  assert.equal((await runTests(root, { read: { files: [], writes: 0 } })).ok, true)
  write('missing.js', "module.exports=[{name:'Access',run(){}}]")
  write('bot.config.json', { requirements, coverageRequired: true, tests: 'missing.js' })
  await assert.rejects(runTests(root, {}), /contractMode/)
  write('coverage.json', { ...matrix, testContracts: { main: [preview] } })
  await assert.rejects(runTests(root, {}), /план/)
})
