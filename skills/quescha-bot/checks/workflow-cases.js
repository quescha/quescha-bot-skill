'use strict'

const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')

// One independently declared business day for model, document and native scenario.
function scenarioTime ({ instant, timeZone, day, valid = [] }) {
  assert.ok(typeof instant === 'string' && /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(instant),
    'Укажите дату и время с часовым поясом')
  assert.ok(typeof timeZone === 'string' && timeZone.trim(), 'Нужен часовой пояс аккаунта')
  const epoch = Date.parse(instant)
  assert.ok(Number.isSafeInteger(epoch))
  const format = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
  const date = ms => format.format(ms)
  assert.equal(date(epoch), day, 'День аккаунта не совпал с эталоном сценария')
  for (const { from, to } of valid) {
    for (const value of [from, to]) {
      assert.match(value, /^\d{4}-\d\d-\d\d$/)
      assert.equal(new Date(value).toISOString().slice(0, 10), value)
    }
    assert.ok(from <= day && day <= to, 'Документ вне срока на ' + day)
  }
  return { epoch, day, date, timeZone, now: movingClock(epoch) }
}

function movingClock (epoch) {
  assert.ok(Number.isSafeInteger(epoch) && Number.isFinite(new Date(epoch).getTime()), 'Нужен момент UTC в мс')
  const start = process.hrtime.bigint()
  return () => epoch + Number((process.hrtime.bigint() - start) / 1000000n)
}

// Independent expectations for the final serialized, static block menus.
// A valid link to the wrong existing block passes structural validation.
function checkMenus (bot, menus) {
  assert.ok(Array.isArray(menus) && menus.length, 'Задайте ожидаемые меню')
  const failures = [], seen = new Set(), groups = new Map()
  for (const menu of menus) {
    const { group, id, text, buttons } = menu
    const key = group + '/' + id
    try {
      assert.ok(Number.isSafeInteger(group) && group >= 0 && typeof id === 'string' && id.trim())
      assert.ok(!seen.has(key), 'Повтор меню')
      seen.add(key)
      assert.ok(typeof text === 'string' && text.trim() && Array.isArray(buttons) && buttons.length)
      for (const b of buttons) {
        assert.ok(Array.isArray(b) && b.length === 2 && b.every(s => typeof s === 'string' && s.trim()),
          'Нужны пары [подпись, ID назначения]')
      }
      if (!groups.has(group)) {
        const raw = bot.messages[group]?.message
        groups.set(group, typeof raw === 'string' ? JSON.parse(raw) : raw)
      }
      const blocks = groups.get(group)
      assert.ok(Array.isArray(blocks), 'Не найден шаг')
      const found = blocks.filter(b => b.id === id)
      assert.equal(found.length, 1, 'Нужен один блок')
      const block = found[0]
      const actual = block.btn.map(b => {
        assert.equal(b.action, 'nextmessage', 'Проверка предназначена для обычных переходов')
        return [b.name, typeof b.nextMessage === 'string' ? b.nextMessage : b.nextMessage?.value]
      })
      assert.deepEqual({ text: block.name, buttons: actual }, { text, buttons })
    } catch (cause) {
      failures.push(new Error(key + ' — ' + cause.message, { cause }))
    }
  }
  if (failures.length) throw new AggregateError(failures, 'EXPORT_MENUS\n' + failures.map(e => e.message).join('\n'))
  return seen.size
}

function copy (value) {
  assert.notEqual(value, undefined, 'Нужно наблюдаемое состояние')
  return structuredClone(value)
}

// Pass functions that actually submit an action and read the persistent facts.
// Use a separate projection for business facts when scheduler fields may change.
async function unchanged (read, act, inspect) {
  const before = copy(await read())
  const reply = await act()
  assert.notEqual(await inspect(reply), false, 'Ожидаемый ответ не подтверждён')
  assert.deepEqual(copy(await read()), before, 'Изменились защищённые данные')
  return reply
}

async function denied ({ read, act, visible, expected }) {
  assert.ok(expected && typeof expected === 'object' && Object.keys(expected).length)
  return unchanged(read, act, async reply => {
    // Include recipients, files and all messages, not only the last text.
    assert.deepEqual(await visible(reply), expected, 'Отказ или состав выдачи не совпали')
  })
}

async function duplicate ({ read, create, expectedBefore, expectedAfter, verifyFirst, repeat, verifyRepeat, conflict }) {
  assert.notDeepEqual(expectedBefore, expectedAfter, 'Нужно доказать первую запись')
  assert.deepEqual(copy(await read()), expectedBefore)
  const first = await create()
  assert.notEqual(await verifyFirst(first), false)
  assert.deepEqual(copy(await read()), expectedAfter)
  const again = await unchanged(read, repeat, verifyRepeat)
  if (conflict) await denied({ ...conflict, read })
  return { first, again }
}

async function quota ({ read, blocked, reopen, verifyReopened, example, verifyExample }) {
  await denied({ ...blocked, read })
  await unchanged(read, reopen, verifyReopened)
  if (example || verifyExample) await unchanged(read, example, verifyExample)
}

// Each observation must cover all deliveries of that tick, including unexpected
// users. Prepare, close and revoke through the harness before invoking this.
// Count completed, verified calls. A failed or overlapping attempt invalidates
// the run even if a caller catches the exception and tries to continue.
function timerStages (stages) {
  assert.ok(Array.isArray(stages) && stages.length > 0 && new Set(stages).size === stages.length &&
    stages.every(s => typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(s)),
  'clock.tick: задайте уникальные названия проверок по порядку')
  return [...stages]
}

function timerProtocol (stages, invoke, record = () => {}) {
  assert.equal(typeof invoke, 'function')
  const planned = timerStages(stages), verified = []
  let pending = false, failed = false, closed = false
  function valid (ok, message) {
    if (!ok) { failed = true; throw Error('clock.tick: ' + message) }
  }
  async function tick (stage, verify) {
    valid(!closed && !pending && !failed, 'серия закрыта, прервана или вызов не завершён')
    valid(verified.length < planned.length && stage === planned[verified.length], 'лишний вызов или нарушен порядок')
    valid(typeof verify === 'function', 'нужна проверка результата')
    pending = true
    try {
      const result = await invoke(stage)
      valid(await verify(result) === true, 'не подтверждён результат ' + stage)
      valid(!failed && !closed, 'нарушена последовательность')
      await record({ index: verified.length + 1, stage })
      verified.push(stage)
      return result
    } catch (error) {
      failed = true
      throw error
    } finally { pending = false }
  }
  function finish () {
    valid(!closed && !failed && !pending && verified.length === planned.length,
      'нет полного подтверждения (' + verified.length + '/' + planned.length + ')')
    closed = true
    return { key: 'clock.tick', planned: planned.length, completed: verified.length, stages: [...verified] }
  }
  return { tick, finish }
}

async function timer ({ read, tick, deliveries, expected }) {
  assert.ok(Array.isArray(expected) && expected.length && expected.every(x =>
    x && x.to != null && typeof x.text === 'string' && x.text.trim()), 'Задайте адресатов и полные тексты')
  const before = copy(await read())
  for (const stage of ['early', 'due', 'repeat']) {
    const actual = await deliveries(await tick(stage))
    assert.deepEqual(actual, stage === 'due' ? expected : [], 'Неверные уведомления: ' + stage)
    assert.deepEqual(copy(await read()), before, 'Таймер изменил рабочие данные: ' + stage)
  }
}

async function documentDelivery ({ files, to, name, parse, expected }) {
  assert.ok(Array.isArray(files))
  assert.equal(files.length, 1, 'Ожидался один документ')
  const doc = files[0]
  assert.ok(to != null && typeof name === 'string' && name.trim())
  assert.deepEqual([doc.to, doc.name], [to, name])
  assert.ok(Buffer.isBuffer(doc.bytes) && doc.bytes.length, 'Пустой документ')
  assert.notEqual(expected, undefined)
  const hash = digest(doc.bytes)
  assert.deepEqual(await parse(Buffer.from(doc.bytes)), expected, 'Неверное содержимое файла')
  return hash
}

// Record keys only after a verified action. The caller supplies the full list
// of operations and the independent data set, not synthetic savings.
function manualTrace (ops) {
  assert.ok(Array.isArray(ops) && ops.length)
  const events = Object.create(null)
  for (const { id, role } of ops) {
    assert.ok(typeof id === 'string' && id.trim() && typeof role === 'string' && role.trim() && !events[id])
    events[id] = { role, keys: [] }
  }
  return {
    record (id, role, key) {
      assert.equal(events[id]?.role, role)
      assert.ok(typeof key === 'string' && key.trim() && !events[id].keys.includes(key.trim()))
      events[id].keys.push(key.trim())
    },
    finish ({ channel, archiveSHA256, fixtureSHA256, inputs, result }) {
      assert.ok(['telegram', 'max'].includes(channel))
      for (const h of [archiveSHA256, fixtureSHA256]) assert.match(h, /^[a-f0-9]{64}$/)
      const object = v => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length
      assert.ok(Array.isArray(inputs) && inputs.length && inputs.every(object) && object(result))
      for (const op of ops) if (op.protected) assert.ok(events[op.id].keys.length, 'Пропущено решение ' + op.id)
      return copy({ channel, archiveSHA256, fixtureSHA256, inputs, result, events })
    }
  }
}

function compareWork (before, after, ops) {
  assert.equal(before.channel, after.channel)
  assert.equal(before.fixtureSHA256, after.fixtureSHA256)
  assert.notEqual(before.archiveSHA256, after.archiveSHA256)
  assert.deepEqual(before.inputs, after.inputs)
  assert.deepEqual(before.result, after.result)
  assert.ok(Array.isArray(ops) && ops.length)
  const ids = ops.map(o => o.id).sort()
  for (const trace of [before, after]) assert.deepEqual(Object.keys(trace.events).sort(), ids)
  let removed = 0
  for (const { id, role, protected: required } of ops) {
    const a = before.events[id], b = after.events[id]
    for (const item of [a, b]) {
      assert.equal(item.role, role)
      assert.ok(Array.isArray(item.keys) && item.keys.every(k => typeof k === 'string' && k.trim() === k && k))
      assert.equal(new Set(item.keys).size, item.keys.length)
    }
    assert.ok(b.keys.every(k => a.keys.includes(k)), 'Перенос работы: ' + id)
    if (required) assert.ok(a.keys.length && a.keys.length === b.keys.length, 'Утрачено решение: ' + id)
    removed += a.keys.length - b.keys.length
  }
  return removed
}

// Replay the same document against a changed key, one independent field at
// a time. Only the existing state and request are passed to the domain code.
async function checkReplay ({ state, request, changes, accepted, refused }, apply) {
  const object = v => v && typeof v === 'object' && !Array.isArray(v)
  assert.ok(object(state) && object(request) && object(changes) && Object.keys(changes).length,
    'Задайте состояние, запрос и изменения контекста')
  assert.ok(object(accepted) && Object.hasOwn(accepted, 'result') && Object.hasOwn(accepted, 'state'))
  assert.notDeepEqual(accepted.result, refused, 'Успех и отказ должны различаться')
  const cases = [{ id: 'original', input: { state, request }, expected: accepted }]
  for (const [field, value] of Object.entries(changes)) {
    assert.ok(Object.hasOwn(request, field) && value !== undefined, 'Нет поля запроса ' + field)
    assert.notDeepEqual(request[field], value, 'Поле не изменено ' + field)
    cases.push({ id: 'replay-' + field, input: { state, request: { ...request, [field]: value } },
      expected: { result: copy(refused), state } })
  }
  return checkDecisions(cases, async input => {
    const result = await apply(input.state, input.request)
    return { result, state: input.state }
  })
}

function manualSummary (before, after, operations, automatedStep) {
  compareWork(before, after, operations)
  const count = (trace, list) => list.reduce((total, op) => total + trace.events[op.id].keys.length, 0)
  const target = operations.filter(op => op.step === automatedStep)
  const removed = count(before, target) - count(after, target)
  assert.ok(removed > 0, 'Нет сокращения на выбранном этапе ' + automatedStep)
  return { before: count(before, operations), after: count(after, operations), removedOnStep: removed }
}

// Run a local domain function on independent cases before packaging. The
// expected data must be specified by the author, never derived from run().
async function checkDecisions (cases, run) {
  assert.ok(Array.isArray(cases) && cases.length >= 2, 'Нужны обычный и спорный случаи')
  assert.equal(typeof run, 'function')
  const ids = new Set()
  const failures = []
  for (const item of cases) {
    assert.ok(typeof item?.id === 'string' && item.id.trim() && !ids.has(item.id), 'Нужен уникальный id случая')
    ids.add(item.id)
    assert.ok(item.input !== undefined && item.expected !== undefined, 'Укажите вход и ожидаемый результат ' + item.id)
    const expected = copy(item.expected)
    try {
      const actual = await run(copy(item.input))
      assert.deepEqual(actual, expected)
    } catch (cause) {
      failures.push(new Error(item.id + ' — ' + cause.message, { cause }))
    }
  }
  if (failures.length) throw new AggregateError(failures, failures.map(e => e.message).join('\n'))
  return ids.size
}

// Keep the original task and replace exactly one fact in its evidence.
// Derive negative inputs only. Expected decisions come from the author.
async function checkEvidence ({ input, expected, variants }, run) {
  assert.ok(Array.isArray(variants) && variants.length, 'Добавьте варианты подмены основания')
  const cases = [{ id: 'original', input, expected }]
  for (const item of variants) {
    const changed = copy(input)
    const keys = item.path?.split('.') || []
    assert.ok(keys.length && keys.every(k => k && !['__proto__', 'prototype', 'constructor'].includes(k)),
      'Укажите путь к факту ' + item.id)
    const key = keys.pop()
    let parent = changed
    for (const part of keys) {
      assert.ok(parent && typeof parent === 'object' && Object.hasOwn(parent, part), 'Нет поля ' + item.path)
      parent = parent[part]
    }
    assert.ok(parent && typeof parent === 'object' && Object.hasOwn(parent, key), 'Нет поля ' + item.path)
    assert.notDeepEqual(parent[key], item.value, 'Подмена не меняет факт ' + item.id)
    assert.notDeepEqual(expected, item.expected, 'Подмена должна менять ожидаемое решение ' + item.id)
    parent[key] = copy(item.value)
    cases.push({ id: item.id, input: changed, expected: item.expected })
  }
  return checkDecisions(cases, run)
}

// Capture the old action before the update. Observations must describe the
// same object, including its version. A new button cannot stand in for the old.
async function staleAction ({ read, before, capture, change, after, replay, visible, expected }) {
  assert.notDeepEqual(before, after, 'Нужна смена версии или прав')
  assert.deepEqual(copy(await read()), before)
  const action = await capture()
  assert.ok(typeof action === 'string' && action.trim(), 'Нет исходной кнопки')
  await change()
  assert.deepEqual(copy(await read()), after)
  return denied({ read, act: () => replay(action), visible, expected })
}

// The caller owns an isolated mock. install() attaches the delay only to
// one matching local request and returns a cleanup function. Never alter
// the application timer or guess the result from elapsed time alone.
async function aiTimeout ({ read, install, request, limitMs, delayMs, verify, drain }) {
  assert.equal(typeof drain, 'function', 'Дождитесь завершения локальной доставки и проверьте позднюю выдачу')
  assert.ok(Number.isSafeInteger(limitMs) && limitMs > 0 &&
    Number.isSafeInteger(delayMs) && delayMs > limitMs && delayMs <= 2147483647)
  const { performance } = require('node:perf_hooks')
  const before = copy(await read())
  let started, finished, pending, calls = 0
  const remove = await install(() => {
    assert.equal(++calls, 1, 'Повтор задержанного запроса')
    started = performance.now()
    pending = new Promise(resolve => setTimeout(resolve, delayMs)).then(() => { finished = performance.now() })
    return pending
  })
  assert.equal(typeof remove, 'function', 'Нужна функция снятия локальной задержки')
  try {
    const sent = performance.now()
    const reply = await request()
    const responded = performance.now()
    assert.equal(calls, 1, 'Локальный провайдер не получил запрос')
    assert.ok(responded - sent >= limitMs && finished === undefined, 'Нет штатного таймаута до ответа провайдера')
    assert.equal(await verify(reply), true, 'Не подтверждена причина отказа ИИ')
    assert.deepEqual(copy(await read()), before, 'Таймаут изменил данные')
    await pending
    assert.equal(await drain(), true, 'Не проверена запоздалая выдача')
    assert.equal(calls, 1)
    assert.deepEqual(copy(await read()), before, 'Запоздалый ответ изменил данные')
    return { elapsedMs: responded - sent, heldMs: finished - started }
  } finally {
    try { await remove() } finally { await pending }
  }
}

module.exports = { unchanged, denied, duplicate, quota, timer, documentDelivery, manualTrace, compareWork,
  checkDecisions, checkEvidence, checkReplay, manualSummary, staleAction, aiTimeout, checkMenus, movingClock, scenarioTime, timerStages, timerProtocol }
