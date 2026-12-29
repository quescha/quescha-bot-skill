'use strict'

const assert = require('node:assert/strict')

// Scope one model to one bot/channel. Durable data belongs to the driver,
// never to a session. A real restart replaces the entire per-user object.
function sessionModel (step) {
  assert.equal(typeof step, 'function', 'Нужна функция модели')
  const sessions = new Map()
  const key = id => {
    assert.ok((typeof id === 'string' && id.trim()) || Number.isSafeInteger(id), 'Нужен ID участника')
    return String(id)
  }
  function model (event, index) {
    const id = key(event.actor?.id)
    if (event.start === true || event.input === '/start' || !sessions.has(id)) sessions.set(id, {})
    return step(event, index, sessions.get(id))
  }
  model.read = id => structuredClone(sessions.get(key(id)))
  return model
}

module.exports = { sessionModel }
