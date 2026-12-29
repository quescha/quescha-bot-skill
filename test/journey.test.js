'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { journey } = require('../skills/quescha-bot/checks/workflow-journey')
const { cursor } = require('../skills/quescha-bot/checks/workflow-route')
const a = { id: 1, first_name: 'Лев' }
const b = { id: 2, first_name: 'Ева' }
const steps = [
  { key: 'home', actor: a, start: true },
  { key: 'home', actor: b, start: true },
  { key: 'question', actor: a, press: 'Новая' },
  { key: 'preview', actor: a, input: 'Чай', values: { item: 'Чай' }, fact: 'count', expected: 0 },
  { key: 'saved', actor: a, press: 'Да', fact: 'count', expected: 1 }
]
const actions = { home: { text: 'Начало', buttons: ['Новая'] }, question: { text: 'Введите товар', buttons: [] },
  preview: { text: '{{item}}', buttons: ['Да'] }, saved: { text: 'Готово', buttons: [] } }
function model (s) {
  assert.ok(!('expected' in s) && !('values' in s))
  if (s.start) return { text: 'Начало', buttons: ['Новая'] }
  if (s.press === 'Новая') return { text: 'Введите товар', buttons: [] }
  if (s.input) return { text: s.input, buttons: ['Да'] }
  return { text: 'Готово', buttons: [] }
}
const facts = { count: reply => Number(reply.text === 'Готово') }
test('one route, two actors, independent effects, frozen inputs and the same step hashes', async () => {
  const source = structuredClone(steps)
  const route = journey(source)
  source[3].input = 'changed'
  const flow = await route.simulate({ actions, model, facts })
  assert.equal(flow.counts.home, 2)
  assert.equal(flow.route.length, 5)
  assert.ok(!JSON.stringify(flow.route).includes('expected'))
  const c = cursor(flow.route)
  const ui = {
    start: (k, actor, v) => { c.next(k, v, { actor }); return { owner: actor.id } },
    press: (k, actor, prior, press, v) => {
      c.next(k, v, { actor, press })
      assert.equal(prior.owner, actor.id)
      return { owner: actor.id, text: press === 'Да' ? 'Готово' : '?' }
    },
    send: (k, actor, input, v) => { c.next(k, v, { actor, input }); return { owner: actor.id, text: input } }
  }
  const last = await route.execute(ui, { actions, facts })
  c.finish()
  assert.equal(last.get('1').text, 'Готово')
  assert.equal(last.get('2').owner, 2)
  await assert.rejects(route.simulate({ actions, model, facts: { count: () => 1 } }), /preview/)
  await assert.rejects(route.simulate({ actions, model, facts: { count: () => 0 } }), /saved/)
  await assert.rejects(route.simulate({ actions, model, facts: {} }), /count/)
  await assert.rejects(route.simulate({ actions, model: () => ({}), facts }), /home/)
  await assert.rejects(route.execute({ start: () => { throw Error('transport') } }, { actions, facts }), /transport/)
})

test('ambiguous action and wrong actor fail before calls, strict full facts cannot be omitted', async () => {
  assert.throws(() => journey([{ ...steps[0], input: 'oops' }]), /одно действие/)
  assert.throws(() => journey([{ ...steps[2], actor: b }]), /предыдущего/)
  const full = { file: { full: 'file' } }
  const row = { key: 'file', actor: a, upload: { name: 'act.pdf', text: '123' } }
  await assert.rejects(journey([row]).simulate({ actions: full, model }), /предметной/)
  const route = journey([{ ...row, fact: 'file', expected: 'act.pdf' }])
  const reads = { file: r => r.name }
  await route.simulate({ actions: full, model: e => e.upload, facts: reads })
  const ui = { upload: (k, actor, doc) => ({ rows: [1], name: doc.name }) }
  assert.deepEqual((await route.execute(ui, { actions: full, facts: reads })).get('1'), [1])
  await assert.rejects(route.execute(ui, { actions: full, facts: { file: () => 'wrong.pdf' } }), /file/)
})

test('batch collects independent errors and returns no partial flows', async () => {
  const { rehearseBatch } = require('../skills/quescha-bot/checks/workflow-journey')
  const cases = [{ mode: 'a' }, { mode: 'b' }, { mode: 'c' }]
  let called = 0
  await assert.rejects(rehearseBatch(cases, item => {
    called++
    return { steps, actions, model, facts: item.mode === 'b' ? facts : {} }
  }), e => e instanceof AggregateError && e.errors.length === 2 && /a:/.test(e.message) && /c:/.test(e.message))
  assert.equal(called, 3)
  await assert.rejects(rehearseBatch([cases[0], cases[0]], () => {}), /уникальный/)
  const flows = await rehearseBatch(cases, () => ({ steps, actions, model, facts }))
  assert.deepEqual([...flows.keys()], ['a', 'b', 'c'])
  assert.notEqual(flows.get('a').route, flows.get('c').route)
})
