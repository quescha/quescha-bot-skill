'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { checkTimerPlan } = require('../skills/quescha-bot/assets/examples/timer-plan')
const hour = 3600000
const first = Date.UTC(2027, 0, 17, 2)

test('expiry depends on lateness after the target, with strict boundaries', () => {
  const due = first + 30 * 24 * hour
  assert.equal(checkTimerPlan(due, [
    { stage: 'before', at: first, expect: 'early' },
    { stage: 'equal', at: due, expect: 'early' },
    { stage: 'limit', at: due + 24 * hour, expect: 'due', next: null }
  ]), null)
  assert.equal(checkTimerPlan(due, [
    { stage: 'late', at: due + 24 * hour + 1, expect: 'expired' },
    { stage: 'again', at: due + 24 * hour + 2, expect: 'idle' }
  ]), null)
})

test('a 69-hour overdue poll cannot run a chain without intermediate renewals', () => {
  const last = { stage: 'next', at: first + 69 * hour + 12, expect: 'due', next: null }
  assert.throws(() => checkTimerPlan(first, [last]), /next.*expired/)
  const polls = [21.5, 45.5].map((h, i) => ({
    stage: 'poll-' + i, at: first + h * hour + 1, expect: 'due', next: first + (h + 1) * hour
  }))
  assert.equal(checkTimerPlan(first, [...polls, last]), null)
  assert.throws(() => checkTimerPlan(first, [polls[0], last]), /expired/)
})

test('no silent renewal, missing targets or backward time', () => {
  const due = { stage: 'first', at: first + 1, expect: 'due' }
  assert.throws(() => checkTimerPlan(first, [due]), /следующее назначение/)
  assert.throws(() => checkTimerPlan(first, [{ ...due, at: first, expect: 'early', next: first + hour }]), /назначить/)
  assert.throws(() => checkTimerPlan(first, [{ ...due, next: null }, { ...due, stage: 'later' }]), /idle/)
  assert.throws(() => checkTimerPlan(first, [{ ...due, next: null }, { stage: 'back', at: first, expect: 'idle' }]), /назад/)
})
