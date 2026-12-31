'use strict'

// One uninterrupted schedule for one eligible subscriber. All times are UTC
// milliseconds. "at" models the poll itself, not the requested test instant.
const assert = require('node:assert/strict')
const day = 86400000

function time (value, where) {
  assert.ok(Number.isSafeInteger(value) && Number.isFinite(new Date(value).getTime()),
    where + ' — укажите время в миллисекундах UTC')
  return value
}

function checkTimerPlan (firstTarget, polls) {
  let target = time(firstTarget, 'Первое назначение')
  let previous = -Infinity
  const seen = new Set()
  assert.ok(Array.isArray(polls) && polls.length, 'Нет опросов')
  for (const { stage, at, expect, next } of polls) {
    assert.ok(typeof stage === 'string' && stage.trim() && !seen.has(stage), 'Проверьте названия этапов')
    seen.add(stage)
    assert.ok(time(at, stage) >= previous, stage + ' — время пошло назад')
    previous = at
    const state = target === null ? 'idle' : at - target > day ? 'expired' : at > target ? 'due' : 'early'
    assert.equal(state, expect, stage + ' — ожидалось ' + expect + ', по времени ' + state +
      (target === null ? '' : ', отклонение от срока ' + (at - target) + ' мс'))
    if (state === 'due') {
      target = next === null ? null : time(next, stage + ' — следующее назначение')
    } else {
      assert.equal(next, undefined, stage + ' — этот опрос не может назначить следующий запуск')
      if (state === 'expired') target = null
    }
  }
  return target
}

module.exports = { checkTimerPlan }
