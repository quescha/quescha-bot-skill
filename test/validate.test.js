'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { validateExport } = require('../skills/quescha-bot/src/validate')

const starter = () => JSON.parse(fs.readFileSync(path.join(__dirname, '../skills/quescha-bot/assets/starter/bot.json'), 'utf8'))
const codes = result => result.issues.filter(x => x.severity === 'error').map(x => x.code)

test('resolved record menus send only a unique list code and preserve selection after sorting', () => {
  const { checkGeneratorInputs } = require('../skills/quescha-bot/checks/dryrun')
  const rows = [{ key: 'A17', sum: 800 }, { key: 'B02', sum: 2100 }]
  const buttons = [{ action: 'nextmessage', nextMessage: 'step0001', data: 'B02' },
    { action: 'nextdata', nextData: 'A17' }]
  const sample = { field: 'key', rows, buttons, expectedCodes: ['B02', 'A17'] }
  const check = changes => checkGeneratorInputs({ recordButtons: [{ ...sample, ...changes }] })
  assert.doesNotThrow(() => check({ rows: [...rows].reverse() }))
  assert.throws(() => check({ rows: [...rows, { key: 'B02' }] }), /повтор кода/)
  assert.throws(() => check({ rows: [rows[0]] }), /только код/)
  assert.throws(() => check({ rows: [...rows, {}] }), /нет кода/)
  assert.throws(() => check({ buttons: [...buttons].reverse() }), /только код/)
  for (const data of ['2', 'edit~B02', 'B02|2100', '', 'A17']) {
    assert.throws(() => check({ buttons: [{ ...buttons[0], data }, buttons[1]] }), /только код/)
  }
  const long = 'я'.repeat(22)
  assert.throws(() => check({ rows: [{ key: long }], expectedCodes: [long],
    buttons: [{ ...buttons[0], data: long }] }), /65 байт/)
})

test('template output is independent of the file name and the formats read as input', () => {
  const { checkGeneratorInputs } = require('../skills/quescha-bot/checks/dryrun')
  assert.doesNotThrow(() => checkGeneratorInputs({ templateOutputs: ['doc', '.DOCX', 'pdf'] }))
  assert.throws(() => checkGeneratorInputs({ templateOutputs: ['tsv', 'csv', 'xlsx'] }),
    e => ['tsv', 'csv', 'xlsx'].every(ext => e.message.includes(ext)))
})

test('check the same callback family before expansion and in the full export', () => {
  const { checkGeneratorInputs, checkTelegramCallbacks } = require('../skills/quescha-bot/checks/dryrun')
  const button = { action: 'nextmessage', name: '#{labels}', nextMessage: '#{targets}', data: '#{tokens}' }
  const limits = { targets: 8, tokens: 46 }
  const input = { callbackButtons: [button], telegramCallbackBytes: limits,
    callbackSamples: { targets: ['step0001'], tokens: ['x', 'z'.repeat(30)] } }
  const action = { conditions: [{ exitbtn: Array(16).fill(button) }] }
  const whole = { external: [{ name: 'menu', actions: JSON.stringify([action]) }] }
  assert.throws(() => checkGeneratorInputs(input), /67 байт/)
  assert.throws(() => checkTelegramCallbacks(whole, limits), /64 байт \(16\).*67 байт/)
  limits.tokens = 43
  assert.equal(checkTelegramCallbacks(whole, limits).maxBytes, 64)
  limits.tokens = 30
  assert.doesNotThrow(() => checkGeneratorInputs(input))
  assert.deepEqual(checkTelegramCallbacks(whole, limits), { checked: 16, maxBytes: 51 })
  input.callbackSamples.tokens = ['x', 'я'.repeat(16)]
  assert.throws(() => checkGeneratorInputs(input), /tokens.*32 байт/)
  input.callbackSamples.tokens = ['z'.repeat(31)]
  assert.throws(() => checkGeneratorInputs(input), /tokens.*31 байт/)
  delete limits.tokens
  assert.throws(() => checkGeneratorInputs(input), /нет верхней границы/)
})

test('generator checks IDs, field schema and condition operators before expansion', () => {
  const { checkGeneratorInputs } = require('../skills/quescha-bot/checks/dryrun')
  const input = { blockIds: ['qv0001', 'qv000002', 'qv000002'], documents: [
    { mode: 'fields', fields: [{ type: 'column', label: 'Статус', key: 'status' }] }
  ], conditions: ["'#{ready}' = 'yes' AND '#{total}' > '0'"] }
  assert.throws(() => checkGeneratorInputs(input), err =>
    ['qv0001', 'Повтор ID', 'status', 'AND'].every(s => err.message.includes(s)))
  input.blockIds = ['qv000001', 'qv000002']
  input.documents[0].fields[0].key = 'f_status'
  input.conditions[0] = "'#{ready}' = 'yes' & '#{total}' > '0'"
  assert.doesNotThrow(() => checkGeneratorInputs(input))
  input.documents[0].fields.push({ type: 'column', key: 'f_status', label: 'Статус поставки' })
  assert.throws(() => checkGeneratorInputs(input), /повторы/)
})

test('native operators are checked on blocks and non-exit actions, never JS or quoted operands', () => {
  const bot = starter()
  const msg = bot.messages[0]
  const blocks = JSON.parse(msg.message)
  const c = blocks[0].conditionlist[0]
  const expr = "'#{a}' = 'yes' AND '#{b}' = 'no'"
  const native = value => {
    c.cond = value
    msg.message = JSON.stringify(blocks)
    return validateExport(bot).issues.filter(x => x.code === 'E_CONDITION_LOGIC')
  }
  for (const op of ['AND', 'OR', '&&', '||', 'ИЛИ', 'and']) {
    assert.equal(native(expr.replace('AND', op)).length, 1)
  }
  for (const op of ['&', '|']) assert.equal(native(expr.replace('AND', op)).length, 0)
  assert.equal(native("'#{name}' = 'A AND B'").length, 0)
  const action = { action: { value: 'jscode' }, jscode: { data: 'if (a && b) return' },
    conditions: [{ exit: false, cond: expr }] }
  bot.external.push({ id: 731, BotGroupId: bot.groups[0].id, name: 'Проверка', actions: JSON.stringify([action]) })
  assert.ok(native('')[0].path.endsWith('actions[0].conditions[0].cond'))
  action.conditions[0].cond = "'#{name}' = 'A OR B'"
  bot.external.at(-1).actions = JSON.stringify([action])
  assert.deepEqual(native(''), [])
})

function reminder (opts = {}) {
  const bot = starter()
  const message = bot.messages[0]
  const blocks = JSON.parse(message.message)
  const source = opts.orphan ? { ...blocks[0], id: 'orphan00', order: 4, x: 4500, btn: [] } : blocks[0]
  if (opts.orphan) blocks.push(source)
  const reminder = { ...blocks[1], id: 'remind00', name: 'Напоминание', x: 5000, order: blocks.length, btn: [] }
  blocks.push(reminder)
  const call = { label: 'Поставить таймер', value: 521 }
  if (opts.after) source.conditionlist[0].externalafter = call
  else if (!opts.detached) source.externalbefore = { ...call, value: opts.wrongId ? 522 : 521 }
  if (opts.repeat) reminder.externalbefore = call
  if (opts.payment) reminder.acceptpayment = true
  const condition = { exit: true, exittype: 'startmes', startmesnum: reminder.id, startmestime: true, startmestimedata: '1440', ...opts.condition }
  bot.external.push({
    id: 521, name: call.label, BotGroupId: bot.groups[0].id,
    actions: JSON.stringify([{ action: { value: 'data' }, conditions: [condition] }])
  })
  message.message = JSON.stringify(blocks)
  return validateExport(bot)
}

test('direct and delayed starts follow a reachable before/after scenario without a button', () => {
  for (const opts of [{}, { after: true }, { repeat: true }, { condition: { startmestime: false, startmestimedata: '' } },
    { condition: { startmesnum: '5' } }, { after: true, condition: { startmesnum: 5 } }]) {
    assert.deepEqual(reminder(opts).issues, [])
  }
})

test('only enabled, timed reminders on reachable calls add their own edges', () => {
  for (const key of ['backnotify', 'startmesnotify']) {
    const condition = { exittype: 'back', [key]: true, [key + 'num']: 'remind00', [key + 'timedata']: '60' }
    const unreachable = (changes, opts = {}) => reminder({ condition: { ...condition, ...changes }, ...opts })
      .issues.some(i => i.code === 'W_BLOCK_UNREACHABLE' && i.path === 'messages[0].remind00')
    assert.equal(unreachable({}), false)
    assert.equal(unreachable({ [key + 'num']: '5' }, { after: true }), false)
    for (const change of [{ exit: false }, { [key]: false }, { [key + 'timedata']: '' }, { [key + 'num']: '#{dynamic}' }]) {
      assert.equal(unreachable(change), true)
    }
    for (const opts of [{ detached: true, repeat: true }, { wrongId: true }, { orphan: true }]) {
      assert.equal(unreachable({}, opts), true)
    }
    if (key === 'backnotify') {
      assert.equal(unreachable({ backnotifycancel: true }), true)
      assert.equal(unreachable({ exittype: 'startmes', startmesnum: '' }), true)
    }
    assert.ok(reminder({ condition: { ...condition, [key + 'num']: 'absent00' } }).issues.some(i =>
      i.code === 'E_BLOCK_TARGET' && i.path.endsWith('.' + key + 'num')))
  }
})

test('disabled, unused, unreachable, mismatched and self-referencing scenarios do not create entry points', () => {
  for (const opts of [{ condition: { exit: false } }, { condition: { exittype: 'back' } }, { wrongId: true },
    { detached: true }, { orphan: true }, { detached: true, repeat: true }]) {
    assert.ok(reminder(opts).issues.some(i => i.code === 'W_BLOCK_UNREACHABLE' && i.path === 'messages[0].remind00'))
  }
})

test('system starts retain target and payment restrictions', () => {
  for (const startmesnum of ['absent00', '99']) {
    assert.ok(reminder({ condition: { startmesnum } }).issues.some(i =>
      i.code === 'E_BLOCK_TARGET' && i.path === 'external[0].actions[0].conditions[0].startmesnum'))
  }
  assert.ok(codes(reminder({ payment: true })).includes('E_PAYMENT_INCOMING'))
})

test('starter is valid with no warnings', () => {
  const result = validateExport(starter())
  assert.equal(result.ok, true)
  assert.equal(result.errors, 0)
  assert.equal(result.warnings, 0)
})

test('all 18 fields are required', () => {
  const bot = starter()
  delete bot.global
  const result = validateExport(bot)
  assert.ok(codes(result).includes('E_FIELD_MISSING'))
})

test('nested JSON must remain a string', () => {
  const bot = starter()
  bot.messages[0].message = JSON.parse(bot.messages[0].message)
  assert.ok(codes(validateExport(bot)).includes('E_NESTED_JSON_TYPE'))
})

test('broken block reference is rejected', () => {
  const bot = starter()
  const blocks = JSON.parse(bot.messages[0].message)
  blocks[0].btn[0].nextMessage.value = 'absent00'
  bot.messages[0].message = JSON.stringify(blocks)
  assert.ok(codes(validateExport(bot)).includes('E_BLOCK_TARGET'))
})

test('payment callback block cannot have incoming transition', () => {
  const bot = starter()
  const blocks = JSON.parse(bot.messages[0].message)
  blocks[1].acceptpayment = true
  bot.messages[0].message = JSON.stringify(blocks)
  assert.ok(codes(validateExport(bot)).includes('E_PAYMENT_INCOMING'))
})

test('list row length must match headers', () => {
  const bot = starter()
  bot.lists.push({ id: 200001, name: 'Услуги', headers: '["Название","Цена"]', ordernumber: 0, count: null, BotGroupId: 100001 })
  bot.listdata.push({ id: 200002, data: '["Стрижка"]', ListId: 200001 })
  assert.ok(codes(validateExport(bot)).includes('E_LIST_ROW_LENGTH'))
})

test('likely Telegram token is rejected', () => {
  const bot = starter()
  bot.global[0].value = '123456789:' + 'A'.repeat(35)
  assert.ok(codes(validateExport(bot)).includes('E_SECRET_TELEGRAM'))
})

test('overlapping blocks are rejected', () => {
  const bot = starter()
  const blocks = JSON.parse(bot.messages[0].message)
  blocks[1].x = blocks[0].x
  blocks[1].y = blocks[0].y
  bot.messages[0].message = JSON.stringify(blocks)
  assert.ok(codes(validateExport(bot)).includes('E_BLOCK_OVERLAP'))
})

test('only a reachable exit button links to its literal target in the calling message', () => {
  const button = { action: 'nextmessage', nextMessage: 'remind00' }
  const condition = { exittype: 'back', startmesnum: '', exitbtn: [button] }
  const unreachable = opts => reminder({ condition, ...opts }).issues.some(i => i.code === 'W_BLOCK_UNREACHABLE' && i.path === 'messages[0].remind00')
  assert.equal(unreachable({}), false)
  for (const opts of [{ orphan: true }, { detached: true }, { wrongId: true },
    { condition: { ...condition, exit: false } },
    { condition: { ...condition, exitbtn: [{ ...button, nextMessage: '#{targets}' }] } },
    { condition: { ...condition, exitbtn: [{ ...button, action: 'nextdata' }] } }]) {
    assert.equal(unreachable(opts), true)
  }
  assert.ok(codes(reminder({ condition, payment: true })).includes('E_PAYMENT_INCOMING'))
  for (const [nextMessage, code] of [['absent00', 'E_BLOCK_TARGET'], [{ value: 'remind00' }, 'E_ACTION_REF_SHAPE']]) {
    const got = reminder({ condition: { ...condition, exitbtn: [{ ...button, nextMessage }] } })
    assert.ok(got.issues.some(i => i.code === code && i.path.endsWith('.exitbtn[0].nextMessage')))
  }
})
