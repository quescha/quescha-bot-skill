'use strict'

// The table holds expectations. Only explicit readers can provide observations.
// Model and native executions have independent readers and private snapshots.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { journey, defineScreen } = require('./workflow-journey')
const { expand } = require('./workflow-route')
const { timerStages, scenarioTime } = require('./workflow-cases')
const operations = require('./workflow-operations')
const { byChannel } = require('./stend-variants')
const own = (o, name) => o != null && Object.hasOwn(o, name)
const clone = structuredClone
const fingerprint = spec => createHash('sha256').update(JSON.stringify(spec)).digest('hex')
const valid = s => typeof s === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(s)
const object = o => o && typeof o === 'object' && !Array.isArray(o)
function only (o, allowed, where) {
  assert.ok(object(o), where + ': нужен объект')
  for (const k of Object.keys(o)) assert.ok(allowed.includes(k), where + ': неизвестное поле ' + k)
}
function parts (path) {
  assert.ok(typeof path === 'string' && path && path.split('.').every(k => k &&
    !['__proto__', 'prototype', 'constructor'].includes(k)), 'Недопустимый путь ' + path)
  return path.split('.')
}
function get (data, path) {
  let value = data
  for (const k of parts(path)) {
    assert.ok(own(value, k) && value[k] !== undefined, 'Нет фактического поля ' + path)
    value = value[k]
  }
  return value
}
function select (value, channel) {
  if (Array.isArray(value)) return value.map(v => select(v, channel))
  if (!object(value)) return value
  if (own(value, '$channel')) {
    const pair = value.$channel
    only(value, ['$channel'], '$channel')
    only(pair, ['tg', 'max'], '$channel')
    assert.ok(own(pair, 'tg') && own(pair, 'max'), 'Нужны оба значения $channel')
    return select(pair[channel], channel)
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, select(v, channel)]))
}
function assertPaths (step, expected, actual) {
  for (const [path, target] of Object.entries(expected)) {
    assert.deepEqual(get(actual, path), target, step + ': расходится ' + path)
  }
}
function snapshots (row) {
  const before = [...Object.keys(row.before || {}), ...(row.unchanged || []), ...Object.keys(row.append || {})]
  const after = [...Object.keys(row.expect || {}), ...(row.unchanged || []), ...Object.keys(row.append || {}), ...Object.values(row.result || {})]
  return { before: [...new Set(before)], after: [...new Set(after)] }
}
// An explicit change of phase advances both channels to the same instant.
// Each following action starts after the previous one actually finished.
function schedule (timeline, rows, race) {
  only(timeline, ['base', 'at'], 'timeline')
  const { base, at = {} } = timeline
  assert.ok(object(at) && !race && !rows.some(r => r.tick), 'Отделите таймер и гонку от timeline')
  const anchors = new Set(Object.keys(at))
  let current = base, epoch = scenarioTime(base).epoch
  for (const row of rows) {
    if (own(at, row.key)) {
      assert.ok(anchors.delete(row.key) && !row.commit, row.key + ': нужен однозначный шаг вне подтверждения preview')
      current = at[row.key]
      const next = scenarioTime(current).epoch
      assert.ok(current.timeZone === base.timeZone && next >= epoch, row.key + ': время пошло назад или изменился пояс')
      epoch = next
    }
    row.calendar = current
    row.epoch = epoch
  }
  assert.equal(anchors.size, 0, 'Нет шага timeline: ' + [...anchors].join(', '))
}

function prepare (spec, channel) {
  assert.ok(['tg', 'max'].includes(channel), 'Укажите tg или max')
  only(spec, ['actors', 'steps', 'lookup', 'race', 'smoke', 'timeline', 'recordCodes'], 'script')
  assert.ok(Array.isArray(spec.steps) && spec.steps.length, 'Нужны steps')
  // Reject hidden functions, sparse arrays, undefined, special numbers and non-JSON values.
  assert.deepEqual(JSON.parse(JSON.stringify(spec)), spec, 'Таблица должна переноситься в JSON')
  const { actors, steps, lookup = {}, race } = select(spec, channel)
  assert.ok(object(lookup))
  for (const [name, query] of Object.entries(lookup)) {
    only(query, ['list', 'where'], name)
    assert.ok(valid(name) && valid(query.list) && !own(lookup, query.list), name + ': неверный источник строк')
    assert.ok(object(query.where) && Object.keys(query.where).length &&
      Object.values(query.where).every(v => ['string', 'number', 'boolean'].includes(typeof v)), name + ': нужен точный ключ строки')
  }
  assert.ok(object(actors), 'Нужны actors')
  const ids = new Set()
  for (const [name, actor] of Object.entries(actors)) {
    assert.ok(valid(name) && (Number.isSafeInteger(actor?.id) || (typeof actor?.id === 'string' && actor.id.trim())), 'Нет участника ' + name)
    assert.ok(!ids.has(String(actor.id)), 'Повтор id у ' + name)
    ids.add(String(actor.id))
  }
  const actions = {}, uiSteps = [], saved = new Map(), stages = [], results = new Set()
  const rows = steps.map((s, i) => {
    const where = 'steps[' + i + ']'
    const checks = ['before', 'expect', 'unchanged', 'append', 'result', 'rules']
    const tick = own(s, 'tick')
    only(s, checks.concat(tick ? ['tick', 'at'] :
      ['key', 'actor', 'screen', 'start', 'press', 'replay', 'from', 'input', 'upload', 'values', 'as', 'field', 'negative', 'startPayload', 'save', 'preview', 'work', 'file', 'document', 'remote']), where)
    const name = tick ? s.tick : s.key
    for (const k of ['before', 'expect', 'append', 'result']) {
      if (own(s, k)) assert.ok(object(s[k]) && Object.keys(s[k]).length, where + ': пустое поле ' + k)
    }
    if (own(s, 'unchanged')) assert.ok(Array.isArray(s.unchanged) && s.unchanged.length, where + ': пустой unchanged')
    for (const [path, add] of Object.entries(s.append || {})) {
      assert.ok(Array.isArray(add) && add.length && !s.unchanged?.includes(path), where + ': append ' + path)
    }
    for (const id of Object.keys(s.result || {})) {
      assert.ok(valid(id) && !results.has(id), where + ': неверный или повторный результат ' + id)
      results.add(id)
    }
    const paths = snapshots(s)
    operations.effects(s, paths)
    if (own(s, 'document')) {
      only(s.document, ['id', 'read', 'parse'], name)
      assert.ok(!s.file && !s.preview && [s.document.id, s.document.read, s.document.parse].every(valid), 'Нужны id, read и parse документа')
    }
    for (const path of [...paths.before, ...paths.after]) parts(path)
    if (tick) {
      stages.push(name)
      if (own(s, 'at')) scenarioTime(s.at)
      assert.ok(s.expect, where + ': проверьте результат таймера, включая отправки')
    } else {
      assert.ok(own(actors, s.actor), where + ': нет участника ' + s.actor)
      if (own(s, 'screen')) defineScreen(actions, name, s.screen)
      assert.ok(own(actions, name), where + ': нет экрана ' + name)
      const target = expand(actions[name], s.values, name)
      if (target.full && !target.text) assert.ok(s.expect || ((s.file || s.document) && target.full === 'file'), name + ': нужна предметная проверка ответа')
      if (own(s, 'replay')) {
        only(s.replay, ['from', 'press', 'repeatOf'], name)
        const source = saved.get(s.replay.from)
        assert.ok(source?.buttons.filter(x => x === s.replay.press).length === 1,
          name + ': нет однозначной сохранённой кнопки')
        s.replay.foreign = source.actor !== s.actor
        assert.ok(s.unchanged?.length &&
          !['from', 'preview', 'work', 'save', 'field', 'file', 'document', 'append'].some(k => own(s, k)),
        name + ': для повтора нужен unchanged без новой записи')
        if (own(s.replay, 'repeatOf')) {
          const first = steps.findIndex(t => t.key === s.replay.repeatOf)
          const issued = steps.slice(0, first).findLast(t => t.actor === s.actor)
          assert.ok(first > 0 && first < i && !s.replay.foreign && !target.full &&
            steps[first].actor === s.actor && steps[first].press === s.replay.press &&
            issued?.save === s.replay.from && (!steps[first].from || steps[first].from === issued.save),
          name + ': сохраните исходную кнопку до первого нажатия того же участника')
        } else assert.ok(target.full === 'refusal' && target.text, name + ': для повтора нужен точный отказ и unchanged')
      }
      if (own(s, 'from')) {
        const prior = saved.get(s.from)
        assert.ok(prior && prior.actor === s.actor && typeof s.press === 'string' &&
          prior.buttons?.filter(x => x === s.press).length === 1, name + ': нет сохранённой кнопки этого участника')
      }
      if (own(s, 'save')) {
        assert.ok(valid(s.save) && !saved.has(s.save) && target.buttons?.length, name + ': нужен отдельный именованный ответ с кнопками')
        saved.set(s.save, { actor: s.actor, buttons: target.buttons })
      }
      const step = { key: name, actor: actors[s.actor], fact: 'observed', expected: true }
      for (const k of ['start', 'press', 'replay', 'input', 'upload', 'values', 'as', 'field', 'negative', 'startPayload']) if (own(s, k)) step[k] = s[k]
      uiSteps.push(step)
    }
    return { ...s, name, paths }
  })
  const previews = {}, latest = new Map()
  for (const [i, row] of rows.entries()) {
    if (row.tick) continue
    if (own(row, 'preview')) {
      only(row.preview, ['id', 'read', 'cleanup', 'fromCleanup'], row.name)
      const { id, read, cleanup, fromCleanup } = row.preview
      const next = rows[i + 1]
      assert.ok(valid(id) && valid(read) && !own(lookup, read) && !own(previews, id) && !results.has(id),
        row.name + ': неверное имя предпросмотра или чтения')
      assert.ok(!row.start && !row.from && next?.press && next.actor === row.actor && !next.from && !next.preview,
        id + ': требуется отдельная кнопка сохранения того же участника')
      const route = { submit: row.key, save: next.key }
      if (row.upload) route.upload = true
      if (row.press) {
        route.from = latest.get(row.actor)
        assert.ok(route.from, id + ': отсутствует источник кнопки')
        route.press = row.press
      }
      if (cleanup) route.cleanup = cleanup
      if (fromCleanup) route.fromCleanup = fromCleanup
      previews[id] = route
      row.paths.before.push(read)
      row.paths.after.push(read)
      next.paths.after.push(read)
      assert.ok(!next.remote?.timeout, 'Для задержки внутри подтверждения нужен отдельный адаптер предпросмотра')
      next.commit = row.preview
    }
    latest.set(row.actor, row.key)
  }
  if (stages.length) timerStages(stages)
  const documents = new Map()
  for (const { document } of rows) {
    if (!document) continue
    const { id } = document
    assert.ok(!results.has(id) && !own(previews, id), 'Повтор id ' + id)
    const list = documents.get(id) || []
    list.push(document)
    documents.set(id, list)
  }
  for (const [id, list] of documents) {
    assert.equal(list.length, 2, id + ': нужны две выдачи документа')
    assert.deepEqual(list[0], list[1], id + ': разные источники или разбор')
  }
  if (own(spec, 'race')) {
    assert.ok(object(race) && Array.isArray(race.buttons) && race.buttons.length === 2, 'Опишите обе ветки гонки')
    const ids = race.buttons.map(button => actors[button.actor]?.id)
    assert.ok(ids.every(x => x != null) && String(ids[0]) !== String(ids[1]), 'Нужны два разных участника гонки')
    assert.ok(!documents.has(race.result), 'Отдельный результат для гонки')
  }
  if (own(spec, 'timeline')) schedule(select(spec.timeline, channel), rows, race)
  return { actions, rows, stages, lookup, actors, previews, race, driver: journey(uiSteps) }
}

async function run (spec, channel, setup, ui, human) {
  const { actions, rows, stages, lookup, actors, previews, race, driver } = prepare(spec, channel)
  const native = ui !== undefined
  const firstDocs = new Map()
  const codeRules = new Map()
  if (own(spec, 'recordCodes')) {
    assert.ok(Array.isArray(spec.recordCodes) && spec.recordCodes.length, 'Нужны правила кодов записей')
    if (native) assert.equal(typeof ui.bindRecordCode, 'function', 'Нет привязки кода к данным')
    for (const rule of spec.recordCodes) {
      const source = rows.filter(row => row.key === rule.key)
      assert.ok(source.length === 1 && !source[0].commit && !codeRules.has(rule.key) &&
        typeof source[0].values?.[rule.field] === 'string' && valid(rule.read) &&
        own(setup.readers, rule.read) && typeof setup.readers[rule.read] === 'function',
      rule.key + ': нужен уникальный шаг показа, поле и чтение записей')
      codeRules.set(rule.key, rule)
    }
  }
  const smokeSpec = own(spec, 'smoke') && select(spec.smoke, channel)
  const { readers = {}, model, clock } = setup
  if (own(spec, 'smoke')) assert.ok(object(smokeSpec) && !race, 'Укажите отдельный smoke')
  const smoke = smokeSpec && operations.stages(smokeSpec, rows, actors, readers)
  if (race) {
    for (const root of [race.journal, race.status, race.drafts]) {
      assert.ok(own(readers, root) && typeof readers[root] === 'function', 'Нет наблюдения гонки ' + root)
    }
    assert.equal(typeof (native ? ui.race : setup.race), 'function', 'Нет операции одновременной записи')
  }
  const saved = new Map(), results = {}, observedPreviews = {}
  if (native && Object.keys(previews).length) assert.equal(typeof ui.preview, 'function', 'Нет обработчика предпросмотра')
  let position = 0, prior, window, activeClock
  if (native && spec.timeline) assert.equal(typeof ui.at, 'function', 'Нужен адаптер времени')
  async function timed (row, invoke) {
    if (!row.calendar) return invoke()
    const start = window ? Math.max(row.epoch, window.end + 1) : row.epoch
    const calendar = { ...row.calendar, instant: new Date(start).toISOString() }
    scenarioTime(calendar)
    if (!native) {
      window = { start, end: start }
      return invoke(calendar)
    }
    let called = false
    const result = await ui.at(calendar, async clock => {
      assert.ok(!called && clock.epoch === start, row.key + ': неверный момент действия')
      called = true
      activeClock = clock
      try {
        const reply = await invoke(calendar)
        const end = clock.now()
        assert.ok(Number.isSafeInteger(end) && end >= start, 'Часы пошли назад')
        window = { start, end }
        return reply
      } finally { activeClock = undefined }
    })
    assert.ok(called, row.key + ': действие пропущено')
    return result
  }
  // Check every reader before the first action. Never invoke a command to obtain a missing fact.
  for (const row of rows) {
    for (const key of [row.document?.read, row.file?.read, native && row.document?.parse, native && row.remote?.timeout?.adapter].filter(Boolean)) {
      assert.ok(own(readers, key) && typeof readers[key] === 'function', row.name + ': нет чтения ' + key)
    }
    if (native && row.replay) assert.ok(typeof ui.capture === 'function' && typeof ui.replay === 'function',
      row.name + ': нужен адаптер повторного нажатия')
    if (native && row.work) assert.equal(typeof ui.work, 'function', 'Нужен протокол ручных операций')
    if (native && row.file) assert.equal(typeof ui.file, 'function', 'Нужен адаптер файлов')
    if (native && row.document) assert.equal(typeof ui.document, 'function', 'Нужен контракт документа')
    const { before, after } = row.paths
    for (const path of [...before, ...after]) {
      const root = parts(path)[0]
      const source = own(lookup, root) ? lookup[root].list : root
      assert.ok(own(readers, source) && typeof readers[source] === 'function', row.name + ': нет чтения ' + source)
    }
    if (row.tick) assert.equal(typeof (native ? ui.tick : clock), 'function', row.name + ': нет таймера')
  }
  async function read (paths, phase, reply) {
    const facts = Object.create(null)
    const tables = Object.create(null)
    for (const path of paths) {
      const root = parts(path)[0]
      if (own(facts, root)) continue
      const selector = own(lookup, root) ? lookup[root] : null
      const source = selector ? selector.list : root
      if (!own(tables, source)) {
        const context = { phase, channel, key: rows[position].name }
        if (activeClock) context.window = { start: activeClock.epoch, end: activeClock.now() }
        else if (window) context.window = { ...window }
        tables[source] = clone(await readers[source](reply, context))
      }
      if (!selector) facts[root] = tables[source]
      else {
        const list = tables[source]
        assert.ok(Array.isArray(list), source + ': нужен массив из списка')
        const matches = list.filter(item => Object.entries(selector.where).every(([k, v]) => own(item, k) && item[k] === v))
        assert.equal(matches.length, 1, root + ': требуется ровно одна строка')
        facts[root] = matches[0]
      }
    }
    for (const path of paths) get(facts, path)
    return facts
  }
  async function verify (row, reply) {
    const after = await read(row.paths.after, 'after', reply)
    if (row.preview) {
      const { id, read } = row.preview
      assert.deepEqual(after[read], prior[read], id + ': запись до подтверждения')
      observedPreviews[id] = { before: prior[read], screen: expand(actions[row.key], row.values) }
    }
    if (row.commit) {
      const { id, read } = row.commit
      Object.assign(observedPreviews[id], { saved: after[read], saveLabel: row.press })
    }
    operations.check(row, prior, after)
    // Keep the upload receipt for readers. Delivery checks need transport rows.
    const transportRows = native && row.upload && !row.preview ? reply.rows : reply
    if (row.file) {
      const recorded = await readers[row.file.read](reply, { channel, key: row.name })
      if (native) await ui.file(transportRows, recorded, row.file)
      else {
        const { name, text, to } = row.file
        assert.deepEqual(recorded, { name, text, to }, row.name + ': модель выдачи файла')
      }
    }
    if (row.document) {
      const { id, read, parse } = row.document
      const item = await readers[read](reply, { channel, key: row.name })
      if (native) {
        assert.ok(Buffer.isBuffer(item.snapshot) && item.snapshot.length && Array.isArray(item.files))
        const evidence = { files: item.files, rows: transportRows, snapshot: item.snapshot }
        if (firstDocs.has(id)) {
          const first = firstDocs.get(id)
          assert.equal(first.hash, fingerprint(first.evidence), 'Изменён исходный документ до повтора')
          await ui.document(id, { first: first.evidence, repeat: evidence, parse: readers[parse] })
          firstDocs.delete(id)
        } else firstDocs.set(id, { evidence, hash: fingerprint(evidence) })
      } else if (firstDocs.has(id)) {
        assert.deepEqual(item, firstDocs.get(id), id + ': модель повторной выдачи')
        observedPreviews[id] = clone(item)
        firstDocs.delete(id)
      } else firstDocs.set(id, clone(item))
    }
    assertPaths(row.name, row.expect || {}, after)
    for (const path of row.unchanged || []) assert.deepEqual(get(after, path), get(prior, path), row.name + ': изменено ' + path)
    for (const [path, extra] of Object.entries(row.append || {})) {
      const list = get(prior, path)
      assert.ok(Array.isArray(list), path + ': нужен список')
      assert.deepEqual(get(after, path), [...list, ...extra], row.name + ': изменена история или состав новых строк ' + path)
    }
    for (const [id, path] of Object.entries(row.result || {})) results[id] = clone(get(after, path))
  }
  async function advance () {
    while (position < rows.length) {
      const row = rows[position]
      prior = await read(row.paths.before, 'before')
      assertPaths(row.name, row.before || {}, prior)
      if (codeRules.has(row.key)) {
        const rule = codeRules.get(row.key)
        const records = clone(await readers[rule.read](undefined, { phase: 'before', key: row.key, channel }))
        const nominal = row.values[rule.field]
        const actual = require('./workflow-route').storedCode(rule, records)
        if (native) {
          assert.equal(ui.bindRecordCode(row.key, records), actual, row.key + ': другой код')
          for (const target of rows.slice(position)) {
            if (target.values?.[rule.field] === nominal) target.values[rule.field] = actual
            if (target.input === nominal) target.input = actual
          }
        } else assert.equal(actual, nominal, row.key + ': код модели не совпал с записью')
      }
      if (!row.tick) return
      if (native) {
        let checked = 0
        await ui.tick(row.tick, async reply => {
          assert.equal(++checked, 1, 'Повтор проверки ' + row.tick)
          await verify(row, reply)
          return true
        }, clone(row.at))
        assert.equal(checked, 1, 'Пропущена проверка ' + row.tick)
      } else await verify(row, await clock(row.tick, clone(row.at)))
      position++
    }
  }
  const facts = {
    async observed (reply, event) {
      const row = rows[position]
      assert.equal(row.key, event.key)
      if (row.save) {
        if (native) {
          // MAX looks up the issued message id by the original transport row.
          const source = row.upload && !row.preview ? reply.rows : reply
          assert.ok(Array.isArray(source) && source.length, row.name + ': отсутствует ответ для сохранения')
          const payloads = new Map()
          for (const { replay } of rows) {
            if (replay?.from !== row.save || payloads.has(replay.press)) continue
            const payload = ui.capture(source, replay.press)
            assert.ok(typeof payload === 'string' && payload.trim() &&
              (channel !== 'tg' || Buffer.byteLength(payload) <= 64), 'Недопустимый callback ' + replay.press)
            payloads.set(replay.press, payload)
          }
          saved.set(row.save, { rows: source.slice(), hash: fingerprint(source), payloads })
        } else saved.set(row.save, clone(reply))
      }
      await verify(row, reply)
      if (native && row.work) ui.work(row.work)
      if (smoke && !native) await smoke.observe(position + 1, reply)
      position++
      await advance()
      return true
    }
  }
  await advance()
  let flow
  if (native) {
    // ui.preview performs both actions. Its callback runs after readback and
    // before the real confirmation. Never submit or confirm a second time.
    const last = new Map()
    async function drive (end) {
      let response
      while (position < end) {
        let row = rows[position]
        const actor = clone(actors[row.actor])
        const { key, values } = row
        let reply
        if (row.preview) {
          const { id, read } = row.preview
          const next = rows[position + 1]
          let seen = false
          const options = {
            actor, saveValues: next.values,
            read: async () => clone(await readers[read](undefined, { key, phase: 'preview', channel })),
            async onPreview (actual) {
              assert.ok(!seen && rows[position] === row, id + ': повтор предпросмотра')
              seen = true
              await facts.observed(actual, row)
            }
          }
          if (row.upload) options.upload = clone(row.upload)
          else if (own(row, 'input')) options.input = row.input
          reply = await timed(row, () => ui.preview(id, options))
          assert.ok(seen && rows[position] === next, id + ': пропущен предпросмотр')
          row = next
        } else {
          const invoke = () => {
            if (row.start) return ui.start(key, actor, values, row.startPayload)
            if (row.replay) {
              const held = saved.get(row.replay.from)
              assert.equal(fingerprint(held.rows), held.hash, key + ': изменён исходный ответ')
              return ui.replay(key, actor, held.payloads.get(row.replay.press), clone(row.replay), values, held.rows.slice())
            }
            if (row.press) {
              const held = row.from && saved.get(row.from)
              if (held) assert.equal(fingerprint(held.rows), held.hash, key + ': изменён сохранённый ответ')
              return ui.press(key, actor, held ? held.rows.slice() : last.get(row.actor), row.press, values)
            }
            if (row.upload) return ui.upload(key, actor, clone(row.upload), values)
            return ui.send(key, actor, row.input, values)
          }
          reply = await operations.invoke(row, readers, () => timed(row, invoke), async () => {
            const state = await read(row.unchanged, 'before')
            return row.unchanged.map(path => get(state, path))
          })
        }
        last.set(row.actor, row.upload ? reply.rows : reply)
        await facts.observed(reply, row)
        response = reply
      }
      return response
    }
    if (smoke) return smoke.native(drive)
    await drive(rows.length)
  } else {
    assert.equal(typeof model, 'function')
    flow = await driver.simulate({ actions, human, facts, model: event => {
      const row = rows[position]
      if (row.replay) event.saved = clone(saved.get(row.replay.from))
      if (row.from) event.saved = clone(saved.get(row.from))
      return timed(row, at => {
        if (at) event.at = clone(at)
        return model(event)
      })
    } })
    if (smoke) await smoke.verify()
    if (Object.keys(previews).length) flow.previews = previews
    if (stages.length) flow.system = { 'clock.tick': stages }
  }
  assert.equal(position, rows.length, 'Маршрут не завершён')
  assert.equal(firstDocs.size, 0, 'Не подтверждена повторная выдача')
  if (race) {
    assert.ok(!stages.length && !Object.keys(previews).length && !own(actions, race.key) &&
      valid(race.result) && !own(results, race.result), 'Для гонки нужен отдельный результат и маршрут')
    const branches = race.buttons.map(button => {
      only(button, ['actor', 'press', 'from'], race.key)
      const source = rows.find(x => x.save === button.from && x.actor === button.actor)
      assert.ok(source && valid(button.from) && expand(actions[source.key], source.values).buttons
        .filter(x => x === button.press).length === 1, 'Нужна сохранённая кнопка участника гонки')
      const held = saved.get(button.from)
      if (native) assert.equal(fingerprint(held.rows), held.hash, 'Подмена ответа перед гонкой')
      return { actor: clone(actors[button.actor]), press: button.press, rows: native ? held.rows.slice() : clone(held) }
    })
    const read = (name, reply, i) => {
      assert.ok(own(readers, name) && typeof readers[name] === 'function', 'Нет наблюдения гонки ' + name)
      return readers[name](reply, { channel, actor: branches[i]?.actor })
    }
    results[race.result] = await operations.verifyRace(race, read, () => native
      ? ui.race(race, branches) : setup.race(branches))
    if (!native) {
      flow.actions[race.key] = { full: 'concurrent' }
      flow.route.push({ key: race.key, actor: branches[0].actor.id })
      const compiled = require('./workflow-route').compile(flow.actions, flow.route)
      flow.routeDigest = compiled.digest
      flow.counts = compiled.counts
    }
  }
  return native ? results : { flow, results: { ...results, ...observedPreviews } }
}

async function rehearseScripts (examples, setup) {
  assert.ok(Array.isArray(examples) && examples.length)
  const flows = new Map(), errors = [], names = new Set()
  for (const { mode, spec, human } of examples) {
    assert.ok(typeof mode === 'string' && /^[a-zA-Z0-9_-]+$/.test(mode) && !names.has(mode), 'Повтор или неверный mode')
    names.add(mode)
    const pair = {}
    for (const channel of ['tg', 'max']) {
      try {
        pair[channel] = await run(spec, channel, await setup(mode, channel), undefined, human)
      } catch (cause) { errors.push(new Error(mode + '/' + channel + ': ' + cause.message, { cause })) }
    }
    if (pair.tg && pair.max) {
      try {
        const bindings = {}
        for (const [name, actor] of Object.entries(spec.actors)) {
          const telegram = select(actor, 'tg').id, max = select(actor, 'max').id
          if (String(telegram) !== String(max)) bindings[name] = { telegram, max }
        }
        let flow = byChannel(pair.tg.flow, pair.max.flow, Object.keys(bindings).length ? bindings : undefined)
        if (spec.recordCodes) flow = require('./workflow-route').withRecordCodes(flow, spec.recordCodes)
        flow.scriptDigest = fingerprint(spec)
        flow.scriptResults = { tg: pair.tg.results, max: pair.max.results }
        flows.set(mode, flow)
      } catch (cause) { errors.push(new Error(mode + ': ' + cause.message, { cause })) }
    }
  }
  if (errors.length) throw new AggregateError(errors, errors.map(e => e.message).join('\n'))
  return flows
}

async function executeScript (spec, channel, ui, readers) {
  assert.ok(ui && typeof ui === 'object', 'Нет драйвера')
  return run(spec, channel, { readers }, ui)
}

// A target changes exactly one existing value. The same observer and expectations
// are used on pristine and modified data. Exceptions never equal detection.
function dataChallenges (rules, observe) {
  assert.ok(Array.isArray(rules) && rules.length && typeof observe === 'function')
  const ids = new Set()
  return rules.map(input => {
    const rule = clone(input)
    only(rule, ['id', 'path', 'before', 'replace', 'expect', 'changed'], 'mutation')
    const { id, path, before, replace, expect } = rule
    assert.ok(valid(id) && !ids.has(id) && before !== undefined && replace !== undefined, 'Неверная мутация ' + id)
    ids.add(id)
    assert.notDeepEqual(replace, before, id + ': пустая замена')
    assert.ok(object(expect) && Object.keys(expect).length === 1, id + ': нужен один проверяемый факт')
    const [fact] = Object.keys(expect)
    parts(fact)
    assert.ok(expect[fact] !== undefined && rule.changed !== undefined, id + ': укажите исходное и изменённое наблюдение')
    assert.notDeepEqual(expect[fact], rule.changed, id + ': наблюдение не меняется')
    const keys = parts(path)
    const expected = id + ':' + fact
    return {
      id, expected,
      change (data) {
        assert.deepEqual(get(data, path), before, id + ': изменилось исходное значение ' + path)
        const parent = keys.length > 1 ? get(data, keys.slice(0, -1).join('.')) : data
        assert.ok(object(parent) || Array.isArray(parent))
        parent[keys.at(-1)] = clone(replace)
      },
      async detect (data) {
        const observed = await observe(data)
        const actual = get(observed, fact)
        if (require('node:util').isDeepStrictEqual(actual, expect[fact])) return []
        assert.deepEqual(actual, rule.changed, id + ': непредусмотренное расхождение ' + fact)
        return [expected]
      }
    }
  })
}

// Explicit adapter for a model that stores callback data alongside its screen.
// No loss of information in normal comparisons: this projection is opt-in.
function modelScreen (reply) {
  assert.ok(object(reply) && typeof reply.text === 'string' && Array.isArray(reply.buttons) &&
    reply.buttons.every(b => typeof b === 'string'), 'Для обычного экрана нужны текст и подписи кнопок')
  return { text: reply.text, buttons: [...reply.buttons] }
}

module.exports = { rehearseScripts, executeScript, fingerprint, dataChallenges, modelScreen }
