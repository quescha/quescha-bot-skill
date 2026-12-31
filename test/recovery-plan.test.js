'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { checkClockWindows, checkRecoveryPlan, checkDraftRecovery } =
  require('../skills/quescha-bot/assets/examples/recovery-plan')

test('one workflow cannot rewind the clock between preview and save', () => {
  const t = Date.parse('2027-01-12T02:53:00Z')
  const preview = { start: t, end: t + 204 }
  for (const start of [t, t + 101]) {
    assert.throws(() => checkClockWindows([preview, { start }]), /откат часов/)
  }
  assert.throws(() => checkClockWindows([{ start: t }, { start: t }]), /откат часов/)
  checkClockWindows([{ start: t, end: t + 310 }, { start: t + 60000 }])
})

test('a strict minute requires a measured end before the boundary, ordinary routes can cross it', () => {
  const start = Date.parse('2027-01-12T01:15:00Z')
  const until = start + 60000
  checkClockWindows([{ start, end: until - 1, until }])
  for (const end of [until, until + 100]) {
    assert.throws(() => checkClockWindows([{ start, end, until }]), /границу окна/)
    checkClockWindows([{ start, end }])
  }
  assert.throws(() => checkClockWindows([{ start, until }]), /момент завершения/)
})

test('a disposed worker cannot perform a retry and a retained draft cannot prove an exception', () => {
  const failure = { required: 'exception', injected: 'exception', workerExits: true, storageDisposed: true }
  assert.throws(() => checkRecoveryPlan(failure), /удаления базы/)
  assert.throws(() => checkRecoveryPlan({ ...failure, storageDisposed: false }), /работающий обработчик/)
  const retained = { required: 'retained', injected: 'retained', workerExits: false, storageDisposed: false }
  assert.throws(() => checkRecoveryPlan({ ...retained, required: 'exception' }), /сбоя изменился/)
  checkRecoveryPlan(retained)
  checkRecoveryPlan({ ...failure, workerExits: false, storageDisposed: false })
})

test('physical draft retention, the original fact and unrelated drafts survive a retry', () => {
  const before = { facts: [{ id: 1 }], own: { id: 3 }, others: [{ id: 5 }] }
  const expectedFact = { id: 2, amount: 100 }
  const saved = { ...before, facts: [...before.facts, expectedFact] }
  const retried = { ...saved, own: null }
  const check = change => checkDraftRecovery({ before, saved, retried, expectedFact, ...change })
  check({})
  assert.throws(() => check({ saved: retried }), /очистки/)
  assert.throws(() => check({ saved: before }), /одна точная/)
  assert.throws(() => check({ retried: { ...retried, facts: [...saved.facts, expectedFact] } }), /Повтор изменил записи/)
  assert.throws(() => check({ retried: { ...retried, others: [] } }), /чужие черновики/)
})
