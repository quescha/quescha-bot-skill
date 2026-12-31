'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { family, table, execute } = require('../skills/quescha-bot/assets/examples/route-table')
const actors = { customer: { id: 7, first_name: 'Лев' } }
const home = { key: 'menu', actor: 'customer', start: true, screen: { text: 'Запись', buttons: ['Время'] } }
const show = { key: 'select', actor: 'customer', press: 'Время', screen: { text: 'Введите время', buttons: [] } }
function describe ({ input, text }) {
  return { actors, rows: [home, show,
    { key: 'answer', actor: 'customer', input, screen: { text, buttons: [] }, fact: 'writes', expected: 0 },
    { key: 'menu', actor: 'customer', start: true }] }
}
const cases = [{ mode: 'valid', input: '09:00', text: 'Подтвердите' }, { mode: 'invalid', input: '-', text: 'Повторите' }]
const setup = () => ({
  model (event) {
    assert.ok(!('screen' in event) && !('expected' in event))
    if (event.start) return { text: 'Запись', buttons: ['Время'] }
    if (event.press) return { text: 'Введите время', buttons: [] }
    return { text: event.input === '09:00' ? 'Подтвердите' : 'Повторите', buttons: [] }
  },
  facts: { writes: () => 0 }
})
test('shared steps, distinct screens and fresh independent model per case', async () => {
  let calls = 0
  const flows = await family(cases, describe, () => { calls++; return setup() })
  assert.equal(calls, 2)
  assert.equal(flows.get('valid').counts.menu, 2)
  assert.notEqual(flows.get('valid').routeDigest, flows.get('invalid').routeDigest)
  const broken = cases.map(x => ({ ...x, text: 'Ошибочный эталон' }))
  await assert.rejects(family(broken, describe, setup), e => e.errors.length === 2)
  assert.throws(() => table([home, { ...home, screen: show.screen }], actors), /другой эталон/)
  assert.throws(() => table([home]), /Нет участника/)
})
test('native driver reads its own effects and never executes the model', async () => {
  const keys = []
  const record = k => { keys.push(k); return [] }
  const ui = { start: record, press: record, send: record }
  await execute(ui, describe(cases[0]), { writes: () => 0 })
  assert.deepEqual(keys, ['menu', 'select', 'answer', 'menu'])
  await assert.rejects(execute(ui, describe(cases[0]), { writes: () => 1 }), /writes/)
})
