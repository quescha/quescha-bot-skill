'use strict'

const assert = require('node:assert/strict')

// Each entry corresponds to one clock installation, not to an individual UI
// step. Pass the windows for one continuous workflow in execution order.
function checkClockWindows (windows) {
  assert.ok(Array.isArray(windows) && windows.length, 'Нет интервалов')
  let previousEnd = -Infinity
  for (const window of windows) {
    const { start, end = start, until } = window
    assert.ok(Number.isSafeInteger(start) && Number.isSafeInteger(end) && end >= start,
      'Ожидаются начало и конец в миллисекундах UTC')
    assert.ok(start > previousEnd, 'Повторная установка времени или откат часов. Объедините действия одного момента')
    // Strict clocks have a real, exclusive boundary (e.g. the next minute).
    // A missing end must not silently count as a zero-duration route.
    if (until !== undefined) {
      assert.ok(Number.isSafeInteger(until) && until > start && Number.isSafeInteger(window.end),
        'Для ограниченного окна нужны момент завершения и следующая граница')
      assert.ok(end < until, 'Выход за границу окна на ' + (end - until) + ' мс. Проверьте нагрузку и длительность группы')
    }
    previousEnd = end
  }
}

// Preflight for a retry on the same storage. Does not certify fault injection.
function checkRecoveryPlan ({ required, injected, workerExits, storageDisposed }) {
  const failures = ['retained', 'exception']
  assert.ok(failures.includes(required) && failures.includes(injected), 'Укажите вид сбоя очистки')
  assert.equal(injected, required, 'Вид проверяемого сбоя изменился')
  assert.equal(typeof workerExits, 'boolean', 'Проверьте завершение процесса')
  assert.equal(storageDisposed, false, 'Повтор после удаления базы не проверяет восстановление')
  assert.equal(workerExits, false, 'Для повтора в том же процессе нужен работающий обработчик')
}

// Snapshots are read independently from storage. Pass immutable business
// rows for the operation scope in stable order, including unrelated old rows.
function checkDraftRecovery ({ before, saved, retried, expectedFact }) {
  assert.ok(expectedFact && typeof expectedFact === 'object', 'Нужен эталон новой записи')
  for (const s of [before, saved, retried]) {
    assert.ok(s && Array.isArray(s.facts) && Object.hasOwn(s, 'own') && s.others != null, 'Нужны снимки записей и черновиков')
  }
  assert.ok(before.own != null, 'До сохранения нужен черновик')
  assert.deepEqual(saved.facts, [...before.facts, expectedFact], 'Должна добавиться одна точная запись')
  assert.deepEqual(saved.own, before.own, 'Сбой очистки не подтверждён')
  assert.deepEqual(saved.others, before.others, 'Изменились чужие черновики')
  assert.deepEqual(retried.facts, saved.facts, 'Повтор изменил записи')
  assert.deepEqual(retried.others, before.others, 'Повтор изменил чужие черновики')
}

module.exports = { checkClockWindows, checkRecoveryPlan, checkDraftRecovery }
