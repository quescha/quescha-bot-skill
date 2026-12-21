'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { runProgress } = require('../skills/quescha-bot/checks/run-progress')

test('estimate only after two observations, independent counters, no extra operations', () => {
  let time = 20
  const next = runProgress(4, () => time)
  const single = runProgress(1, () => time)
  time += 10
  assert.equal(next().remainingMs, null)
  assert.equal(single().remainingMs, 0)
  time += 30
  assert.deepEqual(next(), { done: 2, total: 4, elapsedMs: 40, remainingMs: 40 })
  time += 20
  assert.equal(next().remainingMs, 20)
  assert.equal(next().remainingMs, 0)
  assert.throws(next)
  assert.throws(() => runProgress(0))
})
