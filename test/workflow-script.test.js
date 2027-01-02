'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const script = require('../skills/quescha-bot/checks/workflow-script')
const sample = require('../skills/quescha-bot/assets/examples/approval-steps')
const copy = () => structuredClone(sample)
const rows = steps => [{ mode: 'approval', spec: steps }]

function setup (_, channel, bug) {
  let access = true, sent = false
  const journal = [], request = { status: 'pending' }
  const readers = { access: () => access, journal: () => journal, request: () => request, deliveries: reply => reply.sent }
  function model (event) {
    assert.ok(!event.screen && !event.expect && !event.values)
    if (event.key === 'offer') return { text: 'Заявка №7 · ' + (channel === 'max' ? 'MAX' : 'Telegram'), buttons: ['Одобрить'] }
    if (event.key === 'admin') return { text: 'Доступ Ирины', buttons: ['Отозвать'] }
    if (event.key === 'remove') {
      access = false
      journal.push({ action: 'revoked', by: event.actor.id })
      return { text: 'Доступ отозван', buttons: ['В меню'] }
    }
    if (bug === 'write') journal[0].by = event.actor.id
    if (bug === 'wrong') request.status = 'approved'
    return { text: 'Доступ отозван', buttons: ['В меню'] }
  }
  function clock (stage, at) {
    assert.ok(at.instant.includes('+03:00'))
    const empty = sent
    sent = true
    return { sent: empty && bug !== 'duplicate' ? [] : [{ to: 32, text: 'Заявка №7 ждёт проверки' }] }
  }
  return { readers, model, clock }
}

test('one table, independent role bindings, two models and separate system stages', async () => {
  const flows = await script.rehearseScripts(rows(sample), setup)
  const flow = flows.get('approval')
  assert.equal(flow.route[0].actor, 31)
  assert.equal(flow.variant.alternate[0].actor, 71)
  assert.equal(flow.route[3].press, 'Одобрить')
  assert.equal(flow.variant.alternate[0].values.channel, 'MAX')
  assert.deepEqual(flow.system, { 'clock.tick': ['due', 'repeat'] })
  assert.equal(flow.route.length, 4)
})

test('driver replays only the original rows, checks state, final result and clock', async () => {
  const { readers, model, clock } = setup('', 'max')
  const seen = []
  const issued = { callback: 'real-v1' }
  const original = [issued]
  const ui = {
    start (key, actor, values) {
      if (key === 'offer') {
        assert.equal(actor.id, 71)
        assert.equal(values.channel, 'MAX')
        return original
      }
      original[0] = { callback: 'replaced' }
      return [{ callback: 'owner' }]
    },
    press (key, actor, reply, press) {
      assert.equal(reply[0].callback, key === 'old' ? 'real-v1' : 'owner')
      if (key === 'old') assert.equal(reply[0], issued)
      model({ key, actor, press })
      return []
    },
    async tick (stage, verify, at) {
      seen.push(stage)
      assert.equal(await verify(clock(stage, at)), true)
    }
  }
  assert.deepEqual(await script.executeScript(sample, 'max', ui, readers), { status: 'pending' })
  assert.deepEqual(seen, ['due', 'repeat'])
})

test('mutation of original rows, wrong approval and repeated delivery all reported for both channels', async () => {
  await assert.rejects(script.rehearseScripts(['write', 'wrong', 'duplicate'].map(mode => ({ mode, spec: sample })),
    (mode, channel) => setup(mode, channel, mode)), e => e.errors.length === 6 &&
    /изменено journal/.test(e.message) && /request.status/.test(e.message) && /deliveries/.test(e.message))
})

test('missing fields and unknown actions cannot pass silently', async () => {
  for (const [change, pattern] of [
    [x => { x.steps[3].expect = { 'request.nonexistent': 'pending' } }, /Нет фактического поля/],
    [x => { x.steps[3].actor = 'owner' }, /сохранённой кнопки/],
    [x => { x.steps[3].from = 'lost' }, /сохранённой кнопки/],
    [x => { x.steps[1].unexpected = 1 }, /неизвестное поле/],
    [x => { x.steps[2].append.journal[0].by = 88 }, /изменена история/],
    [x => { delete x.steps[0].values.channel.$channel.max }, /оба значения/],
    [x => { x.steps[4].at.day = '2027-01-11' }, /День аккаунта/],
    [x => { x.steps[5].tick = 'due' }, /уникальные/],
    [x => { x.steps[3].result.status = 'request.__proto__' }, /Недопустимый/]
  ]) {
    const spec = copy()
    change(spec)
    await assert.rejects(script.rehearseScripts(rows(spec), setup), pattern)
  }
})

test('upload, input and press use the expected participant and original file proof', async () => {
  const screen = { text: 'ОК', buttons: ['Далее'] }
  const spec = { actors: { a: { id: 3 } }, steps: [
    { key: 'home', actor: 'a', start: true, screen },
    { key: 'input', actor: 'a', input: '42', screen },
    { key: 'file', actor: 'a', upload: { name: 'one.pdf' }, screen, expect: { proof: 'verified' } },
    { key: 'next', actor: 'a', press: 'Далее', screen }
  ] }
  let called = 0
  const driver = { start: () => [], send (k, a, input) { assert.equal(input, '42') },
    upload: () => ({ rows: ['message'], proof: 'verified' }),
    press (k, a, reply) { assert.deepEqual(reply, ['message']); called++ } }
  await script.executeScript(spec, 'tg', driver, { proof: x => x.proof })
  assert.equal(called, 1)
  await assert.rejects(script.executeScript(spec, 'max', driver, {}), /нет чтения/)
  await assert.rejects(script.executeScript(spec, 'max', driver, { proof: () => undefined }), /Нет фактического поля/)
})

test('named record must be unique, two views of the same table share a snapshot', async () => {
  const table = { actors: { owner: { id: 1 } },
    lookup: { selected: { list: 'orders', where: { code: 'K', version: 2 } } },
    steps: [{ key: 'view', actor: 'owner', start: true, screen: { text: 'Мои заказы', buttons: ['Обновить'] },
      expect: { 'selected.name': 'Ирина', 'orders.length': 2 } }] }
  const saved = { code: 'K', version: 2, name: 'Ирина' }
  let reads = 0
  const show = list => script.executeScript(table, 'tg', { start () {} }, { orders: () => { reads++; return list } })
  await show([{ ...saved, version: 1 }, saved])
  assert.equal(reads, 1)
  await assert.rejects(show([saved, saved]), /ровно одна/)
  await assert.rejects(show([]), /ровно одна/)
  const state = [{ ...saved, version: 1 }, saved]
  delete saved.name
  await assert.rejects(show(state), /Нет фактического поля selected.name/)
})

test('data mutation requires exact original, path and specific observation, never a thrown error', async () => {
  const rules = [{ id: 'wrong-role', path: 'roles.0.canSign', before: true, replace: false,
    expect: { 'decision.sign': 'approved' }, changed: 'denied' }]
  const data = { roles: [{ canSign: true }] }
  const [item] = script.dataChallenges(rules, x => ({ decision: { sign: x.roles[0].canSign ? 'approved' : 'denied' } }))
  const modified = structuredClone(data)
  item.change(modified)
  assert.deepEqual(await item.detect(data), [])
  assert.deepEqual(await item.detect(modified), [item.expected])
  assert.throws(() => item.change(modified), /исходное значение/)
  assert.throws(() => item.change({}), /Нет фактического поля/)
  assert.throws(() => script.dataChallenges([{ ...rules[0], replace: true }], () => null), /пустая замена/)
  await assert.rejects(script.dataChallenges(rules, () => { throw Error('unexpected') })[0].detect(data), /unexpected/)
  await assert.rejects(script.dataChallenges(rules, () => ({ decision: { sign: 'unavailable' } }))[0].detect(data), /непредусмотренное/)
})

test('modelScreen projects a real screen without leaking variables or synthesizing missing labels', () => {
  const actual = { text: 'Выбор', buttons: ['Назад'], vars: { role: 'user' }, payloads: ['abc'] }
  const projected = script.modelScreen(actual)
  assert.deepEqual(projected, { text: 'Выбор', buttons: ['Назад'] })
  actual.buttons[0] = 'Далее'
  assert.equal(projected.buttons[0], 'Назад')
  assert.throws(() => script.modelScreen({ text: 'Выбор', buttons: [{ payload: 'abc' }] }))
})

test('deep link starts are independent of typed fields, and parameter substitution fails', async () => {
  const spec = { actors: { user: { id: 17 } }, steps: [{ key: 'entry', actor: 'user', start: true,
    startPayload: 'A_71', screen: { text: 'Заказ', buttons: ['Меню'] } }] }
  const flow = (await script.rehearseScripts([{ mode: 'qr', spec }], () => ({
    model: e => {
      assert.equal(e.startPayload, 'A_71')
      return { text: 'Заказ', buttons: ['Меню'] }
    }
  }))).get('qr')
  const row = flow.route[0]
  const { checkStart } = require('../skills/quescha-bot/checks/workflow-human')
  assert.equal(checkStart('max', { update_type: 'bot_started', user: { user_id: 17 }, chat_id: 17, payload: 'A_71' }, row), true)
  assert.throws(() => checkStart('tg', { message: { from: { id: 17 }, chat: { id: 17, type: 'private' }, text: '/start A_72' } }, row))
})

function staleExample () {
  const point = time => ({ day: '2027-01-02', timeZone: 'UTC', instant: '2027-01-02T' + time + 'Z' })
  return {
    timeline: { base: point('08:00:00'), at: { remove: point('09:00:00') } },
    actors: { manager: { id: 1 }, guest: { id: 2 } },
    steps: [
      { key: 'offer', actor: 'manager', start: true, save: 'card', screen: { text: 'Выбор', buttons: ['Записать'] } },
      { key: 'remove', actor: 'manager', input: 'Отмена', screen: { text: 'Закрыто', buttons: ['Домой'] } },
      ...['manager', 'guest'].map(actor => ({ key: 'old' + actor, actor, replay: { from: 'card', press: 'Записать' },
        screen: { full: 'refusal', text: 'Отказ', buttons: ['Домой'] }, unchanged: ['journal'] }))
    ]
  }
}

test('old and foreign buttons retain the original screen, exact refusal and time on both channels', async () => {
  const setup = bug => () => {
    const journal = []
    return { readers: { journal: () => journal }, model: event => {
      if (event.key === 'offer') return { text: 'Выбор', buttons: ['Записать'] }
      if (event.key === 'remove') return { text: 'Закрыто', buttons: ['Домой'] }
      assert.equal(event.replay.foreign, event.actor.id === 2)
      assert.deepEqual(event.saved.buttons, ['Записать'])
      assert.equal(Date.parse(event.at.instant), Date.parse('2027-01-02T09:00:00Z') + event.actor.id)
      event.saved.buttons.pop()
      if (bug === 'write') journal.push(1)
      return { text: bug === 'allow' ? 'ОК' : 'Отказ', buttons: ['Домой'] }
    } }
  }
  const one = staleExample()
  const flows = await script.rehearseScripts(rows(one), setup())
  assert.equal(flows.get('approval').route.at(-1).replay.foreign, true)
  assert.deepEqual(one, staleExample())
  await assert.rejects(script.rehearseScripts(rows(one), setup('write')), /изменено journal/)
  await assert.rejects(script.rehearseScripts(rows(one), setup('allow')), /текст отказа/)
  for (const change of [
    s => { delete s.steps[2].unchanged },
    s => { s.steps[2].replay.press = 'Домой' },
    s => { s.steps[2].start = true },
    s => { s.timeline.at.other = s.timeline.base },
    s => { s.timeline.at.oldguest = s.timeline.base }
  ]) {
    const bad = staleExample()
    change(bad)
    await assert.rejects(script.rehearseScripts(rows(bad), setup()), e => e.errors?.length === 2)
  }
})

test('timed execution uses the end of the previous operation and preserves the issued callback', async () => {
  for (const channel of ['tg', 'max']) {
    const starts = [], windows = [], payloads = []
    const ui = {
      async at (spec, invoke) {
        const epoch = Date.parse(spec.instant)
        starts.push(epoch)
        return invoke({ epoch, now: () => epoch + 800 })
      },
      start: () => ['original'], send: () => ['new'],
      capture (reply, label) { assert.equal(reply[0], 'original'); assert.equal(label, 'Записать'); return 'a17' },
      replay (key, actor, data, replay, values, source) {
        assert.deepEqual(source, ['original'])
        payloads.push([actor.id, data])
        return []
      }
    }
    const readers = { journal: (_, ctx) => { windows.push(ctx.window); return [] } }
    await script.executeScript(staleExample(), channel, ui, readers)
    assert.deepEqual(payloads, [[1, 'a17'], [2, 'a17']])
    assert.deepEqual(starts.map(t => t - starts[0]), [0, 3600000, 3600801, 3601602])
    assert.deepEqual(windows.at(-1), { start: starts[3], end: starts[3] + 800 })
    if (channel === 'tg') await assert.rejects(script.executeScript(staleExample(), channel,
      { ...ui, capture: () => 'я'.repeat(33) }, readers), /callback/)
  }
})

test('record code must come from exactly one independently selected row before display', async () => {
  const spec = {
    actors: { worker: { id: 71 } },
    recordCodes: [{ key: 'show', read: 'tickets', field: 'ticketCode', column: 'code',
      where: { ticket: 'B', version: 1 }, alphabet: 'upperDigits', length: 8 }],
    steps: [{ key: 'show', actor: 'worker', start: true, values: { ticketCode: 'M000000M' },
      screen: { text: 'Код {{ticketCode}}', buttons: ['Назад'] } }]
  }
  const example = { ticket: 'B', version: 1, code: 'M000000M' }
  const factory = tickets => () => ({ model: () => ({ text: 'Код M000000M', buttons: ['Назад'] }), readers: { tickets } })
  const routes = await script.rehearseScripts(rows(spec), factory(() => [example]))
  assert.deepEqual(routes.get('approval').route[0].recordCode, spec.recordCodes[0])
  for (const list of [[], [example, example], [{ ...example, code: 'A1234567' }], [{ ...example, version: 2 }]]) {
    await assert.rejects(script.rehearseScripts(rows(spec), factory(() => list)), e => e.errors?.length === 2)
  }
})

test('repeatOf verifies the identical prior receipt without another business write', async () => {
  const receipt = { text: 'Выдано №7', buttons: ['Назад'] }
  const spec = {
    actors: { clerk: { id: 1 }, other: { id: 2 } },
    steps: [
      { key: 'card', actor: 'clerk', start: true, save: 'original', screen: { text: '№7', buttons: ['Выдать'] } },
      { key: 'issue', actor: 'clerk', press: 'Выдать', screen: receipt, append: { journal: [7] } },
      { key: 'home', actor: 'clerk', start: true, screen: { text: 'Главная', buttons: ['Заказы'] } },
      { key: 'again', actor: 'clerk', replay: { from: 'original', press: 'Выдать', repeatOf: 'issue' },
        screen: receipt, unchanged: ['journal'], expect: { journal: [7] } }
    ]
  }
  const model = bug => () => {
    const journal = []
    return { readers: { journal: () => journal }, model (event) {
      if (event.key === 'card') return { text: '№7', buttons: ['Выдать'] }
      if (event.key === 'home') return { text: 'Главная', buttons: ['Заказы'] }
      if (event.press || bug === 'duplicate') journal.push(7)
      if (event.replay) {
        assert.equal(event.saved.text, '№7')
        if (bug === 'wrong') return { ...receipt, text: 'Выдано №8' }
      }
      return structuredClone(receipt)
    } }
  }
  const flows = await script.rehearseScripts(rows(spec), model())
  assert.equal(flows.get('approval').route.at(-1).replay.repeatOf, 'issue')
  for (const bug of ['duplicate', 'wrong']) await assert.rejects(script.rehearseScripts(rows(spec), model(bug)))
  for (const change of [s => { delete s.unchanged }, s => { s.actor = 'other' },
    s => { s.replay.repeatOf = 'home' }, s => { s.replay.from = 'other' }]) {
    const bad = structuredClone(spec)
    change(bad.steps[3])
    await assert.rejects(script.rehearseScripts(rows(bad), model()), e => e.errors.length === 2)
  }
})
