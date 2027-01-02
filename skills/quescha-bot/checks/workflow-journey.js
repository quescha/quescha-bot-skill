'use strict'

// One list of user actions. Expected replies and facts stay outside the code under test.
const assert = require('node:assert/strict')
const { checkSteps, rehearse } = require('./workflow-route')

// Register the independent template before appending generated steps.
function defineScreen (actions, key, screen) {
  assert.ok(typeof key === 'string' && /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(key), 'Нужен ключ экрана')
  if (Object.hasOwn(actions, key)) {
    assert.deepEqual(actions[key], screen, key + ': другой эталон уже записан. Задайте отдельный ключ или используйте values')
  } else actions[key] = structuredClone(screen)
}

function journey (steps) {
  const rows = structuredClone(steps)
  checkSteps(rows)
  const started = new Set()
  for (const s of rows) {
    const names = ['start', 'press', 'input', 'upload', 'replay'].filter(k => Object.hasOwn(s, k))
    assert.equal(names.length, 1, s.key + ': одно действие start, press, input, upload или replay')
    assert.ok(s.actor?.id != null, s.key + ': нужен actor с id')
    if (s.startPayload !== undefined) assert.equal(s.start, true, s.key + ': startPayload только при запуске')
    if (names[0] === 'start') assert.equal(s.start, true)
    if (names[0] === 'replay') {
      assert.ok(typeof s.replay?.from === 'string' && s.replay.from.trim() &&
        typeof s.replay.press === 'string' && s.replay.press.trim() && s.fact,
      s.key + ': нужен сохранённый ответ, кнопка и проверка результата')
    }
    if (names[0] === 'press') {
      assert.ok(typeof s.press === 'string' && s.press.trim() && started.has(String(s.actor.id)),
        s.key + ': нет предыдущего ответа этому участнику')
    }
    if (names[0] === 'input') assert.equal(typeof s.input, 'string', s.key + ': передайте текст')
    if (names[0] === 'upload') assert.ok(typeof s.upload?.name === 'string' && s.upload.name.trim(),
      s.key + ': имя входящего файла')
    if (s.fact !== undefined) assert.ok(typeof s.fact === 'string' && s.fact && Object.hasOwn(s, 'expected'),
      s.key + ': нужен независимый эталон факта')
    else assert.ok(!Object.hasOwn(s, 'expected'), s.key + ': укажите имя факта')
    started.add(String(s.actor.id))
  }

  function event (s) {
    const e = { key: s.key, actor: structuredClone(s.actor) }
    for (const k of ['start', 'press', 'input', 'upload', 'startPayload', 'replay']) if (Object.hasOwn(s, k)) e[k] = structuredClone(s[k])
    return e
  }

  async function verify (s, hooks, reply, i) {
    if (s.fact === undefined) return true
    const read = Object.hasOwn(hooks, s.fact) && hooks[s.fact]
    assert.equal(typeof read, 'function', s.key + ': нет проверки ' + s.fact)
    const actual = await read(reply, event(s), i)
    assert.notEqual(actual, undefined, s.key + ': нет наблюдения ' + s.fact)
    assert.deepEqual(actual, s.expected, 'Шаг ' + (i + 1) + ' ' + s.key + ': расходится ' + s.fact)
    return true
  }

  function prepare (actions, hooks) {
    for (const s of rows) {
      assert.ok(Object.hasOwn(actions, s.key), 'Нет экрана ' + s.key)
      if (actions[s.key]?.full) assert.ok(s.fact, s.key + ': полное ожидание требует предметной проверки')
      if (s.fact) assert.ok(Object.hasOwn(hooks, s.fact) && typeof hooks[s.fact] === 'function',
        s.key + ': нет проверки ' + s.fact)
    }
  }

  async function simulate ({ actions, human, model, facts = {} }) {
    prepare(actions, facts)
    let index = 0
    return rehearse({
      actions, human, steps: rows,
      model: async () => model(event(rows[index]), index),
      drive: async step => {
        for (const s of rows) {
          const args = { actor: s.actor.id, check: reply => verify(s, facts, reply, index) }
          for (const k of ['press', 'input', 'values', 'as', 'field', 'negative', 'startPayload', 'replay']) {
            if (Object.hasOwn(s, k)) args[k] = structuredClone(s[k])
          }
          if (s.upload) args.input = s.upload.name
          await step(s.key, args)
          index++
        }
      }
    })
  }

  // Only the real driver checks native replies. Never substitute the model response.
  async function execute (ui, { actions, facts = {} }) {
    prepare(actions, facts)
    assert.ok(!rows.some(s => s.replay), 'Для сохранённых кнопок используйте executeScript')
    const last = new Map()
    for (const [i, original] of rows.entries()) {
      const s = structuredClone(original)
      const { key, actor, values } = s
      const id = String(actor.id)
      let reply
      if (s.start) reply = await ui.start(key, actor, values, s.startPayload)
      else if (s.press) reply = await ui.press(key, actor, last.get(id), s.press, values)
      else if (s.upload) reply = await ui.upload(key, actor, s.upload, values)
      else reply = await ui.send(key, actor, s.input, values)
      await verify(original, facts, reply, i)
      last.set(id, s.upload ? reply.rows : reply)
    }
    return last
  }
  return { simulate, execute }
}

// Run all independent examples before packaging. Every factory supplies fresh
// state. Fail the batch as a whole and show all failing cases in one response.
async function rehearseBatch (examples, create) {
  assert.ok(Array.isArray(examples) && examples.length && typeof create === 'function')
  const flows = new Map(), failures = [], names = new Set()
  for (const item of examples) {
    assert.ok(typeof item?.mode === 'string' && /^[a-zA-Z0-9_-]+$/.test(item.mode) &&
      !names.has(item.mode), 'Нужен уникальный режим ' + item?.mode)
    names.add(item.mode)
  }
  for (const item of examples) {
    try {
      const { steps, ...spec } = await create(structuredClone(item))
      flows.set(item.mode, await journey(steps).simulate(spec))
    } catch (cause) {
      failures.push(new Error(item.mode + ': ' + cause.message, { cause }))
    }
  }
  if (failures.length) throw new AggregateError(failures, failures.map(x => x.message).join('\n'))
  return flows
}

module.exports = { journey, rehearseBatch, defineScreen }
