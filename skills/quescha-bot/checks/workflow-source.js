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

module.exports = { checkAttachments, checkDocument, checkAssignment, validBlockId, unsupportedLogic }
