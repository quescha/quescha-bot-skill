'use strict'

const assert = require('node:assert/strict')
const id = value => (typeof value === 'string' && value.trim() === value && value.length > 0) ||
  Number.isSafeInteger(value)

function record (value, name) {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length > 0, 'Нужны проверяемые поля ' + name)
}

// Let the caller project independent observations into small, comparable
// records. Capture expected data before any callbacks can mutate shared state.
async function checkCycle (spec, route = 'decision', invoke = (_, fn) => fn()) {
  assert.ok(['decision', 'single'].includes(route))
  const { key, author, reviewer, submit, read, rejectSelf, decide, report } = spec
  const expected = structuredClone(spec.expected)
  assert.ok(id(key) && id(author), 'Нужны ключ и автор')
  record(expected.saved, 'saved')
  record(expected.report, 'report')
  if (route === 'decision') {
    assert.ok(id(reviewer) && String(reviewer) !== String(author), 'Нужен другой проверяющий')
    record(expected.rejected, 'rejected')
    record(expected.decided, 'decided')
    assert.notDeepEqual(expected.saved, expected.decided)
  }
  const observe = async (stage, data, actor) => {
    const row = await read(key)
    assert.equal(row.key, key, 'Чужая запись на этапе ' + stage)
    assert.equal(row.author, author, 'Изменился автор')
    if (actor != null) assert.equal(row.reviewer, actor, 'Неверный проверяющий')
    else assert.ok(row.reviewer == null, 'Решение уже принято')
    assert.deepEqual(row.data, data, 'Неверные данные на этапе ' + stage)
    return structuredClone(row)
  }
  await invoke('submit', () => submit(author, key))
  const initial = await observe('saved', expected.saved)
  let final = initial
  if (route === 'decision') {
    const denial = await invoke('rejectSelf', () => rejectSelf(author, key))
    assert.deepEqual(denial, expected.rejected, 'Проверка попытки самоподтверждения')
    assert.deepEqual(await observe('rejected', expected.saved), initial, 'Отказ изменил запись')
    await invoke('decide', () => decide(reviewer, key))
    final = await observe('decided', expected.decided, reviewer)
  }
  const result = await report(key)
  assert.equal(result.key, key, 'Показан результат другого объекта')
  assert.deepEqual(result.data, expected.report, 'Неверный итог')
  assert.deepEqual(structuredClone(await read(key)), final, 'Просмотр изменил рабочие данные')
  return { route, readBack: true, independent: route === 'decision', report: true }
}

module.exports = { checkCycle }
