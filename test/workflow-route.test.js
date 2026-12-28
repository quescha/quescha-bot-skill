'use strict'

const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const { rehearse, compile, cursor } = require('../skills/quescha-bot/checks/workflow-route')

function example () {
  return {
    actions: {
      menu: { text: 'Выбор', buttons: ['К делу {{id}}'] },
      price: { text: 'Итог {{amount}}', buttons: ['Закрыть'] },
      denied: { full: 'refusal' }
    },
    drive: async step => {
      for (const id of [1, 2]) {
        await step('menu', { actor: 7, input: String(id), values: { id } })
        await step('price', { actor: 7, press: 'К делу ' + id, values: { amount: id * 10 } })
      }
      await step('denied', { actor: 8, check: x => x.writes === 0 && x.files === 0 })
    },
    model (key, { input, press }) {
      if (key === 'menu') return { text: 'Выбор', buttons: ['К делу ' + input] }
      if (key === 'price') return { text: 'Итог ' + Number(press.slice(-1)) * 10, buttons: ['Закрыть'] }
      return { writes: 0, files: 0 }
    }
  }
}

test('route derives repeated calls from actual model steps, validates actor, input and order', async () => {
  const { actions, route, counts, routeDigest } = await rehearse(example())
  assert.deepEqual(counts, { menu: 2, price: 2, denied: 1 })
  assert.equal(compile(actions, route).digest, routeDigest)
  const actor = { id: 7 }, c = cursor(route)
  for (const id of [1, 2]) {
    assert.deepEqual(c.next('menu', undefined, { actor, input: String(id) }), { id })
    c.next('price', undefined, { actor, press: 'К делу ' + id })
  }
  c.next('denied')
  c.finish()
  assert.throws(() => cursor(route).next('price'))
  assert.throws(() => cursor(route).next('menu', undefined, { actor, input: '2' }))
  assert.throws(() => cursor(route).next('menu', { id: 3 }, { actor, input: '1' }))
  assert.throws(() => cursor(route).finish())
  assert.throws(() => compile(actions, [{ ...route[0], values: {} }]), /нет значения/)
  assert.throws(() => compile(actions, [route[0], { ...route[1], actor: 8 }]), /кнопки/)
})

test('broken local preparation or model cannot produce a valid route', async () => {
  for (const bad of ['reply', 'unbound']) {
    const x = example()
    x.actions.menu.text = '{{' + bad + '}}'
    await assert.rejects(rehearse(x), /нет значения/)
  }
  const wrong = example()
  wrong.actions.price.text = 'Цена 1'
  await assert.rejects(rehearse(wrong), /эталона/)
  await assert.rejects(rehearse({ ...example(), drive: s => s('menu', { actor: 7, input: undefined }) }), /ввод/)
  await assert.rejects(rehearse({ ...example(), drive: s => s('denied', { actor: 8 }) }), /проверка/)
  await assert.rejects(rehearse({ ...example(), drive: async s => {
    try { await s('wrong', {}) } catch {}
  } }), /Незавершённая/)
  await assert.rejects(rehearse({ ...example(), drive: async () => {} }), /Пустой/)
})

test('independent groups preserve source order, duplicate inputs and bad units fail', async () => {
  const { independentGroups } = require('../skills/quescha-bot/checks/workflow-route')
  const group = rows => independentGroups(rows, x => x[0], x => x)
  assert.deepEqual(group(['a1', 'b1', 'a2']).map(g => g.items), [['a1', 'a2'], ['b1']])
  assert.throws(() => group(['a1', 'a1']), /повтор/)
  const cases = [{ id: 'ok', input: 'kg', expected: true }, { id: 'bad-unit', input: 'm', expected: false }]
  await assert.rejects(rehearse({ ...example(), cases, evaluate: () => true }), /bad-unit/)
  await rehearse({ ...example(), cases, evaluate: unit => unit === 'kg' })
})

test('workspace rehearses registered paths before named assertions and preserves lock', async t => {
  const { workflow } = require('../skills/quescha-bot/checks/workflow-coverage')
  const { runTests } = require('../skills/quescha-bot/src/workspace')
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'q-route-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const write = (n, x) => fs.writeFileSync(path.join(root, n), typeof x === 'string' ? x : JSON.stringify(x))
  const matrix = { ...require('../skills/quescha-bot/references/coverage-example.json') }
  const requirements = matrix.contracts.map(c => ({ id: c.outcome, test: c.id, mutation: c.id, description: c.quote }))
  const context = { requirements, design: requirements }
  matrix.rehearsal = { smoke: 'quick', full: 'quick' }
  write('coverage.json', matrix)
  assert.throws(() => workflow(root, context, 'lock'), /rehearsal/)
  matrix.rehearsal.full = requirements[0].test
  write('coverage.json', matrix)
  assert.throws(() => workflow(root, context, 'lock'), /human/)
  matrix.human = { roles: [{ name: 'Мастер', entry: 'Чат', next: 'Результат', button: 'OK' }], inputs: {} }
  write('coverage.json', matrix)
  workflow(root, context, 'lock')
  write('bot.config.json', { requirements, coverageRequired: true })
  write('tests.js', "module.exports=" + JSON.stringify([requirements[0].test, 'quick']) +
    ".map(name=>({name, rehearsal:b=>({actions:{home:{text:'A',buttons:['OK']}},drive:async s=>{await s('home',{actor:1,as:'Мастер'});await s('home',{actor:1,press:'OK'})},model:()=>({text:b.text,buttons:['OK']})}),run:(b,a)=>a.ok(b.valid)}))")
  await assert.rejects(runTests(root, { text: 'B' }), /эталона/)
  const result = await runTests(root, { text: 'A', valid: true })
  assert.equal(result.ok, true)
  assert.equal(result.rehearsal.length, 2)
  assert.equal(result.results[0].name, 'quick')
  assert.equal((await runTests(root, { text: 'A', valid: false })).failed, 2)
  matrix.rehearsal.smoke = 'another'
  write('coverage.json', matrix)
  await assert.rejects(runTests(root, { text: 'A' }), /план/)
})
