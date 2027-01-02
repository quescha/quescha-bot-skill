'use strict'

// Portable local model. No project code is loaded by the JSON reader.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const valid = /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/
const label = s => typeof s === 'string' && !!s.trim()
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const strict = new Set(['timer', 'file', 'silent', 'refusal', 'multiple', 'concurrent', 'delayed'])

function expand (target, values = {}, where = '') {
  assert.ok(target, where + ': отсутствует ожидаемый ответ')
  if (target.full) {
    assert.ok(strict.has(target.full), where + ': причина полного ожидания')
    if (Object.keys(target).length === 1) return target
    assert.ok(target.full === 'refusal' && Object.keys(target).length === 3 &&
      target.buttons?.length && Object.hasOwn(target, 'text'), where + ': для отказа нужны текст и кнопки')
  }
  assert.ok(label(target.text) && Array.isArray(target.buttons) && target.buttons.every(label), where + ': экран')
  function fill (s) {
    const text = s.replace(/\{\{([a-zA-Z][a-zA-Z0-9_]*)\}\}/g, (_, k) => {
      const v = Object.hasOwn(values, k) ? values[k] : undefined
      assert.ok(label(v) || Number.isFinite(v), where + ': нет значения {{' + k + '}}')
      return String(v)
    })
    assert.ok(!/\{\{|\}\}/.test(text), where + ': нераскрытая подстановка')
    return text
  }
  return { ...(target.full && { full: target.full }), text: fill(target.text), buttons: target.buttons.map(fill) }
}

// A saved deadline can move relative to the model clock. Only predeclared
// outputs may follow it. Neither the bot's rendered text nor a test-supplied
// expected string can be used as a replacement.
function deadlineValue (due, offset, { format = 'dateTime', round = 'floor' }) {
  assert.ok(['floor', 'ceil', 'next'].includes(round))
  const second = round === 'next' ? (Math.floor(due / 1000) + 1) * 1000 : Math[round](due / 1000) * 1000
  const iso = new Date(second + offset * 60000).toISOString()
  const day = iso.slice(0, 10).split('-').reverse().join('.')
  const clock = iso.slice(11, 19)
  assert.ok(['dateTime', 'date', 'time'].includes(format))
  return format === 'date' ? day : format === 'time' ? clock : day + ' ' + clock
}

// Only bind codes read independently from stored records. Display values and
// typed inputs are linked by the exact model value, never by a loose matcher.
const alphabets = new Map([['upperDigits', /^[A-Z0-9]+$/], ['digits', /^[0-9]+$/], ['mixed', /^[A-Za-z0-9_-]+$/]])
function checkCode (rule, value) {
  const { length, alphabet } = rule
  assert.ok(typeof value === 'string' && Number.isInteger(length) && length > 0 && length <= 64 &&
    value.length === length && alphabets.get(alphabet)?.test(value), rule.key + ': неверный формат кода записи')
  return value
}

function storedCode (rule, rows) {
  assert.ok(Array.isArray(rows), rule.key + ': нужен снимок списка')
  const matches = rows.filter(r => r && Object.entries(rule.where).every(([k, v]) => Object.hasOwn(r, k) && r[k] === v))
  assert.equal(matches.length, 1, rule.key + ': нужна ровно одна запись по ключу')
  assert.ok(Object.hasOwn(matches[0], rule.column), rule.key + ': нет колонки кода')
  const code = checkCode(rule, matches[0][rule.column])
  assert.equal(rows.filter(r => r && r[rule.column] === code).length, 1, rule.key + ': код не уникален')
  return code
}

function codeLinks (route, actions) {
  const links = new Map(), models = new Set()
  const deadlines = new Set(route.flatMap(row => row.deadline?.targets.map(t => t.key) || []))
  for (const source of route) {
    if (!Object.hasOwn(source, 'recordCode')) continue
    const rule = source.recordCode
    const { key, field, column, read, where } = rule
    assert.deepEqual(Object.keys(rule).sort(), ['alphabet', 'column', 'field', 'key', 'length', 'read', 'where'])
    assert.ok(key === source.key && [field, column, read].every(k => typeof k === 'string' && valid.test(k)) &&
      where && typeof where === 'object' && !Array.isArray(where) && Object.keys(where).length &&
      Object.entries(where).every(([k, v]) => valid.test(k) && k !== column &&
        (label(v) || Number.isSafeInteger(v) || typeof v === 'boolean')), key + ': нужен независимый ключ записи')
    const nominal = checkCode(rule, source.values?.[field])
    assert.ok(!models.has(nominal), key + ': повтор кода модели')
    models.add(nominal)
    const inputHash = digest(nominal)
    for (const row of route) {
      const show = row.values?.[field] === nominal
      const input = row.inputHash === inputHash
      if (!show && !input) continue
      assert.ok((row === source || links.has(key)) && !links.has(row.key) && !deadlines.has(row.key) &&
        route.filter(r => r.key === row.key).length === 1 && !(show && input) &&
        (row !== source || show), row.key + ': код требует уникального шага после выдачи')
      if (show && actions) assert.ok(actions[row.key]?.text?.includes('{{' + field + '}}'),
        row.key + ': код должен присутствовать в тексте')
      links.set(row.key, { rule, input, nominal })
    }
  }
  return links
}

function withRecordCodes (flow, rules) {
  assert.ok(Array.isArray(rules) && rules.length && !flow.include && (!flow.variant || flow.variant.kind === 'channel'),
    'Объявите коды на развёрнутом маршруте до ветвления')
  const copy = structuredClone(flow)
  const calculate = () => copy.variant
    ? require('./stend-variants').validate(copy.actions, copy.route, copy.variant).digest
    : compile(copy.actions, copy.route).digest
  assert.equal(calculate(), flow.routeDigest, 'Изменён маршрут до привязки кодов')
  for (const route of [copy.route, ...(copy.variant ? [copy.variant.alternate] : [])]) {
    for (const rule of rules) {
      const row = route.find(r => r.key === rule.key)
      assert.ok(row && !row.recordCode, 'Нет шага или повтор кода ' + rule.key)
      row.recordCode = structuredClone(rule)
    }
  }
  copy.routeDigest = calculate()
  return copy
}

function validateDeadlines (route) {
  const bound = new Set()
  for (const [i, row] of route.entries()) {
    if (!Object.hasOwn(row, 'deadline')) continue
    const { nominalStart, durationMs, offsetMinutes, targets } = row.deadline
    assert.ok([nominalStart, durationMs, offsetMinutes, nominalStart + durationMs].every(Number.isSafeInteger) &&
      durationMs > 0 && Math.abs(offsetMinutes) <= 840 && Array.isArray(targets) && targets.length)
    assert.equal(route.filter(r => r.key === row.key).length, 1, 'Нужен уникальный шаг подтверждения')
    for (const target of targets) {
      const matches = route.filter(r => r.key === target.key)
      assert.ok(matches.length === 1 && route.indexOf(matches[0]) > i && !bound.has(target.key),
        'Срок требует уникального последующего шага ' + target.key)
      bound.add(target.key)
      const expected = deadlineValue(nominalStart + durationMs, offsetMinutes, target)
      const dest = matches[0]
      if (target.input === true) {
        assert.ok(!Object.hasOwn(target, 'field') && !dest.press)
        assert.equal(dest.inputHash, digest(expected), 'Плановый ввод срока')
      } else {
        assert.ok(!Object.hasOwn(target, 'input') && label(target.field) && Object.hasOwn(dest.values || {}, target.field))
        assert.equal(dest.values[target.field], expected, 'Плановый срок')
      }
    }
  }
}

function withDeadline (flow, key, spec) {
  assert.ok(!flow.variant, 'Объявите срок до объединения каналов')
  assert.equal(compile(flow.actions, flow.route).digest, flow.routeDigest)
  const copy = structuredClone(flow)
  const row = copy.route.find(r => r.key === key)
  assert.ok(row && !row.deadline, 'Нет шага или срок уже объявлен')
  row.deadline = structuredClone(spec)
  copy.routeDigest = compile(copy.actions, copy.route).digest
  return copy
}

function elapsedDeadline ({ before, after, savedStart, savedDue, durationMs }) {
  assert.ok([before, after, savedStart, savedDue, durationMs].every(Number.isSafeInteger) && durationMs > 0)
  assert.ok(before <= savedStart && savedStart <= after, 'Начало вне интервала подтверждения')
  assert.equal(savedDue - savedStart, durationMs, 'Неверная длительность')
  return savedDue
}

function collector (actions) {
  const counts = Object.create(null), last = new Map(), route = []
  function add (row) {
    const key = row?.key
    const where = 'Шаг ' + (route.length + 1) + ' (' + key + ')'
    assert.ok(label(key) && valid.test(key) && Object.hasOwn(actions, key), where + ': нет описания действия')
    const { actor, press, values } = row
    assert.ok(label(actor) || Number.isSafeInteger(actor), where + ': нужен участник')
    if (row.startPayload !== undefined) {
      assert.ok(typeof row.startPayload === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(row.startPayload) &&
        press === undefined && !row.inputHash && !row.field && !row.negative && !row.parallel,
      where + ': параметр запуска должен быть отдельным от ввода и нажатия')
    }
    if (press !== undefined) {
      const prior = last.get(String(actor))
      assert.ok(label(press) && prior?.buttons?.filter(b => b === press).length === 1,
        where + ': нет однозначной кнопки «' + press + '» у ' + actor)
    }
    const target = expand(actions[key], values, where)
    if (row.replay !== undefined) {
      assert.ok(typeof row.replay?.foreign === 'boolean' && label(row.replay.from) && label(row.replay.press) && press === undefined &&
        !row.inputHash && !row.field && !row.startPayload && !row.parallel, where + ': неверное действие повтора')
      if (Object.hasOwn(row.replay, 'repeatOf')) {
        const first = route.filter(r => r.key === row.replay.repeatOf)
        assert.ok(!row.replay.foreign && first.length === 1 && first[0].key !== key &&
          String(first[0].actor) === String(actor) && first[0].press === row.replay.press &&
          !first[0].replay && !first[0].parallel && !target.full,
        where + ': повтору нужен исходный успешный шаг того же участника и та же кнопка')
        assert.deepEqual(target, expand(actions[first[0].key], first[0].values, where),
          where + ': повтор изменил исходную квитанцию')
      } else assert.ok(target.full === 'refusal' && target.text, where + ': повтору нужен точный отказ')
    }
    last.set(String(actor), target)
    counts[key] = (counts[key] || 0) + 1
    route.push(row)
    return target
  }
  function finish () {
    assert.ok(route.length, 'Пустой маршрут модели')
    for (const step of route) {
      if (step.replay?.repeatOf) assert.equal(counts[step.replay.repeatOf], 1, 'Неоднозначный исходный шаг повтора')
    }
    validateDeadlines(route)
    if (route.some(row => Object.hasOwn(row, 'recordCode'))) codeLinks(route, actions)
    return { counts: { ...counts }, steps: route.length, digest: digest({ route, screens: route.map(r => actions[r.key]) }) }
  }
  return { add, finish }
}

function compile (actions, route) {
  assert.ok(Array.isArray(route), 'Нужен последовательный маршрут модели')
  const c = collector(actions)
  for (const r of route) c.add(r)
  return c.finish()
}

// drive uses the real scenario data, including loops. model receives inputs
// only. It cannot read the expected response through the callback argument.
// Validate the actual data array supplied to both the model and the driver.
// Do not require or execute a scenario in the static inspector.
function checkSteps (steps, required = []) {
  assert.ok(Array.isArray(steps) && steps.length && Array.isArray(required), 'Нужен массив steps')
  for (const [i, step] of steps.entries()) {
    const where = 'steps[' + i + '] ' + (step?.key || '')
    assert.ok(step && valid.test(step.key || '') && (label(step.actor?.id ?? step.actor) ||
      Number.isSafeInteger(step.actor?.id ?? step.actor)), where + ': нет key или actor')
    if (step.actor && typeof step.actor === 'object' && (Object.hasOwn(step.actor, 'имя') || Object.hasOwn(step.actor, 'first_name'))) {
      assert.ok(label(step.actor.first_name), where + ': у участника нужен first_name для Telegram и MAX')
    }
    if (required.includes('event') || step.event !== undefined) {
      assert.ok(step.event && typeof step.event === 'object' && !Array.isArray(step.event), where + ': нет объекта event')
    }
    for (const path of required) {
      let value = step
      for (const key of path.split('.')) {
        assert.ok(value != null && Object.hasOwn(value, key) && value[key] != null, where + ': нет ' + path)
        value = value[key]
      }
    }
  }
  return steps
}

async function rehearse ({ actions, drive, model, cases, evaluate, human, steps, required }) {
  if (steps !== undefined || required !== undefined) checkSteps(steps, required)
  const expected = structuredClone(actions)
  if (cases !== undefined || evaluate !== undefined) {
    await require('./workflow-cases').checkDecisions(cases, evaluate)
  }
  const c = collector(expected)
  const route = []
  let busy = false, failed = false, closed = false
  async function step (key, args = {}) {
    try {
      assert.ok(!failed && !busy && !closed, 'Действия модели должны выполняться последовательно через await')
      busy = true
      const { actor, press, input, values, check } = args
      const row = { key, actor }
      for (const k of ['as', 'field', 'negative', 'startPayload', 'replay']) if (args[k] !== undefined) row[k] = args[k]
      if (press !== undefined) row.press = press
      if (values !== undefined) row.values = structuredClone(values)
      if (Object.hasOwn(args, 'input')) {
        assert.notEqual(input, undefined, key + ': не подготовлен ввод')
        row.inputHash = digest(input)
        if (human || row.field) require('./workflow-human').input(input, row)
      }
      const target = c.add(row)
      const actual = await model(key, structuredClone({ actor, press, input }))
      if (target.full) {
        assert.equal(typeof check, 'function', key + ': нужна предметная проверка полного ожидания')
        if (target.full === 'refusal' && target.text) {
          assert.equal(actual?.text, target.text, key + ': текст отказа')
          assert.deepEqual(actual.buttons, target.buttons, key + ': кнопки отказа')
        }
      } else {
        assert.deepEqual(actual, target, key + ': ответ модели отличается от эталона')
      }
      if (check) assert.equal(await check(actual), true, key + ': проверка модели не подтверждена')
      route.push(row)
      busy = false
      return actual
    } catch (e) { failed = true; throw e }
  }
  await drive(step)
  closed = true
  assert.ok(!busy && !failed, 'Незавершённая проверка модели')
  const result = c.finish()
  if (steps) assert.deepEqual(route.map(r => [r.key, String(r.actor)]),
    steps.map(s => [s.key, String(s.actor?.id ?? s.actor)]), 'Маршрут не совпадает с исходными steps')
  const copy = JSON.parse(JSON.stringify({ actions: expected, route }))
  if (human) require('./workflow-human').route(human, copy)
  assert.deepEqual(compile(copy.actions, copy.route), result, 'Маршрут не переносится в JSON')
  return { ...copy, counts: result.counts, routeDigest: result.digest }
}

function cursor (route) {
  let index = 0, invalid = false, pending, current
  const bindings = new Map(), codes = new Map()
  const links = route.some(row => row.recordCode) ? codeLinks(route) : new Map()
  return {
    bindRecordCode (key, rows) {
      try {
        const source = route[index]
        assert.ok(!invalid && !pending && source?.key === key && source.recordCode && !codes.has(key),
          'Код можно получить только перед объявленным шагом ' + key)
        const code = storedCode(source.recordCode, rows)
        assert.ok(![...codes.values()].includes(code), key + ': повтор выданного кода')
        codes.set(key, code)
        return code
      } catch (e) { invalid = true; throw e }
    },
    current: () => current,
    bindDeadline (key, evidence) {
      try {
        assert.ok(!invalid && pending && current.key === key, 'Нет ожидаемого подтверждения ' + key)
        const { durationMs, offsetMinutes, targets } = pending
        const { before, after, savedStart, savedDue } = evidence
        const due = elapsedDeadline({ before, after, savedStart, savedDue, durationMs })
        for (const t of targets) bindings.set(t.key, { target: t, value: deadlineValue(due, offsetMinutes, t) })
        pending = null
        return { key, before, after, savedStart, savedDue, durationMs }
      } catch (e) { invalid = true; throw e }
    },
    next (key, values, meta) {
      try {
        assert.ok(!pending, 'Сначала подтвердите фактический срок ' + current?.key)
        let r = route[index++]
        if (links.has(key) && r?.key === key) {
          const { rule, input } = links.get(key)
          assert.ok(codes.has(rule.key), key + ': не прочитан код из списка')
          const code = codes.get(rule.key)
          r = input ? { ...r, inputHash: digest(code) } : { ...r, values: { ...r.values, [rule.field]: code } }
        }
        if (bindings.has(key) && r?.key === key) {
          const { target, value } = bindings.get(key)
          r = target.input ? { ...r, inputHash: digest(value) } : { ...r, values: { ...r.values, [target.field]: value } }
        }
        current = r
        pending = r?.deadline
        const where = 'Шаг ' + index + ': ' + key
        assert.ok(!invalid && r && r.key === key, where + ', ожидался ' + r?.key)
        assert.deepEqual(meta?.replay, r.replay, where + ': другой повтор кнопки')
        assert.equal(meta?.startPayload, r.startPayload, where + ': другой параметр запуска')
        if (!meta) assert.ok(!r.inputHash && !r.press, where + ': используйте send или press')
        if (meta) {
          assert.ok(meta.actor?.id != null, where + ': отсутствует участник')
          assert.equal(String(meta.actor?.id), String(r.actor), where + ': другой участник')
          assert.equal(meta.press, r.press, where + ': другая кнопка')
          if (Object.hasOwn(meta, 'input') || r.inputHash) {
            assert.ok(r.inputHash && meta.input !== undefined, where + ': требуется ввод из модели')
            assert.equal(digest(meta.input), r.inputHash, where + ': другой ввод')
          }
        }
        if (values !== undefined) {
          for (const [name, v] of Object.entries(r.values || {})) {
            if (Object.hasOwn(values, name)) assert.deepEqual(values[name], v, where + ': подмена ' + name)
          }
        }
        return r.values
      } catch (e) { invalid = true; throw e }
    },
    finish () { assert.ok(!invalid && !pending && index === route.length, 'Маршрут модели не пройден целиком: ' + index + '/' + route.length) }
  }
}

// Split only user-declared independent groups. A group always stays ordered
// on one isolated fixture. This never partitions a shared ledger by row count.
function independentGroups (items, groupOf, idOf) {
  assert.ok(Array.isArray(items) && items.length, 'Нужна непустая выборка')
  const groups = new Map(), ids = new Set()
  for (const item of items) {
    const group = groupOf(item), id = idOf(item)
    assert.ok(label(group) && valid.test(group), 'Не задана независимая группа')
    assert.ok(label(id) && !ids.has(id), 'Пропуск или повтор ID примера ' + id)
    ids.add(id)
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group).push(item)
  }
  return [...groups].map(([name, items]) => ({ name, items }))
}

module.exports = { withRecordCodes, storedCode, withDeadline, elapsedDeadline, rehearse, compile, cursor, expand, checkSteps, independentGroups }
