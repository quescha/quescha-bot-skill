'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { denied, duplicate, quota, timer, documentDelivery, manualTrace, compareWork, movingClock, checkMenus } =
  require('../skills/quescha-bot/checks/workflow-cases')

test('document replay changes one field per case and rejects mutations even on denial', async () => {
  const { checkReplay } = require('../skills/quescha-bot/checks/workflow-cases')
  const spec = { state: { sent: [] }, request: { doc: 'D', cell: 'A', item: 1, site: 'X' },
    changes: { cell: 'B', item: 2, site: 'Y' }, accepted: { state: { sent: ['D'] }, result: 'ok' },
    refused: 'denied' }
  const apply = (state, row) => {
    if (row.cell !== 'A' || row.item !== 1 || row.site !== 'X') return 'denied'
    state.sent.push(row.doc)
    return 'ok'
  }
  assert.equal(await checkReplay(spec, apply), 4)
  await assert.rejects(checkReplay(spec, (s, r) => apply(s, { ...r, cell: 'A' })), /replay-cell/)
  await assert.rejects(checkReplay(spec, (s, r) => {
    if (r.item === 2) s.sent.push('extra')
    return apply(s, r)
  }), /replay-item/)
  await assert.rejects(checkReplay({ ...spec, changes: { missing: 1 } }, apply))
  await assert.rejects(checkReplay({ ...spec, changes: { cell: 'A' } }, apply))
  assert.deepEqual(spec.state, { sent: [] })
})

test('saving work on an unrelated step does not prove the selected improvement', () => {
  const { manualSummary } = require('../skills/quescha-bot/checks/workflow-cases')
  const ops = [{ id: 'input', step: 'entry', role: 'A' }, { id: 'review', step: 'review', role: 'B', protected: true }]
  const a = { channel: 'max', archiveSHA256: 'a', fixtureSHA256: 'f', inputs: [{}], result: {},
    events: { input: { role: 'A', keys: ['a', 'b'] }, review: { role: 'B', keys: ['approve'] } } }
  const b = structuredClone(a)
  b.archiveSHA256 = 'b'
  b.events.input.keys.pop()
  assert.deepEqual(manualSummary(a, b, ops, 'entry'), { before: 3, after: 2, removedOnStep: 1 })
  assert.throws(() => manualSummary(a, b, ops, 'review'))
  b.events.review.keys.pop()
  assert.throws(() => manualSummary(a, b, ops, 'entry'))
})

test('timer protocol counts verified calls, rejects changed order and incomplete evidence', async () => {
  const { timerProtocol } = require('../skills/quescha-bot/checks/workflow-cases')
  let calls = 0
  const invoke = async () => ++calls
  const stages = ['early', 'due']
  const p = timerProtocol(stages, invoke)
  stages.pop()
  await p.tick('early', n => n === 1)
  await p.tick('due', n => n === 2)
  assert.deepEqual(p.finish(), { key: 'clock.tick', planned: 2, completed: 2, stages: ['early', 'due'] })
  await assert.rejects(p.tick('due', Boolean), /clock.tick/)
  assert.equal(calls, 2)
  assert.throws(() => timerProtocol([], invoke))
  assert.throws(() => timerProtocol(['due', 'due'], invoke))
  const skipped = timerProtocol(['early', 'due'], invoke)
  await assert.rejects(skipped.tick('due', Boolean), /порядок/)
  assert.throws(() => skipped.finish())
  assert.equal(calls, 2)
  for (const verify of [() => false, () => undefined, () => { throw Error('wrong recipient') }]) {
    const bad = timerProtocol(['due'], invoke)
    await assert.rejects(bad.tick('due', verify))
    assert.throws(() => bad.finish())
  }
  const pending = timerProtocol(['due'], invoke)
  const first = pending.tick('due', Boolean)
  await Promise.all([assert.rejects(pending.tick('due', Boolean)), assert.rejects(first)])
  assert.throws(() => pending.finish())
})

test('independent menu expectations catch swapped valid destinations and all mismatches', () => {
  const menu = { group: 0, id: 'Menu0001', text: 'Choice', buttons: [['A', 'Item0001'], ['B', 'Item0002']] }
  const block = { id: menu.id, name: menu.text, btn: [
    { action: 'nextmessage', name: 'A', nextMessage: { value: 'Item0001' } },
    { action: 'nextmessage', name: 'B', nextMessage: 'Item0002' }
  ] }
  const bot = { messages: [{ message: JSON.stringify([block, { id: 'Item0001' }, { id: 'Item0002' }]) }] }
  assert.equal(checkMenus(bot, [menu]), 1)
  const swapped = { ...menu, buttons: [['A', 'Item0002'], ['B', 'Item0001']] }
  assert.throws(() => checkMenus(bot, [swapped, { ...menu, id: 'Missing1' }]), e => e.errors.length === 2)
  assert.throws(() => checkMenus(bot, [{ ...menu, buttons: menu.buttons.slice(0, 1) }]), /EXPORT_MENUS/)
  assert.throws(() => checkMenus(bot, []))
})

test('clock advances without changing the host clock or timer', async () => {
  const real = Date.now
  const clock = movingClock(12345)
  const first = clock()
  await new Promise(resolve => setTimeout(resolve, 15))
  assert.ok(first >= 12345 && clock() > first)
  assert.equal(Date.now, real)
  assert.throws(() => movingClock(NaN))
  assert.throws(() => movingClock(Number.MAX_SAFE_INTEGER))
})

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
