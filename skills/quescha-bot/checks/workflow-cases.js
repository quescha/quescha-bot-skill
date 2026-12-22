'use strict'

const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')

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

module.exports = { unchanged, denied, duplicate, quota, timer, documentDelivery, manualTrace, compareWork, checkDecisions }
