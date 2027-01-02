'use strict'

// Independent observations, no expressions, source evaluation or network calls.
const assert = require('node:assert/strict')
const { isDeepStrictEqual: same } = require('node:util')
const { manualTrace, manualSummary, aiTimeout } = require('./workflow-cases')
const own = (o, k) => o != null && Object.hasOwn(o, k)
const id = s => typeof s === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(s)
function fields (item, keys) {
  assert.ok(item && typeof item === 'object' && !Array.isArray(item) &&
    Object.keys(item).every(k => keys.includes(k)), 'Проверьте набор полей: ' + keys.join(', '))
}
function at (source, path) {
  assert.ok(typeof path === 'string' && path.trim(), 'Нужен путь к наблюдению')
  for (const k of path.split('.')) {
    assert.ok(k && !['__proto__', 'prototype', 'constructor'].includes(k) &&
      own(source, k) && source[k] !== undefined, 'Нет наблюдения ' + path)
    source = source[k]
  }
  return source
}

// Each rule reads one independently observed value or collection. Currency
// calculations use integers and fail on overflow rather than rounding.
function measure (value, rule) {
  const { op = 'value', field } = rule
  if (op === 'value') { assert.equal(field, undefined); return value }
  assert.ok(Array.isArray(value), op + ': ожидается список')
  const list = field === undefined ? value : value.map(x => at(x, field))
  switch (op) {
    case 'count': return list.length
    case 'unique':
      assert.ok(list.every(x => (typeof x === 'string' && x.trim()) || Number.isSafeInteger(x)), 'Нужны коды записей')
      return new Set(list).size === list.length
    case 'sum':
      return list.reduce((n, x) => {
        assert.ok(Number.isSafeInteger(x) && Number.isSafeInteger(n + x), 'Суммируйте целые единицы без переполнения')
        return n + x
      }, 0)
    case 'values': return list
    default: throw Error('Неизвестная операция ' + op)
  }
}
function evaluate (rules, before, after) {
  assert.ok(Array.isArray(rules) && rules.length)
  for (const rule of rules) {
    fields(rule, ['path', 'op', 'field', 'equals', 'sameAs', 'delta'])
    const types = ['equals', 'sameAs', 'delta'].filter(k => own(rule, k))
    assert.equal(types.length, 1, 'Укажите один эталон для ' + rule.path)
    const actual = measure(at(after, rule.path), rule)
    if (own(rule, 'delta')) {
      const prior = measure(at(before, rule.path), rule)
      assert.ok([actual, prior, rule.delta, actual - prior].every(Number.isSafeInteger), 'Нужны целые значения изменения')
      assert.equal(actual - prior, rule.delta, 'Изменение ' + rule.path)
    } else assert.deepEqual(actual, own(rule, 'sameAs') ? at(after, rule.sameAs) : rule.equals, rule.path)
  }
}

function effects (row, paths) {
  if (own(row, 'rules')) {
    assert.ok(Array.isArray(row.rules) && row.rules.length)
    for (const rule of row.rules) {
      paths.after.push(rule.path)
      if (own(rule, 'delta')) paths.before.push(rule.path)
      if (own(rule, 'sameAs')) paths.after.push(rule.sameAs)
    }
  }
  if (own(row, 'work')) {
    fields(row.work, ['id', 'role', 'key'])
    assert.ok(id(row.work.id) && [row.work.role, row.work.key].every(v => typeof v === 'string' && v.trim()))
  }
  if (own(row, 'remote')) {
    fields(row.remote, ['log', 'calls', 'timeout'])
    const { log, calls, timeout } = row.remote
    assert.ok(id(log) && Array.isArray(calls) && !own(row, 'preview'), 'Нужен журнал локального провайдера')
    assert.ok(!own(row.append, log), 'Не дублируйте журнал запросов в append')
    for (const call of calls) {
      fields(call, ['request', 'status'])
      assert.ok(call.request != null && typeof call.status === 'string' && call.status.trim())
    }
    paths.before.push(log)
    paths.after.push(log)
    if (timeout !== undefined) {
      fields(timeout, ['adapter', 'limitMs', 'delayMs'])
      assert.ok(id(timeout.adapter) && calls.length === 1 && calls[0].status === 'timeout' && row.unchanged?.length &&
        Number.isSafeInteger(timeout.limitMs) && timeout.limitMs > 0 &&
        Number.isSafeInteger(timeout.delayMs) && timeout.delayMs <= 2147483647 && timeout.delayMs > timeout.limitMs, 'Нужно доказательство таймаута')
    }
  }
  if (own(row, 'file')) {
    fields(row.file, ['read', 'name', 'to', 'text', 'sha256'])
    const f = row.file
    assert.ok(id(f.read) && typeof f.name === 'string' && /\.(pdf|docx|xlsx|csv)$/i.test(f.name) &&
      f.to != null && String(f.to).trim() && typeof f.text === 'string' && f.text.trim(), 'Нужен файл, адресат и полный текст')
    if (own(f, 'sha256')) assert.match(f.sha256, /^[a-f0-9]{64}$/)
  }
}

async function invoke (row, readers, request, snapshot) {
  const cfg = row.remote?.timeout
  if (!cfg) return request()
  assert.ok(own(readers, cfg.adapter) && typeof readers[cfg.adapter] === 'function', 'Нет локального адаптера таймаута')
  const local = await readers[cfg.adapter]()
  let reply
  await aiTimeout({
    read: snapshot, install: local.install, drain: local.drain, verify: local.verify,
    request: async () => { reply = await request(); return reply },
    limitMs: cfg.limitMs, delayMs: cfg.delayMs
  })
  return reply
}

function check (row, before, after) {
  if (row.rules) evaluate(row.rules, before, after)
  if (row.remote) {
    const { log, calls } = row.remote
    assert.ok(Array.isArray(before[log]))
    assert.deepEqual(after[log], [...before[log], ...calls], row.name + ': лишний, пропущенный или неверный запрос')
  }
}

function manual (operations) {
  const trace = manualTrace(operations)
  return {
    // A business key may occur once per operation, e.g. enter and approve
    // the same order. manualTrace rejects repeats within the operation.
    record (work) { trace.record(work.id, work.role, work.key) },
    finish (spec) { return trace.finish(spec) }
  }
}
function comparison (traces, operations, step) {
  assert.equal(traces.length, 4, 'Нужны четыре независимых протокола')
  const result = {}
  for (const channel of ['telegram', 'max']) {
    const [before, after] = ['before', 'after'].map(variant => {
      const matches = traces.filter(t => t.variant === variant && t.trace.channel === channel)
      assert.equal(matches.length, 1, variant + ': ' + channel)
      return matches[0].trace
    })
    if (channel === 'telegram') {
      assert.deepEqual(before.inputs, after.inputs)
    } else {
      const tg = traces.find(t => t.variant === 'before' && t.trace.channel === 'telegram').trace
      assert.equal(before.fixtureSHA256, tg.fixtureSHA256)
      assert.deepEqual(before.inputs, tg.inputs)
      for (const item of traces.filter(t => t.trace.channel === 'max')) {
        assert.equal(item.trace.archiveSHA256, traces.find(t => t.variant === item.variant &&
          t.trace.channel === 'telegram').trace.archiveSHA256)
      }
    }
    result[channel] = manualSummary(before, after, operations, step)
  }
  return result
}

// Verify both responses against the previous history and the losing draft.
async function verifyRace (race, read, submit) {
  fields(race, ['key', 'buttons', 'journal', 'drafts', 'records', 'status', 'result'])
  assert.ok(id(race.key) && id(race.journal) && id(race.drafts) && id(race.status))
  assert.ok(Array.isArray(race.buttons) && race.buttons.length === 2 && race.buttons[0].actor !== race.buttons[1].actor)
  assert.ok(Array.isArray(race.records) && race.records.length === 2 && !same(...race.records) &&
    race.records.every(v => v && typeof v === 'object'))
  const before = structuredClone(await read(race.journal))
  const drafts = structuredClone(await read(race.drafts))
  assert.ok(Array.isArray(before) && before.length && Array.isArray(drafts) && drafts.length === 2 && drafts.every(x => x != null))
  const replies = await submit()
  assert.ok(Array.isArray(replies) && replies.length === 2)
  const states = await Promise.all(replies.map((reply, i) => read(race.status, reply, i)))
  assert.ok(Array.isArray(states) && states.length === 2)
  assert.deepEqual([...states].sort(), ['full', 'saved'])
  const winner = states.indexOf('saved')
  const current = await read(race.drafts)
  assert.ok(Array.isArray(current) && current.length === 2)
  assert.deepEqual(current[1 - winner], drafts[1 - winner], 'Потерян черновик после отказа')
  assert.deepEqual(await read(race.journal), [...before, race.records[winner]], 'Потеря истории или запись другого участника')
  return { saved: 1, refused: 1, historyPreserved: true, draftPreserved: true }
}
// End keys divide one real UI sequence into the stages expected by checkCycle.
// Model snapshots stay in memory only and are never read by a worker.
function stages (spec, rows, actors, readers) {
  const { key, route, author, reviewer, ends, expected, marker } = spec
  fields(spec, ['route', 'key', 'author', 'reviewer', 'ends', 'expected', 'marker'])
  assert.ok(['single', 'decision'].includes(route) && id(marker) && !/^(STEND_|MANUAL_WORK_V1$)/.test(marker))
  const names = route === 'single' ? ['submit', 'report'] : ['submit', 'rejectSelf', 'decide', 'report']
  fields(ends, names)
  assert.ok(rows.every(r => !r.preview && !r.tick && !r.work && !r.document && !r.result), 'Отделите специальные контракты от smoke')
  const positions = names.map(name => {
    const found = rows.filter(r => r.key === ends[name])
    assert.equal(found.length, 1, 'Укажите однозначный конец этапа ' + name)
    if (name !== 'report') assert.equal(found[0].actor, name === 'decide' ? reviewer : author, 'Другой участник ' + name)
    return rows.indexOf(found[0]) + 1
  })
  assert.ok(positions.every((n, i) => !i || n > positions[i - 1]) && positions.at(-1) === rows.length, 'Неверный порядок этапов smoke')
  const current = { route, key, author: actors[author]?.id, expected }
  if (route === 'decision') current.reviewer = actors[reviewer]?.id
  const hooks = ['smokeRead', 'smokeReport']
  if (route === 'decision') hooks.push('smokeRejected')
  for (const hook of hooks) assert.equal(typeof readers[hook], 'function', 'Нужен ' + hook)
  const output = (name, reply) => {
    if (name === 'rejectSelf') return readers.smokeRejected(reply)
    if (name === 'report') return readers.smokeReport(reply)
  }
  const frames = []
  return {
    async observe (index, reply) {
      const i = positions.indexOf(index)
      if (i < 0) return
      frames.push({ output: structuredClone(await output(names[i], reply)), read: structuredClone(await readers.smokeRead(key)) })
    },
    async verify () {
      assert.equal(frames.length, names.length)
      let index = -1
      const script = { ...current, read: () => frames[index].read }
      for (const name of names) script[name] = () => frames[++index].output
      await require('./workflow-smoke').checkCycle(script, route)
    },
    native (drive) {
      let next = 0, busy = false
      const script = { ...current, read: k => readers.smokeRead(k) }
      names.forEach((name, i) => {
        script[name] = async () => {
          assert.ok(!busy && next === i, 'Неверный порядок smoke')
          busy = true
          const result = await output(name, await drive(positions[i]))
          next++
          busy = false
          return result
        }
      })
      return script
    }
  }
}

module.exports = { stages, effects, check, invoke, manual, comparison, verifyRace, evaluate }
