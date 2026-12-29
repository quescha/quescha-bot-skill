'use strict'

// Только срок всего прогона. Не меняет время ответа, VM или ожидания одного шага.
const MAX_TIMER_MS = 2147483647
function positive (name, value) {
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_TIMER_MS) {
    throw new RangeError(name + ' должен быть целым числом от 1 до ' + MAX_TIMER_MS)
  }
  return value
}

function runBudget ({ steps, stepMs, timeoutMs, outerMs, extraMs = 0 }) {
  if (extraMs !== 0) positive('extraMs', extraMs)
  const minimumMs = positive('steps', steps) * positive('stepMs', stepMs)
  // 50% на обработку событий, минута на старт и завершение сценария.
  // Явные затраты сверх окон (например, реальный таймаут ИИ) могут
  // превышать обычный резерв. Не прибавляем их к нему второй раз.
  const recommendedMs = positive('recommendedMs', minimumMs + Math.max(Math.ceil(minimumMs / 2), extraMs) + 60000)
  const runMs = timeoutMs === undefined ? recommendedMs : positive('timeoutMs', timeoutMs)
  // Резерв на подготовку и очистку окружения за пределами сценария.
  const recommendedOuterMs = positive('recommendedOuterMs', Math.max(runMs, recommendedMs) + 300000)
  const problems = []
  if (runMs < recommendedMs) problems.push('Для всего сценария выделите минимум ' + recommendedMs + ' мс с запасом')
  if (outerMs !== undefined && positive('outerMs', outerMs) < recommendedOuterMs) {
    problems.push('Для внешней команды выделите минимум ' + recommendedOuterMs + ' мс с запасом')
  }
  // Интервал опроса и повод проверить возможный простой. Оба значения
  // используются наблюдателем, не запускают таймер и не прерывают команду.
  const pollMs = Math.min(runMs, 60000)
  const checkProgressAfterMs = Math.min(runMs, Math.max(120000, 3 * stepMs))
  return { ok: !problems.length, steps, stepMs, minimumMs, recommendedMs, recommendedOuterMs,
    pollMs, checkProgressAfterMs, problems }
}

function budgetFromArgs (args) {
  const flags = new Map([
    ['--steps', 'steps'], ['--step-ms', 'stepMs'], ['--extra-ms', 'extraMs'],
    ['--timeout-ms', 'timeoutMs'], ['--outer-ms', 'outerMs']
  ])
  const options = {}
  for (let i = 0; i < args.length; i += 2) {
    const name = flags.get(args[i])
    if (!name || Object.hasOwn(options, name) || !/^[1-9]\d*$/.test(args[i + 1])) {
      throw new Error('Проверьте параметр ' + args[i] + '. Каждое число задаётся один раз в миллисекундах, steps — в событиях.')
    }
    options[name] = Number(args[i + 1])
  }
  if (!options.steps || !options.stepMs) throw new Error('Укажите --steps N и --step-ms N')
  const report = runBudget(options)
  const message = [
    'На события ' + report.minimumMs + ' мс, на весь сценарий ' + report.recommendedMs +
      ' мс, на внешнюю команду ' + report.recommendedOuterMs + ' мс.',
    'Опрашивайте процесс каждые ' + report.pollMs + ' мс. Через ' + report.checkProgressAfterMs +
      ' мс без продвижения проверьте причину паузы. Об отказе среды сообщите сразу.',
    ...report.problems
  ].join('\n')
  return { ...report, message }
}

if (require.main === module) {
  try {
    const report = budgetFromArgs(process.argv.slice(2))
    console.log(JSON.stringify(report, null, 2))
    process.exitCode = report.ok ? 0 : 1
  } catch (error) {
    console.error(error.message)
    process.exitCode = 2
  }
}

module.exports = { runBudget, budgetFromArgs }
