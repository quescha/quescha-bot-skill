'use strict'

const assert = require('node:assert/strict')
const { performance } = require('node:perf_hooks')

// One counter per sequential series. Never use an estimate as a timeout,
// a reason to skip an operation or evidence that a scenario passed.
function runProgress (total, now = () => performance.now()) {
  assert.ok(Number.isSafeInteger(total) && total > 0, 'Укажите число операций в серии')
  const start = now()
  let done = 0
  return function completed () {
    assert.ok(done < total, 'В серии больше операций, чем запланировано')
    done++
    const elapsed = Math.max(0, now() - start)
    const remainingMs = done === total ? 0 : done < 2 ? null : Math.ceil(elapsed * (total - done) / done)
    return { done, total, elapsedMs: Math.round(elapsed), remainingMs }
  }
}

module.exports = { runProgress }
