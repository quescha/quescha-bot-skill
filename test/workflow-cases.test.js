'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { denied, duplicate, quota, timer, documentDelivery, manualTrace, compareWork } =
  require('../skills/quescha-bot/checks/workflow-cases')

test('duplicate, access refusal and full quota keep the first record unchanged', async () => {
  const rows = []
  const read = () => rows
  const blocked = { act: () => ({ text: 'Нет доступа', files: [] }), visible: r => r,
    expected: { text: 'Нет доступа', files: [] } }
  await duplicate({ read, expectedBefore: [], expectedAfter: [1], create: () => rows.push(1),
    verifyFirst: n => n === 1, repeat: () => rows.length, verifyRepeat: n => n === 1, conflict: blocked })
  await quota({ read, blocked, reopen: () => rows[0], verifyReopened: n => n === 1,
    example: () => 'ok', verifyExample: s => s === 'ok' })
  await assert.rejects(denied({ ...blocked, read, act: () => ({ text: 'Нет доступа', files: ['leak'] }) }))
  await assert.rejects(denied({ ...blocked, read, act: () => { rows.push(2); return blocked.act() } }))
})

test('reject wrong recipients, premature and repeated deliveries, changed business data', async () => {
  const expected = [{ to: 1, text: 'Срок' }]
  const spec = { expected, read: () => [1], deliveries: r => r, tick: stage => stage === 'due' ? expected : [] }
  await timer(spec)
  for (const bad of ['early', 'repeat', 'due']) {
    await assert.rejects(timer({ ...spec, tick: stage => stage === bad ? [...expected, { to: 2, text: 'Срок' }] : spec.tick(stage) }))
  }
  let changed = 0
  await assert.rejects(timer({ ...spec, read: () => [changed++]}))
  const doc = { to: 'A', name: 'data.csv', bytes: Buffer.from('a,b') }
  const delivery = { files: [doc], to: 'A', name: doc.name, parse: b => b.toString().split(','), expected: ['a', 'b'] }
  await documentDelivery(delivery)
  await assert.rejects(documentDelivery({ ...delivery, to: 'B' }))
  await assert.rejects(documentDelivery({ ...delivery, expected: ['a'] }))
})

test('only matched work with the same protected decisions is comparable', () => {
  const ops = [{ id: 'verify', role: 'Q', protected: true }, { id: 'fill', role: 'P' }]
  const trace = old => {
    const t = manualTrace(ops)
    t.record('verify', 'Q', 'one')
    if (old) t.record('fill', 'P', 'one')
    return t.finish({ channel: 'telegram', archiveSHA256: (old ? '1' : '2').repeat(64),
      fixtureSHA256: '3'.repeat(64), inputs: [{ n: 1 }], result: { final: true } })
  }
  const a = trace(true), b = trace(false)
  assert.equal(compareWork(a, b, ops), 1)
  b.events.verify.keys = []
  assert.throws(() => compareWork(a, b, ops))
})
