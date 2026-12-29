'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
test('Telegram callback limits count UTF-8, native wrapper and every substituted value', () => {
  const { checkTelegramCallbacks } = require('../skills/quescha-bot/checks/dryrun')
  const button = { action: 'nextmessage', nextMessage: { label: 'Go', value: 'cm000001' }, data: '#{key}я#{key}' }
  const check = limits => checkTelegramCallbacks({ messages: [{ message: JSON.stringify([{ btn: [button] }]) }] }, limits)
  assert.deepEqual(check({ key: 20 }), { checked: 1, maxBytes: 64 })
  assert.throws(() => check({}), /key/)
  button.data += '!'
  assert.throws(() => check({ key: 20 }), /65 байт/)
  button.nextMessage = 'cm000001'
  assert.equal(check({ key: 20 }).maxBytes, 64)
  const bulk = { action: 'nextdata', nextData: '#{choices}' }
  const bot = { external: [{ actions: JSON.stringify([{ conditions: [{ sendtobtn: [bulk] }] }]) }] }
  assert.equal(checkTelegramCallbacks(bot, { choices: 56 }).maxBytes, 64)
  assert.throws(() => checkTelegramCallbacks(bot, { choices: 57 }), /65 байт/)
})
test('literal routes require a unique link to the expected block after a write', () => {
  const { checkRouteTargets } = require('../skills/quescha-bot/checks/dryrun')
  const ok = { cond: '#{route} = saved', nextmessage: { value: 'inbox' } }
  const fallback = { cond: '', nextmessage: { value: 'refused' } }
  const check = (...links) => checkRouteTargets({ id: 'commit', conditionlist: [fallback, ...links] }, 'route', { saved: 'inbox' })
  check(ok)
  assert.throws(() => check(), /commit.*saved/)
  assert.throws(() => check(ok, ok), /commit.*saved/)
  assert.throws(() => check({ ...ok, nextmessage: fallback.nextmessage }), /commit.*saved/)
})
const { runTransitions, takeInput, requiredCases } = require('../skills/quescha-bot/checks/workflow-transitions')
const { checkSteps, rehearse } = require('../skills/quescha-bot/checks/workflow-route')

const action = (name, data) => ({ name, action: { value: 'jscode' }, jscode: { data } })
const fixture = (view = '') => ({ external: [{ name: 'Invoice', actions: JSON.stringify([
  action('Number', takeInput.toString() + ';const c=JSON.parse(varstore.ctx); c.form.ref=takeInput(varstore,"incoming"); varstore.ctx=JSON.stringify(c)'),
  action('Amount', 'const c=JSON.parse(varstore.ctx); c.form.sum=varstore.incoming; varstore.ctx=JSON.stringify(c)'),
  action('View', 'const c=JSON.parse(varstore.ctx);' + view + ';varstore.screen=c.form.ref;varstore.ctx=JSON.stringify(c)')
]) }] })
const data = () => [{
  name: 'invoice', store: { ctx: JSON.stringify({ form: { ref: '', sum: '' } }) }, watch: ['ctx.form'],
  steps: [
    { scenario: 'Invoice', action: 'Number', set: { incoming: 'INV-37' }, writes: { 'ctx.form.ref': 'INV-37' }, expect: { incoming: '' } },
    { scenario: 'Invoice', action: 'Amount', set: { incoming: '415.00' }, writes: { 'ctx.form.sum': '415.00' } },
    { scenario: 'Invoice', action: 'View', writes: {}, expect: { screen: 'INV-37' } },
    { scenario: 'Invoice', action: 'View', writes: {}, expect: { screen: 'INV-37' } }
  ]
}]

test('sequential compiled JS: keep the document reference through amount entry and two previews', () => {
  const cases = data()
  requiredCases(['invoice'], cases)
  assert.deepEqual(runTransitions(fixture(), cases), [{ name: 'invoice', steps: 4 }])
  assert.deepEqual(cases, data())
  for (const code of ['if(varstore.incoming)c.form.ref=varstore.incoming', 'delete c.form.ref', 'c.form.hidden=1']) {
    assert.throws(() => runTransitions(fixture(code), cases), /шаг 3.*ctx.form\./)
  }
  const actual = fixture()
  const actions = JSON.parse(actual.external[0].actions)
  actions[1].jscode.data += ';varstore.ctx=JSON.stringify({form:{sum:"415.00",ref:"changed"}})'
  actual.external[0].actions = JSON.stringify(actions)
  assert.throws(() => runTransitions(actual, cases), /шаг 2.*ctx.form.ref/)
})

test('compiled JS: no replacement by fixtures, missing action, timeout or skipped required case', () => {
  assert.throws(() => requiredCases(['absent'], data()), /absent/)
  assert.throws(() => requiredCases(['one', 'one']), /transitionChecks/)
  assert.throws(() => requiredCases(['invoice'], undefined), /invoice/)
  const cases = data()
  cases[0].steps[2].set = { ctx: '{}' }
  assert.throws(() => runTransitions(fixture(), cases), /через set/)
  delete cases[0].steps[2].set
  cases[0].steps[2].action = 'Unknown'
  assert.throws(() => runTransitions(fixture(), cases), /Unknown/)
  assert.throws(() => runTransitions(fixture('while (true) {}'), data()), /timed out/)
  const store = { amount: 0 }
  assert.equal(takeInput(store, 'amount'), 0)
  assert.throws(() => takeInput(store, 'amount'), /Нет нового ввода/)
})

test('check the actual event array before calling any model and match it to the route', async () => {
  const steps = [{ key: 'open', actor: { id: 1 }, event: { start: true } }, { key: 'next', actor: 1 }]
  const screen = { text: 'OK', buttons: ['Next'] }
  let started = false
  const options = { actions: { open: screen, next: screen }, steps, required: ['event'],
    drive: async step => { started = true; await step('open', { actor: 1 }); await step('next', { actor: 1, press: 'Next' }) },
    model: () => screen }
  await assert.rejects(rehearse(options), /steps\[1\].*event/)
  assert.equal(started, false)
  steps[1].event = { press: 'Next' }
  assert.equal(checkSteps(steps, ['event']), steps)
  assert.throws(() => checkSteps(steps, ['event.start']), /event.start/)
  await rehearse(options)
  steps[1].actor = 2
  await assert.rejects(rehearse(options), /исходными steps/)
})
