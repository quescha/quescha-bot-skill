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

function workflow (root, context, stage) {
  const file = path.join(root, 'coverage.json')
  const lock = path.join(root, 'coverage.sha256')
  const locked = fs.existsSync(lock)
  if (!locked && stage !== 'lock' && !context.required) return null
  if (!fs.existsSync(file)) throw Error('Нет coverage.json рядом с планом')
  const matrix = JSON.parse(fs.readFileSync(file, 'utf8'))
  const errors = review(matrix, context)
  if (errors.length) throw Error(errors.join('\n'))
  const digest = hash(canonical({ matrix, design: context.design, fixture: context.fixture }))
  if (locked) {
    if (fs.readFileSync(lock, 'utf8').trim() !== digest) throw Error('Изменён согласованный план или вход. Повторите разбор в новой версии.')
  } else if (stage === 'lock') {
    fs.writeFileSync(lock, digest + '\n', { flag: 'wx' })
  } else if (stage !== 'design') throw Error('До сборки зафиксируйте план (coverage.sha256)')
  return { digest, contracts: matrix.contracts.length, pairs: matrix.pairs.length, unquoted: unquoted(matrix) }
}

module.exports = { review, workflow, hash }
