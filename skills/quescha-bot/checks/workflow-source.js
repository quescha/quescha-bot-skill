'use strict'

// Design and source rehearsal only. Never change the native job or its evidence.
const assert = require('node:assert/strict')

function validBlockId (id) {
  return typeof id === 'string' && /^[A-Za-z0-9]{8}$/.test(id)
}

// Native conditions only. Text inside a quoted operand or placeholder is data.
function unsupportedLogic (expr) {
  if (typeof expr !== 'string') return []
  const bare = expr.replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|#\{[^{}]*\}/g, 'x')
  return [...new Set(bare.match(/&&|\|\||(?<=[\s)])(?:AND|OR|И|ИЛИ)(?=[\s(])/giu) || [])]
}

// Each declared incoming attachment must have its own real question and source.
// Outgoing files and old plans with no declared attachments are unaffected.
function checkAttachments (blocks, human) {
  assert.ok(Array.isArray(blocks), 'Нужен перечень экранов ввода')
  let count = 0
  for (const block of blocks) {
    if (!block || !Object.hasOwn(block, 'incomingFile')) continue
    const key = block.incomingFile
    const at = String(block.stage || block.name || 'Вложение') + ': '
    assert.ok(typeof key === 'string' && key && Object.hasOwn(human?.inputs || {}, key),
      at + 'свяжите входящий файл с полем human.inputs — ' + key)
    const field = human.inputs[key]
    assert.ok(field && field.role === block.role && typeof field.role === 'string' && field.role.trim(),
      at + 'не совпадает роль для ' + key)
    assert.ok(['ask', 'source', 'example'].every(k => typeof field[k] === 'string' && field[k].trim()),
      at + 'для ' + key + ' нужны вопрос, источник и пример')
    count++
  }
  return count
}

// Mutate a complete source identifier, never the expected/requested identifier.
// Only supply paths where all three extensions are distinct business IDs.
async function checkDocument ({ input, expected, identifiers, refused, variants = [] }, decide) {
  assert.ok(Array.isArray(identifiers) && identifiers.length && refused !== undefined,
    'Укажите пути к идентификаторам документа и результат при подмене')
  assert.ok(Array.isArray(variants), 'Нужен массив подмен')
  const all = [...variants]
  for (const item of identifiers) {
    const path = typeof item === 'string' ? item : item?.path
    assert.ok(typeof path === 'string' && path.length, 'Нужен путь к полю документа')
    let id = input
    for (const key of path.split('.')) {
      assert.ok(id && typeof id === 'object' && Object.hasOwn(id, key) &&
        !['__proto__', 'prototype', 'constructor'].includes(key), 'Нет поля ' + path)
      id = id[key]
    }
    assert.ok(typeof id === 'string' && id.trim(), 'Нужен текстовый номер в ' + path)
    const token = typeof item === 'string' ? id : item.token
    assert.ok(typeof token === 'string' && token.trim() && id.split(token).length === 2,
      'Укажите одно точное вхождение номера в ' + path)
    const label = typeof item === 'string' ? path : path + ':' + token
    for (const suffix of ['0', '-10', '.10']) {
      const value = id.replace(token, () => token + suffix)
      all.push({ id: label + '+' + suffix, path, value, expected: refused })
    }
  }
  return require('./workflow-cases').checkEvidence({ input, expected, variants: all }, decide)
}

// Keep the old attempt in the model. Change only the current assignment.
// Collect all observations, including side effects, even when an action is denied.
async function checkAssignment ({ input, expected, changes }, observe) {
  assert.ok(Array.isArray(changes) && changes.length, 'Укажите изменения назначения')
  for (const row of [{ expected }, ...changes]) {
    const e = row.expected
    assert.ok(e && Object.hasOwn(e, 'status') && e.status !== undefined &&
      Array.isArray(e.recipients) && Array.isArray(e.files) && Array.isArray(e.writes),
    'Сверьте статус, всех адресатов, файлы и записи для ' + (row.id || 'original'))
  }
  return require('./workflow-cases').checkEvidence({ input, expected, variants: changes }, observe)
}

// Assemble declared fragments without evaluating them or modifying existing
// programs. Dependencies come from the author, never inferred from JS text.
function actionSource (parts, roots, body) {
  assert.ok(parts && Array.isArray(roots) && typeof body === 'string' && body.trim())
  const out = [], seen = new Set(), stack = new Set()
  function emit (key) {
    assert.ok(typeof key === 'string' && Object.hasOwn(parts, key), 'Нет части действия ' + key)
    if (seen.has(key)) return
    assert.ok(!stack.has(key), 'Цикл частей действия ' + key)
    stack.add(key)
    const { code, needs = [] } = parts[key]
    assert.ok(typeof code === 'string' && code.trim() && Array.isArray(needs))
    for (const dep of needs) emit(dep)
    out.push(code)
    stack.delete(key)
    seen.add(key)
  }
  for (const key of roots) emit(key)
  return [...out, body].join('\n;\n')
}

// Advisory only. Count a common prefix once per group, leave code and
// criteria untouched. Never print source, runtime values or customer text.
function codeFootprint (scenarios) {
  const groups = new Map()
  let count = 0, bytes = 0
  for (const scenario of scenarios) {
    const actions = typeof scenario.actions === 'string' ? JSON.parse(scenario.actions) : scenario.actions
    if (!Array.isArray(actions)) continue
    for (const action of actions) {
      const text = action?.jscode?.data
      if (action?.action?.value !== 'jscode' || typeof text !== 'string') continue
      count++
      bytes += Buffer.byteLength(text)
      if (text.length < 8192) continue
      const key = text.slice(0, 8192)
      const batch = groups.get(key)
      if (!batch) {
        groups.set(key, { first: text, length: text.length, copies: 1 })
        continue
      }
      let end = 8192
      const n = Math.min(batch.length, text.length)
      while (end < n && text.charCodeAt(end) === batch.first.charCodeAt(end)) end++
      batch.length = end
      batch.copies++
    }
  }
  let repeatedBytes = 0, largest
  for (const { first, length, copies } of groups.values()) {
    if (copies < 2) continue
    const prefixBytes = Buffer.byteLength(first.slice(0, length))
    const repeated = prefixBytes * (copies - 1)
    if (!largest || repeated > largest.repeated) largest = { copies, prefixBytes, repeated }
    repeatedBytes += repeated
  }
  return { count, bytes, repeatedBytes, largest }
}

module.exports = { actionSource, codeFootprint, checkAttachments, checkDocument, checkAssignment, validBlockId, unsupportedLogic }
