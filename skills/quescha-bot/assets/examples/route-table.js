'use strict'

// One declaration per visible screen. Repeated steps may reuse its key.
// No UI replies are derived from the implementation under test.
const assert = require('node:assert/strict')
const { defineScreen, journey, rehearseBatch } = require('../../checks/workflow-journey')

function table (rows, actors = {}) {
  assert.ok(Array.isArray(rows) && rows.length, 'Нужны шаги маршрута')
  const actions = {}
  const steps = rows.map(({ screen, ...step }) => {
    if (typeof step.actor === 'string') {
      assert.ok(Object.hasOwn(actors, step.actor), 'Нет участника ' + step.actor)
      step.actor = actors[step.actor]
    }
    if (screen !== undefined) defineScreen(actions, step.key, screen)
    assert.ok(Object.hasOwn(actions, step.key), 'Нет экрана ' + step.key)
    return structuredClone(step)
  })
  return { actions, steps }
}

// Run a family of independent cases. The same describe function may supply
// the native route. State and observations must be provided separately.
async function family (cases, describe, setup) {
  return rehearseBatch(cases, async example => {
    const { rows, actors } = await describe(structuredClone(example))
    const { model, facts, human } = await setup(example)
    return { ...table(rows, actors), model, facts, human }
  })
}

async function execute (ui, description, facts) {
  const { actions, steps } = table(description.rows, description.actors)
  return journey(steps).execute(ui, { actions, facts })
}

module.exports = { table, family, execute }
