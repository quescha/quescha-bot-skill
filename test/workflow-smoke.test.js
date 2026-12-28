'use strict'

const assert = require('node:assert/strict')
const test = require('node:test')
const { checkCycle } = require('../skills/quescha-bot/checks/workflow-smoke')

function callbacks () {
  let row
  const saved = { status: 'pending' }
  const decided = { status: 'approved' }
  return {
    author: 1, reviewer: 2, key: 'item',
    expected: { saved, rejected: { denied: true }, decided, report: { count: 1 } },
    submit (author, key) { row = { key, author, data: { ...saved } } },
    read () { return row },
    rejectSelf () { return { denied: true } },
    decide (reviewer) { row.reviewer = reviewer; row.data = { ...decided } },
    report (key) { return { key, data: { count: 1 } } }
  }
}

test('read back, independent action, result and single-actor fallback', async () => {
  const order = []
  const result = await checkCycle(callbacks(), 'decision', (stage, run) => { order.push(stage); return run() })
  assert.equal(result.independent, true)
  assert.deepEqual(order, ['submit', 'rejectSelf', 'decide'])
  const single = callbacks()
  single.decide = () => { throw Error('not applicable') }
  assert.equal((await checkCycle(single, 'single')).independent, false)
})

test('reject self-approval, non-persistence, misleading reports and side effects', async () => {
  for (const patch of [
    { reviewer: '1' }, { read: () => ({ key: 'other' }) }, { rejectSelf: () => ({ denied: false }) },
    { decide () {} }, { report: () => ({ key: 'item', data: { count: 2 } }) },
    { report: () => ({ key: 'other', data: { count: 1 } }) }
  ]) await assert.rejects(checkCycle({ ...callbacks(), ...patch }))
  for (const stage of ['rejectSelf', 'report']) {
    const spec = callbacks()
    const original = spec[stage]
    spec[stage] = (...args) => { spec.read().changed = true; return original(...args) }
    await assert.rejects(checkCycle(spec))
  }
})
