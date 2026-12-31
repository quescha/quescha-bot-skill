'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
test('list writes and returned keyboards are checked on real transition outputs', () => {
  const { nativeRisks, runTransitions } = require('../skills/quescha-bot/checks/workflow-transitions')
  const list = { type: 'list', oplistaction: { value: 'addrow' }, oplistpoles: [{ pole: 'Срок', value: '#{date}' }] }
  const btn = { name: '#{names}', action: 'nextmessage', data: '#{keys}', nextMessage: 'block001' }
  const output = { operations: [list], conditions: [{ exit: true, exittype: 'back', exitbtn: [btn] }] }
  const values = { names: '["A","B"]', keys: ['a', 'b'], targets: ['block001', 'block001'], date: '2027-05-19' }
  assert.equal(nativeRisks([output], values).length, 2)
  const action = { name: 'prepare', action: { value: 'jscode' },
    jscode: { data: 'Object.assign(varstore,' + JSON.stringify(values) + ')' } }
  const step = { action: 'prepare', scenario: 'pack', writes: {} }
  const messages = []
  runTransitions({ external: [{ name: 'pack', actions: JSON.stringify([action, output]) }] },
    [{ name: 'safe', store: { revision: 1 }, watch: ['revision'], steps: [step, step] }], m => messages.push(m))
  assert.equal(messages.length, 2)
  assert.match(messages[0], /Срок/)
  assert.match(messages[1], /nextMessage/)
  btn.nextMessage = '#{targets}'
  values.date = '19.05.2027'
  assert.deepEqual(nativeRisks([output], values), [])
  assert.deepEqual(nativeRisks([output], { ...values, date: '{"date":"2027-05-19"}' }), [])
  assert.deepEqual(nativeRisks([output], { ...values, date: '2027-05-19T12:00:00' }), [])
  assert.match(nativeRisks([output], { ...values, keys: ['a'] })[0], /data/)
  assert.match(nativeRisks([{ operations: [{ varsave: [{ savetype: { value: 'addrow' },
    poles: [{ pole: 'Срок', value: '2027-05-19' }] }] }] }])[0], /Срок/)
  assert.equal(nativeRisks([{ operations: [{ ...list, oplistaction: { value: 'readrow' } }] }],
    { date: '2027-05-19' }).length, 0)
  const { checkButtonSet } = require('../skills/quescha-bot/checks/dryrun')
  assert.throws(() => checkButtonSet({ ...btn, nextMessage: 'block001' },
    { name: values.names, nextMessage: values.targets, data: values.keys }, 2), /фиксированная/)
})

test('return menus and conditional refusals remain distinct from automatic form questions', () => {
  const { returnedQuestions } = require('../skills/quescha-bot/checks/dryrun')
  const prompt = { id: 'form', text: '[Actions]', answervar: 'temp', externalbefore: { value: 2 },
    conditionlist: [{ nextmessage: { value: 'save' } }] }
  const c = { exit: true, exittype: 'back', exitmes: 'Укажите количество' }
  const check = (changes, block = {}) => returnedQuestions([{ ...prompt, ...block }],
    [{ id: 2, actions: JSON.stringify([{ conditions: [{ ...c, ...changes }] }]) }])
  assert.deepEqual(check({}), ['form'])
  assert.deepEqual(check({ cond: 'denied' }), [])
  assert.deepEqual(check({ exitmes: 'Меню менеджера', exitbtn: [{ name: 'Очередь' }] }), [])
  assert.deepEqual(check({}, { text: 'Укажите количество' }), [])
  assert.deepEqual(check({}, { answervar: '' }), [])
})

test('a dynamic keyboard requires matching arrays and cannot expand one object target', () => {
  const { checkButtonSet } = require('../skills/quescha-bot/checks/dryrun')
  const button = { action: 'nextmessage', nextMessage: '#{targets}', data: '#{keys}' }
  for (const count of [0, 1, 8]) {
    const ids = Array.from({ length: count }, (_, i) => 'item' + i)
    const values = { name: JSON.stringify(ids), data: ids, nextMessage: ids }
    assert.equal(checkButtonSet(button, values, count), count)
    assert.throws(() => checkButtonSet({ ...button, nextMessage: { value: 'item' } }, values, count), /объектная цель/)
    assert.throws(() => checkButtonSet(button, { ...values, data: [...ids, 'extra'] }, count), /data/)
    assert.equal(checkButtonSet({ action: 'nextdata' }, { name: ids, nextData: ids }, count), count)
  }
})
test('changing only the source identifier, revision or unit invalidates the evidence', async () => {
  const { checkEvidence } = require('../skills/quescha-bot/checks/workflow-cases')
  const input = { source: { lot: 'A', form: 'Ф-1', revision: 'И1', unit: 'months', qty: 36 } }
  const spec = { input, expected: true, variants: [
    { id: 'lot', path: 'source.lot', value: 'B', expected: false },
    { id: 'form', path: 'source.form', value: 'Ф-10', expected: false },
    { id: 'revision', path: 'source.revision', value: 'И10', expected: false },
    { id: 'unit', path: 'source.unit', value: 'days', expected: false },
    { id: 'qty', path: 'source.qty', value: 24, expected: false }
  ] }
  const exact = ({ source }) => Object.keys(input.source).every(key => source[key] === input.source[key])
  assert.equal(await checkEvidence(spec, exact), 6)
  await assert.rejects(checkEvidence(spec, ({ source }) => source.form.startsWith('Ф-1') && source.revision.includes('И1')), /revision/)
  await assert.rejects(checkEvidence({ ...spec, variants: [{ ...spec.variants[0], value: 'A' }] }, exact), /не меняет факт/)
  assert.equal(input.source.lot, 'A')
})

test('a local display name alone cannot serve as a Telegram or MAX first_name', () => {
  const { checkSteps } = require('../skills/quescha-bot/checks/workflow-route')
  const actor = { id: 21, имя: 'Олег' }
  const check = () => checkSteps([{ key: 'start', actor }])
  assert.throws(check, /first_name/)
  actor.first_name = actor.имя
  assert.doesNotThrow(check)
  assert.doesNotThrow(() => checkSteps([{ key: 'start', actor: 21 }]))
})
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

const { checkAttachments, checkDocument, checkAssignment } = require('../skills/quescha-bot/checks/workflow-source')
test('an incoming file needs the right question and role before the plan is locked', () => {
  const block = { role: 'Автор', incomingFile: 'proof', stage: 'attach' }
  const proof = { role: block.role, ask: 'Пришлите документ.', source: 'Документ поставщика', example: 'Акт.pdf' }
  const validate = inputs => checkAttachments([block, { role: 'Получатель' }], { inputs })
  assert.throws(() => validate({}), /attach.*proof/)
  assert.throws(() => validate({ proof: { ...proof, role: 'Получатель' } }), /роль/)
  assert.throws(() => validate({ proof: { ...proof, ask: '' } }), /вопрос/)
  assert.equal(validate({ proof }), 1)
})

test('a model match cannot override a conflicting lot, compound ID, unit or quantity', async () => {
  const input = { source: { lot: 'A', model: 'Н-4', form: 'Ф-1', rev: 'И1', qty: 36, unit: 'мес', code: 'Г-99' } }
  const spec = { input, expected: true, identifiers: ['source.form', 'source.rev'], refused: false,
    variants: [['lot', 'B'], ['unit', 'дней'], ['qty', 24], ['qty', 48]].map(([k, value]) =>
      ({ id: k + value, path: 'source.' + k, value, expected: false })) }
  const exact = ({ source }) => Object.keys(input.source).every(k => source[k] === input.source[k])
  assert.equal(await checkDocument(spec, exact), 11)
  await assert.rejects(checkDocument(spec, x => x.source.model === 'Н-4'), /lotB/)
  await assert.rejects(checkDocument(spec, x => exact(x) || x.source.rev === 'И1.10'), /rev\+\.10/)
  await assert.rejects(checkDocument(spec, x => exact(x) || x.source.form === 'Ф-1-10'), /form\+-10/)
  await assert.rejects(checkDocument(spec, x => exact(x) || x.source.qty >= 36), /qty48/)
  await assert.rejects(checkDocument(spec, x => exact(x) || x.source.code === 'Г-99'), /qty24/)
  await assert.rejects(checkDocument(spec, x => x.source.qty === 36), /unitдней/)
})

test('an earlier receipt grants no new delivery or reminder after revocation or reassignment', async () => {
  const receipt = { lot: 'A', rev: 1, assignee: 'E', generation: 4, active: true }
  const sent = { status: 'sent', recipients: ['E'], files: ['A.pdf'], writes: ['attempt'] }
  const none = { status: null, recipients: [], files: [], writes: [] }
  const spec = { input: { current: { ...receipt }, receipt }, expected: sent,
    changes: Object.entries({ lot: 'B', rev: 2, assignee: 'F', generation: 5, active: false })
      .map(([id, value]) => ({ id, path: 'current.' + id, value, expected: none })) }
  const valid = ({ current, receipt }) => Object.keys(receipt).every(k => current[k] === receipt[k]) ? sent : none
  assert.equal(await checkAssignment(spec, valid), 6)
  await assert.rejects(checkAssignment(spec, x => x.current.assignee === 'E' ? sent : none), /generation/)
  await assert.rejects(checkAssignment(spec, x => x.current.active ? valid(x) : { ...none, recipients: ['C'] }), /active/)
  await assert.rejects(checkAssignment(spec, x => ({ ...valid(x), status: 'sent' })), /lot/)
  await assert.rejects(checkAssignment(spec, x => ({ ...valid(x), writes: ['attempt'] })), /rev/)
  await assert.rejects(checkAssignment({ ...spec, expected: { status: 'sent' } }, valid), /адресатов/)
})

test('a duplicate inventory entry cannot replace another item or validate corrupt history', async () => {
  const { checkEvidence } = require('../skills/quescha-bot/checks/workflow-cases')
  const spec = { input: { required: ['a', 'b'], received: ['a', 'b'] }, expected: true,
    variants: ['required', 'received'].map(k => ({ id: k, path: k + '.1', value: 'a', expected: false })) }
  const complete = ({ required, received }) => new Set(required).size === required.length &&
    required.every(k => received.includes(k))
  assert.equal(await checkEvidence(spec, complete), 3)
  await assert.rejects(checkEvidence(spec, x => x.required.every(k => x.received.includes(k))), /required/)
  await assert.rejects(checkEvidence(spec, x => x.required.length === x.received.length), /received/)
})

test('mutations inside a real scope keep the same company, model and neighbouring text', async () => {
  const scope = 'ЗК-17 · Лот 1 · Насосы · Н-4 · И1'
  const input = { scope }
  const spec = { input, expected: true, refused: false,
    identifiers: ['Лот 1', 'И1'].map(token => ({ path: 'scope', token })) }
  const observed = []
  assert.equal(await checkDocument(spec, x => { observed.push(x.scope); return x.scope === scope }), 7)
  assert.ok(observed.includes('ЗК-17 · Лот 1.10 · Насосы · Н-4 · И1'))
  assert.ok(observed.includes('ЗК-17 · Лот 1 · Насосы · Н-4 · И1-10'))
  const weak = x => /Лот 1(?!\d)/u.test(x.scope) &&
    [...x.scope.matchAll(/(И\d+)(?![\d-]|\.\d)/gu)].every(m => m[1] === 'И1')
  await assert.rejects(checkDocument(spec, weak), e =>
    e.message.includes('Лот 1+.10') && e.message.includes('И1+-10'))
  await assert.rejects(checkDocument({ ...spec, input: { scope: scope + ' И1' } }, weak), /точное вхождение/)
  assert.equal(input.scope, scope)
})

test('the original clause must reach both the preview and the saved row', async () => {
  const { checkDecisions } = require('../skills/quescha-bot/checks/workflow-cases')
  const rows = [{ id: 'single', input: ['5.1'], expected: { preview: '5.1', saved: '5.1' } },
    { id: 'ambiguous', input: ['5.1', '5.2'], expected: { choose: true, saved: null } }]
  const select = ids => ids.length === 1 ? { preview: ids[0], saved: ids[0] } : { choose: true, saved: null }
  assert.equal(await checkDecisions(rows, select), 2)
  await assert.rejects(checkDecisions(rows, ids => ({ ...select(ids), saved: 'стр. 1' })), /single/)
  await assert.rejects(checkDecisions(rows, ids => select(ids.slice(0, 1))), /ambiguous/)
})

test('a blocked operation alone does not demonstrate the owner saw the setting error', async () => {
  const { checkDecisions } = require('../skills/quescha-bot/checks/workflow-cases')
  const rows = ['-1', '1.5', '', 'abc', '0'].map((input, i) => ({ id: 'case' + i, input,
    expected: { blocked: i !== 4, ownerExample: i !== 4 ? '24' : null, employeeExample: null } }))
  const inspect = value => /^\d+$/.test(value)
    ? { blocked: false, ownerExample: null, employeeExample: null }
    : { blocked: true, ownerExample: '24', employeeExample: null }
  assert.equal(await checkDecisions(rows, inspect), 5)
  await assert.rejects(checkDecisions(rows, v => ({ ...inspect(v), ownerExample: null })), /case0/)
  await assert.rejects(checkDecisions(rows, v => ({ ...inspect(v), employeeExample: '24' })), /case1/)
})

test('совпадают правила для отдельной даты в списке, в метке документа и в строке цикла', () => {
  const { nativeRisks } = require('../skills/quescha-bot/checks/workflow-transitions')
  const variable = { type: { value: 'variable' }, name: 'day', value: '#{day}' }
  const check = (value, day, type = variable.type) => nativeRisks([{ action: { value: 'createdoc' },
    createdoc: [{ ...variable, type, value }] }], { day })
  assert.match(check('#{day}', '2027-05-12')[0], /createdoc.day/)
  assert.equal(check('2027-05-12', null, 'variable').length, 1)
  assert.deepEqual(check("'#{day}'", '2027-05-12'), [])
  assert.deepEqual(check('#{day}', '12.05.2027'), [])
  assert.deepEqual(check('#{day}', '2027-05-12', 'cond'), [])
  const cycle = { type: 'cycle', name: 'rows', vars: [variable] }
  const rows = day => nativeRisks([{ action: { value: 'createdoc' }, createdoc: [cycle] }], { day })
  assert.match(rows('2027-05-12')[0], /rows.day/)
  assert.deepEqual(rows(['2027-05-12']), [])
  assert.deepEqual(rows('["2027-05-12"]'), [])
  assert.deepEqual(nativeRisks([{ operations: [{ type: 'list', oplistaction: { value: 'addrow' },
    oplistpoles: [{ pole: 'day', value: "'#{day}'" }] }] }], { day: '2027-05-12' }), [])
})

test('только свежий выход предыдущего действия, без подстановки в watch', () => {
  const { runTransitions } = require('../skills/quescha-bot/checks/workflow-transitions')
  const js = (name, data) => ({ name, action: { value: 'jscode' }, jscode: { data } })
  const bot = { external: [{ name: 'flow', actions: JSON.stringify([
    js('input', "varstore.payload = 'confirmed-' + varstore.input; varstore.token = 't-' + varstore.input"),
    js('check', "varstore.ok = varstore.drafts[0] === 'confirmed-42' && varstore.callback === 't-42'")
  ]) }] }
  const seq = { name: 'handoff', store: { ledger: [], input: '42', stale: 'old' }, watch: ['ledger'], steps: [
    { scenario: 'flow', action: 'input', writes: {}, expect: { payload: 'confirmed-42' } },
    { scenario: 'flow', action: 'check', writes: {}, fromPrevious: { drafts: ['payload'], callback: 'token' }, expect: { ok: true } }
  ] }
  assert.equal(runTransitions(bot, [seq])[0].steps, 2)
  for (const invalid of [{ ledger: 'payload' }, { callback: 'stale' }, { callback: 'missing' }]) {
    const x = structuredClone(seq)
    Object.assign(x.steps[1].fromPrevious, invalid)
    assert.throws(() => runTransitions(bot, [x]), /подстановка|Нет нового/)
  }
  const x = structuredClone(seq)
  x.steps[1].set = { callback: 't-42' }
  assert.throws(() => runTransitions(bot, [x]), /подстановка/)
})
