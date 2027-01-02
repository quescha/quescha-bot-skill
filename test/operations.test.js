'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { rehearseScripts, executeScript } = require('../skills/quescha-bot/checks/workflow-script')
const { manual, comparison, evaluate } = require('../skills/quescha-bot/checks/workflow-operations')

const home = { text: 'Отправить?', buttons: ['Да'] }
const done = { text: 'Готово', buttons: ['В меню'] }
function state (step) {
  return { actors: { a: { id: 11 } }, steps: [
    { actor: 'a', key: 'start', start: true, screen: home },
    { actor: 'a', key: 'confirm', press: 'Да', screen: done, ...step }
  ] }
}
const model = (spec, factory) => rehearseScripts([{ mode: 'sample', spec }], factory)

test('changes are measured against immutable snapshots, missing data and overflow fail', async () => {
  const spec = state({ rules: [
    { path: 'orders', op: 'sum', field: 'amount', delta: 22 },
    { path: 'orders', op: 'sum', field: 'amount', sameAs: 'total' },
    { path: 'orders', op: 'unique', field: 'id', equals: true },
    { path: 'orders', op: 'count', equals: 2 },
    { path: 'orders', op: 'values', field: 'id', equals: [1, 2] }
  ] })
  const create = id => () => {
    const orders = [{ id: 1, amount: 8 }]
    return { readers: { orders: () => orders, total: () => 30 }, model (e) {
      if (e.start) return home
      orders.push({ id, amount: 22 })
      return done
    } }
  }
  await model(spec, create(2))
  await assert.rejects(model(spec, create(1)), /orders/)
  assert.throws(() => evaluate([{ path: 'list', op: 'sum', equals: 1 }], {}, { list: [Number.MAX_SAFE_INTEGER, 1] }), /переполнения/)
  assert.throws(() => evaluate([{ path: 'x', equals: 1 }], {}, {}), /Нет наблюдения/)
})

test('remote provider: exact calls, fallback without writes, forbidden repeated request', async () => {
  const call = { request: { invoice: 4 }, status: 'rejected' }
  const spec = state({ remote: { log: 'calls', calls: [call] }, unchanged: ['journal'] })
  const create = n => () => {
    const calls = []
    return { readers: { calls: () => calls, journal: () => [] }, model (e) {
      if (e.start) return home
      for (let i = 0; i < n; i++) calls.push({ request: { invoice: 4 }, status: 'rejected' })
      return done
    } }
  }
  await model(spec, create(1))
  for (const n of [0, 2]) await assert.rejects(model(spec, create(n)), /запрос/)
  spec.steps[1].remote.calls = []
  await model(spec, create(0))
})

test('independent transport timeout is held, verified and drained, late writes fail', async () => {
  const spec = state({ unchanged: ['journal'], remote: { log: 'requests',
    calls: [{ request: 'invoice', status: 'timeout' }],
    timeout: { adapter: 'transport', limitMs: 5, delayMs: 60 } } })
  async function run (lateWrite) {
    const journal = [], requests = []
    let hold, removed = false
    const ui = { start: () => [], press: async () => {
      hold()
      await new Promise(resolve => setTimeout(resolve, 12))
      requests.push({ request: 'invoice', status: 'timeout' })
      return 'timed-out'
    } }
    const readers = { journal: () => journal, requests: () => requests, transport: () => ({
      install (fn) { hold = fn; return () => { removed = true } },
      verify: value => value === 'timed-out',
      drain () { if (lateWrite) journal.push('late'); return true }
    }) }
    try { await executeScript(spec, 'tg', ui, readers) } finally { assert.ok(removed) }
  }
  await run(false)
  await assert.rejects(run(true), /Запоздалый/)
})

test('one last slot: both winners, changed history, double success, lost draft', async () => {
  const spec = { actors: { a: { id: 1 }, b: { id: 2 } }, steps: [
    { actor: 'a', key: 'first', start: true, screen: home, save: 'left' },
    { actor: 'b', key: 'second', start: true, screen: home, save: 'right' }
  ], race: { key: 'paired', buttons: [{ actor: 'a', from: 'left', press: 'Да' }, { actor: 'b', from: 'right', press: 'Да' }],
    journal: 'journal', drafts: 'drafts', status: 'response', records: [{ owner: 1 }, { owner: 2 }], result: 'protected' } }
  const prepare = defect => (_, channel) => {
    const journal = [{ owner: 0 }], drafts = ['a', 'b']
    return { model: () => home, readers: { journal: () => journal, drafts: () => drafts, response: x => x },
      race (branches) {
        const win = channel === 'tg' ? 0 : 1
        journal.push({ owner: branches[win].actor.id })
        if (defect === 'history') journal[0].owner = -1
        if (defect === 'draft') drafts[1 - win] = null
        return branches.map((_, i) => i === win || defect === 'double' ? 'saved' : 'full')
      } }
  }
  const flow = (await model(spec, prepare())).get('sample')
  assert.equal(flow.actions.paired.full, 'concurrent')
  assert.equal(flow.scriptResults.max.protected.saved, 1)
  for (const defect of ['double', 'history', 'draft']) await assert.rejects(model(spec, prepare(defect)))
  spec.race.buttons[1].from = 'left'
  await assert.rejects(model(spec, prepare()), /сохранённая кнопка/)
})

test('four traces with identical inputs and protected decisions, only verified steps count', async () => {
  const ops = [{ id: 'enter', role: 'Автор', step: 'input' }, { id: 'confirm', role: 'Автор', step: 'verify', protected: true }]
  const traces = []
  for (const variant of ['before', 'after']) for (const channel of ['telegram', 'max']) {
    const trace = manual(ops)
    if (variant === 'before') trace.record({ id: 'enter', role: 'Автор', key: 'qty' })
    const spec = state({ work: { id: 'confirm', role: 'Автор', key: 'confirm' }, expect: { saved: true } })
    let saved = false
    await executeScript(spec, channel === 'telegram' ? 'tg' : channel, {
      start: () => [], press: () => { saved = true; return [] }, work: op => trace.record(op)
    }, { saved: () => saved })
    traces.push({ variant, trace: trace.finish({ channel, inputs: [{ count: 1 }], result: { saved },
      fixtureSHA256: 'f'.repeat(64), archiveSHA256: (variant === 'before' ? 'a' : 'b').repeat(64) }) })
  }
  assert.equal(comparison(traces, ops, 'input').max.removedOnStep, 1)
  assert.throws(() => comparison(traces.slice(1), ops, 'input'))
  traces[3].trace.result.saved = false
  assert.throws(() => comparison(traces, ops, 'input'))
})

test('real smoke stages read after each step and distinguish the independent approver', async () => {
  const { checkCycle } = require('../skills/quescha-bot/checks/workflow-smoke')
  const spec = { actors: { a: { id: 1 }, b: { id: 2 } }, steps: [
    { key: 'submit', actor: 'a', start: true, screen: home },
    { key: 'self', actor: 'a', press: 'Да', screen: done },
    { key: 'approve', actor: 'b', start: true, screen: done },
    { key: 'report', actor: 'a', press: 'В меню', screen: home }
  ], smoke: { route: 'decision', author: 'a', reviewer: 'b', key: 'case', marker: 'BUSINESS_DONE',
    ends: { submit: 'submit', rejectSelf: 'self', decide: 'approve', report: 'report' },
    expected: { saved: { paid: false }, rejected: { denied: true }, decided: { paid: true }, report: { total: 1 } } } }
  function init (bad) {
    const record = { key: 'case', author: 1, data: { paid: false } }
    const act = key => {
      if (key === 'approve') { record.data.paid = true; record.reviewer = 2 }
      if (bad && key === 'self') record.data.paid = true
      return ['submit', 'report'].includes(key) ? home : done
    }
    return { readers: { smokeRead: () => record, smokeRejected: screen => ({ denied: screen.text === 'Готово' }),
      smokeReport: () => ({ key: 'case', data: { total: Number(record.data.paid) } }) },
    model: e => act(e.key), ui: { start: act, press: act } }
  }
  const examples = [{ mode: 'smoke', spec }]
  await rehearseScripts(examples, () => init(false))
  await assert.rejects(rehearseScripts(examples, () => init(true)))
  for (const bad of [false, true]) {
    const { readers, ui } = init(bad)
    const stages = await executeScript(spec, 'tg', ui, readers)
    if (bad) await assert.rejects(checkCycle(stages))
    else assert.equal((await checkCycle(stages)).independent, true)
  }
})

test('file sent in response to an upload keeps the receipt and original transport rows', async () => {
  const rows = [{ id: 1 }]
  const spec = state({})
  spec.steps[1] = { actor: 'a', key: 'upload', upload: { name: 'one.pdf' }, screen: { full: 'file' },
    expect: { proof: 'checked' }, file: { read: 'out', name: 'out.csv', text: '1', to: 11 } }
  let deliveries = 0
  const ui = { start: () => [], upload: () => ({ rows, proof: 'checked' }),
    file (actual, files, check) {
      assert.equal(actual, rows)
      assert.equal(files[0].name, check.name)
      deliveries++
    } }
  await executeScript(spec, 'tg', ui, { proof: x => x.proof,
    out: result => { assert.equal(result.rows, rows); return [{ name: 'out.csv' }] } })
  assert.equal(deliveries, 1)
})

test('the same order may have distinct operations but only one confirmation per operation', () => {
  const trace = manual([{ id: 'entry', role: 'a' }, { id: 'confirm', role: 'b' }])
  trace.record({ id: 'entry', role: 'a', key: 'order17' })
  trace.record({ id: 'confirm', role: 'b', key: 'order17' })
  assert.throws(() => trace.record({ id: 'confirm', role: 'b', key: 'order17' }))
})
