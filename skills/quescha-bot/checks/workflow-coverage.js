'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const list = value => Array.isArray(value) ? value : []
const nonempty = value => typeof value === 'string' && value.trim().length > 0
const detail = value => nonempty(value) && value.trim().length >= 10
const hash = data => crypto.createHash('sha256').update(data).digest('hex')
const canonical = value => JSON.stringify(value, (_, item) =>
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item)

// A reviewer still needs to check meaning, omitted alternatives and the actual observations.
function review (matrix, { outcomes, tasks, evidence, requirements }) {
  const errors = []
  const rows = list(matrix?.contracts)
  const pairs = list(matrix?.pairs)
  const indexed = new Map()
  const links = new Set()
  const refs = new Map()
  const items = list(requirements || outcomes)
  const check = (ok, message) => { if (!ok) errors.push(message) }
  check(detail(matrix?.brief) && rows.length, 'Нужны исходное задание brief и contracts')
  check(!/(?:\d+\s+(?:chars|tokens|characters)\s+truncated|warning:\s*truncated output|output truncated to \d+)/i.test(matrix?.brief || ''),
    'В brief попала пометка об усечении. Прочитайте исходный раздел файла напрямую до фиксации')
  check(pairs.length, 'Нужна контрольная пара pairs')
  for (const item of items) {
    check(nonempty(item?.id) && !refs.has(item.id), 'Повтор или пропуск id исхода')
    if (requirements) {
      check([item?.description, item?.test, item?.mutation].every(nonempty), 'Нужны description, test и mutation')
    }
    refs.set(item?.id, item)
  }
  for (const row of rows) {
    const key = row?.id
    check(typeof key === 'string' && /^[a-z][a-z0-9-]*$/.test(key) && !indexed.has(key), 'Неверный или повторный id в contracts')
    indexed.set(key, row)
    check(nonempty(row?.quote) && nonempty(matrix?.brief) && matrix.brief.includes(row.quote), key + ': quote отсутствует в задании')
    for (const field of ['input', 'recipient', 'result']) check(detail(row?.[field]), key + ': уточните ' + field)
    check(refs.has(row?.outcome), key + ': нет исхода ' + row?.outcome)
    links.add(row?.outcome)
    if (row?.task !== undefined) check(list(tasks).some(t => t?.id === row.task), key + ': неизвестная задача')
  }
  for (const task of list(tasks)) {
    if (task?.critical) check(rows.some(r => r?.task === task.id), 'Не покрыта критическая задача ' + task.id)
  }
  for (const pair of pairs) {
    const key = pair?.contract
    const left = indexed.get(key)?.outcome
    const right = pair?.counter
    check(indexed.has(key) && refs.has(right) && left !== right, key + ': нужны два разных исхода контрольной пары')
    links.add(right)
    for (const field of ['change', 'difference', 'invariant']) check(detail(pair?.[field]), key + ': уточните ' + field)
    check(pair?.difference !== pair?.invariant, key + ': разделите изменение и неизменный факт')
    if (requirements) check(refs.get(left)?.test !== refs.get(right)?.test, key + ': нужны разные тесты пары')
    if (evidence) {
      const observed = id => list(evidence).find(r => r?.id === id && r.status === 'pass')?.observed?.trim()
      const a = observed(left), b = observed(right)
      check(detail(a) && detail(b) && a !== b, key + ': нужны разные наблюдения пары')
    }
  }
  if (requirements) for (const id of refs.keys()) check(links.has(id), 'Требование без связи с заданием ' + id)
  return errors
}

// Only a reviewer can distinguish context from a missing requirement.
function unquoted ({ brief, contracts }) {
  const chars = brief.split('')
  for (const { quote } of contracts) {
    for (let i = brief.indexOf(quote); i >= 0; i = brief.indexOf(quote, i + quote.length)) {
      chars.fill('\n', i, i + quote.length)
    }
  }
  return chars.join('').split(/\n+/).map(s => s.trim()).filter(s => /[\p{L}\p{N}]/u.test(s))
}

// Functional routes belong to the locked matrix. No bot code runs during design.
function routePlan (routes, items) {
  const nodes = new Map()
  const scenarios = new Map()
  const edges = new Map()
  const used = new Set()
  const totals = { blocks: 0, screens: 0, events: 0, scenarios: 0, actions: 0, branches: 0, buttons: 0, links: 0, pairs: 0 }
  const ensure = (ok, msg) => { if (!ok) throw Error('routes: ' + msg) }
  const many = (value, field) => {
    ensure(value === undefined || Array.isArray(value), field + ' должен быть массивом')
    return list(value)
  }
  const put = (index, item) => {
    ensure(nonempty(item?.id) && item.id === item.id.trim() && !index.has(item.id), 'пропущен или повторён id ' + item?.id)
    index.set(item.id, item)
  }
  ensure(list(routes?.blocks).length, 'нужна ведомость блоков и маршрутов до кода')
  for (const b of routes.blocks) {
    put(nodes, b)
    ensure(nonempty(b.title) && nonempty(b.role), b.id + ' без роли или назначения')
    ensure([undefined, 'block', 'app', 'event'].includes(b.kind), b.id + ' неизвестный тип узла')
    totals[b.kind === 'app' ? 'screens' : b.kind === 'event' ? 'events' : 'blocks']++
    edges.set(b.id, new Set())
  }
  const connect = (from, rows, field) => {
    for (const row of many(rows, field)) {
      ensure(Array.isArray(row) && row.length === 2 && nonempty(row[0]) && nodes.has(row[1]), from + ' неверная ссылка ' + field + ' ' + JSON.stringify(row))
      edges.get(from).add(row[1])
    }
  }
  for (const s of many(routes.scenarios, 'scenarios')) {
    put(scenarios, s)
    ensure(list(s.steps).length && s.steps.every(nonempty), s.id + ' заполни действия steps')
    totals.scenarios++
    totals.actions += s.steps.length
    for (const key of ['branches', 'templates']) {
      const rows = many(s[key], key)
      ensure(rows.every(nonempty), s.id + ' пустой элемент ' + key)
      totals[key === 'branches' ? 'branches' : 'buttons'] += rows.length
    }
    totals.links += many(s.jumps, 'jumps').length
  }
  for (const b of nodes.values()) {
    for (const field of ['buttons', 'conditions', 'auto']) {
      connect(b.id, b[field], field)
      totals.links += list(b[field]).length
    }
    totals.buttons += list(b.buttons).length
    ensure(b.after === undefined || (b.after && typeof b.after === 'object' && !Array.isArray(b.after)), b.id + ' after должен быть объектом')
    const calls = Object.values(b.after || {})
    if (b.before != null) calls.push(b.before)
    for (const id of calls) {
      ensure(scenarios.has(id), b.id + ' неизвестный сценарий ' + id)
      used.add(id)
      connect(b.id, scenarios.get(id).jumps, 'jumps')
    }
    totals.pairs += edges.get(b.id).size
  }
  for (const id of scenarios.keys()) ensure(used.has(id), 'сценарий без вызова ' + id)
  const entries = new Set(many(routes.entries, 'entries'))
  ensure(entries.size > 0, 'укажи точки входа entries')
  const seen = new Set(entries)
  for (const id of seen) {
    ensure(nodes.has(id), 'неизвестный вход ' + id)
    for (const to of edges.get(id)) seen.add(to)
  }
  for (const id of nodes.keys()) ensure(seen.has(id), 'недостижим ' + id)
  const outcomes = new Set(items.map(item => item.id))
  const paths = routes.paths
  ensure(paths && typeof paths === 'object' && !Array.isArray(paths), 'нужны пути к исходам paths')
  for (const id of Object.keys(paths)) ensure(outcomes.has(id), 'неизвестный исход ' + id)
  for (const id of outcomes) {
    const path = Object.hasOwn(paths, id) ? list(paths[id]) : []
    ensure(path.length > 0 && entries.has(path[0]), id + ' нужен путь от входа до результата')
    for (let i = 1; i < path.length; i++) {
      ensure(edges.get(path[i - 1]).has(path[i]), id + ' нет перехода ' + path[i - 1] + ' → ' + path[i])
    }
  }
  return totals
}

// This is a signal for inspecting differences, never a quota or evidence of a working route.
function routeComparison (planned, bot) {
  const count = rows => (typeof rows === 'string' ? JSON.parse(rows) : rows).length
  const actual = {
    blocks: list(bot.messages).reduce((n, m) => n + count(m.message), 0),
    scenarios: list(bot.external).length,
    actions: list(bot.external).reduce((n, s) => n + count(s.actions), 0)
  }
  const changed = Object.keys(actual).filter(k => actual[k] !== planned[k])
  return { actual, changed }
}

function workflow (root, context, stage) {
  const file = path.join(root, 'coverage.json')
  const lock = path.join(root, 'coverage.sha256')
  const locked = fs.existsSync(lock)
  if (!locked && stage !== 'lock' && !context.required) return null
  if (!fs.existsSync(file)) throw Error('Нет coverage.json рядом с планом')
  const matrix = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (matrix.human !== undefined) {
    if (context.outcomes) throw Error('Укажите human только в паспорте')
    if (!matrix.rehearsal) throw Error('human: нужны маршруты rehearsal')
    require('./workflow-human').design(matrix.human)
  }
  if (matrix.rehearsal !== undefined) {
    const modes = matrix.rehearsal
    if (context.outcomes) throw Error('Укажите rehearsal только в паспорте')
    if (!nonempty(modes?.smoke) || !nonempty(modes?.full) || !Object.values(modes).every(nonempty) ||
      new Set(Object.values(modes)).size !== Object.keys(modes).length) {
      throw Error('rehearsal: нужны разные имена тестов smoke, full и дополнительных маршрутов')
    }
    if (!context.requirements?.some(r => r.test === modes.full)) throw Error('rehearsal.full: укажите тест из requirements')
    if (!locked && !matrix.human) throw Error('human: для новых маршрутов укажите роли и источники ввода до фиксации')
  }
  if (matrix.testContracts !== undefined) {
    if (context.outcomes) throw Error('Укажите testContracts только в паспорте')
    require('./workflow-contracts').validatePlan(matrix.testContracts)
  }
  require('./workflow-transitions').requiredCases(matrix.transitionChecks)
  const errors = review(matrix, context)
  if (errors.length) throw Error(errors.join('\n'))
  // Existing locked workspaces keep their original digest and checks.
  const routes = !locked || matrix.routes !== undefined
    ? routePlan(matrix.routes, context.requirements || context.outcomes)
    : null
  if (routes && context.outcomes && stage !== 'design') {
    const r = context.design.routeReview
    if (!detail(r?.probe) || !detail(r?.decision) || !context.outcomes.some(o => o.id === r?.outcome)) {
      throw Error('routeReview: до lock запишите независимый пример главного агента, исход и решение')
    }
  }
  const digest = hash(canonical({ matrix, design: context.design, fixture: context.fixture }))
  if (locked) {
    if (fs.readFileSync(lock, 'utf8').trim() !== digest) throw Error('Изменён согласованный план или вход. Повторите разбор в новой версии.')
  } else if (stage === 'lock') {
    fs.writeFileSync(lock, digest + '\n', { flag: 'wx' })
  } else if (stage !== 'design') throw Error('До сборки зафиксируйте план (coverage.sha256)')
  return { digest, contracts: matrix.contracts.length, pairs: matrix.pairs.length, unquoted: unquoted(matrix),
    ...(matrix.transitionChecks && { transitionChecks: matrix.transitionChecks }),
    ...(routes ? { routes } : {}) }
}

module.exports = { review, workflow, hash, routePlan, routeComparison }
