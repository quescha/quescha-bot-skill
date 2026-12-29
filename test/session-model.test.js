'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { journey } = require('../skills/quescha-bot/checks/workflow-journey')
const { sessionModel } = require('../skills/quescha-bot/checks/workflow-session')

test('Restart isolates actors, discards the old object and does not mutate the durable store', () => {
  const actor = { id: 8 }
  const step = (event, _, vars) => {
    if (event.input && event.input !== '/start') vars.data = { value: event.input }
    return vars
  }
  const model = sessionModel(step)
  const other = sessionModel(step)
  const old = model({ actor, input: 'one' })
  model({ actor: { id: 9 }, input: 'two' })
  other({ actor, input: 'other channel' })
  model({ actor: { id: '8' }, start: true })
  old.data.value = 'late update'
  assert.deepEqual(model.read(8), {})
  const snapshot = model.read(9)
  snapshot.data.value = 'tampered'
  assert.equal(model.read(9).data.value, 'two')
  assert.equal(other.read(8).data.value, 'other channel')
  model({ actor: { id: 9 }, input: '/start' })
  assert.deepEqual(model.read(9), {})
  assert.throws(() => model({ actor: {} }), /ID/)
})

test('Rehearsal rejects a draft kept only in the dialogue and accepts a scoped reload', async () => {
  const actor = { id: 7 }
  const actions = {
    home: { text: 'Меню', buttons: ['Черновик'] },
    edit: { text: 'Продолжить', buttons: [] }
  }
  const route = journey([
    { key: 'home', actor, start: true },
    { key: 'edit', actor, input: 'Д-47' },
    { key: 'home', actor, start: true },
    { key: 'edit', actor, press: 'Черновик', fact: 'draft', expected: 'Д-47' }
  ])
  function simulate (persist) {
    const rows = new Map()
    const model = sessionModel((event, index, vars) => {
      const key = String(event.actor.id)
      if (event.start) return { text: 'Меню', buttons: ['Черновик'] }
      if (event.input) {
        vars.contract = event.input
        if (persist) rows.set(key, vars.contract)
      }
      if (event.press && rows.has(key)) vars.contract = rows.get(key)
      return { text: 'Продолжить', buttons: [] }
    })
    return route.simulate({ actions, model, facts: { draft: () => model.read(actor.id).contract } })
  }
  await assert.rejects(simulate(false), /нет наблюдения draft/)
  const flow = await simulate(true)
  assert.equal(flow.route.length, 4)
})
