'use strict'

// Alternatives are two complete model rehearsals, never replies collected
// from a worker. The same action keys, templates and input hashes are required.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { compile } = require('./workflow-route')

// В каналах могут быть разные ID одного человека. Только явная таблица из
// контрольного примера. Никогда не выводим соответствие из порядка действий.
function channelBindings (bindings) {
  assert.ok(bindings && typeof bindings === 'object' && !Array.isArray(bindings) && Object.keys(bindings).length, 'Нужна таблица участников')
  const tg = new Map(), max = new Map(), pairs = []
  for (const name of Object.keys(bindings).sort()) {
    const pair = bindings[name]
    assert.ok(name.trim() && pair && ['telegram', 'max'].every(key => {
      const id = pair[key]
      return Number.isSafeInteger(id) || (typeof id === 'string' && id.trim() && id.trim() === id)
    }), 'Нужны точные ID в обоих каналах')
    const a = String(pair.telegram), b = String(pair.max)
    assert.ok(!tg.has(a) && !max.has(b), 'Повтор ID участника в канале')
    tg.set(a, b)
    max.set(b, a)
    pairs.push([name, a, b])
  }
  return { tg, max, pairs }
}

// Branch index is the ordered bit string of actual winners. Every legal
// path is rehearsed; the path up to and including each split is immutable.
function outcomePaths (actions, route, variant) {
  const { keys, alternatives } = variant
  assert.ok(Array.isArray(keys) && keys.length && new Set(keys).size === keys.length)
  const routes = [route, ...alternatives]
  assert.equal(routes.length, 2 ** keys.length, 'Нужны все комбинации исходов')
  const paths = routes.map(rows => compile(actions, rows))
  const prefixes = new Map()
  let expected
  for (const [i, rows] of routes.entries()) {
    const concurrent = rows.filter(r => actions[r.key].full === 'concurrent')
    assert.ok(concurrent.every(r => r.parallel && paths[i].counts[r.key] === 1))
    const pairs = concurrent.map(r => [r.key, r.parallel])
    if (!i) expected = pairs
    else assert.deepEqual(pairs, expected, 'Изменились пары или участники')
    let cut = -1
    for (const [n, key] of keys.entries()) {
      const pos = rows.findIndex(r => r.key === key)
      assert.ok(pos > cut && rows[pos].parallel?.kind === 'buttons', 'Нет очередной пары кнопок ' + key)
      cut = pos
      const group = n + '/' + Math.floor(i / 2 ** (keys.length - n))
      const start = rows.slice(0, pos + 1)
      if (prefixes.has(group)) assert.deepEqual(start, prefixes.get(group), 'До определения победителя изменился маршрут')
      else prefixes.set(group, start)
    }
  }
  const proof = { kind: 'outcomes', keys, paths, digests: paths.map(x => x.digest) }
  return { proof, digest: createHash('sha256').update(JSON.stringify(proof)).digest('hex') }
}

function byOutcomes (keys, models) {
  assert.ok(Array.isArray(models) && models.length)
  const actions = Object.create(null)
  for (const model of models) {
    assert.ok(!model.variant && !model.include && !model.previews && !model.system)
    const actual = compile(model.actions, model.route)
    assert.equal(actual.digest, model.routeDigest)
    assert.deepEqual(model.counts, actual.counts)
    for (const [key, action] of Object.entries(model.actions)) {
      if (Object.hasOwn(actions, key)) assert.deepEqual(action, actions[key], 'Для разных экранов задайте разные ключи')
      actions[key] = action
    }
  }
  const variant = { kind: 'outcomes', keys, alternatives: models.slice(1).map(m => m.route) }
  const { digest } = outcomePaths(actions, models[0].route, variant)
  return structuredClone({ ...models[0], actions, variant, routeDigest: digest })
}

function outcomeIndex (proof, pairs, complete = true) {
  const choices = pairs.filter(p => proof.keys.includes(p.name))
  if (complete) assert.equal(choices.length, proof.keys.length, 'Подтверждены не все исходы')
  let index = 0
  for (const [n, p] of choices.entries()) {
    assert.ok(p.verified && p.kind === 'buttons' && p.name === proof.keys[n] && (p.winner === 0 || p.winner === 1),
      'Не подтверждён результат пары ' + p.name)
    index += p.winner * 2 ** (proof.keys.length - n - 1)
  }
  return index
}

function validate (actions, route, variant) {
  if (variant.kind === 'outcomes') return outcomePaths(actions, route, variant)
  const { kind, alternate, key, actors } = variant
  assert.ok(kind === 'channel' || kind === 'lastSlot', 'Неизвестный выбор маршрута')
  const primary = compile(actions, route)
  const other = compile(actions, alternate)
  assert.equal(alternate.length, route.length, 'Разное число шагов')
  const pair = kind === 'lastSlot'
  const bindings = variant.bindings === undefined ? null : channelBindings(variant.bindings)
  if (pair) assert.ok(!bindings, 'Для lastSlot нельзя менять участников между каналами')
  const cut = pair ? route.findIndex(r => r.key === key) : -1
  if (pair) {
    assert.ok(cut >= 0 && primary.counts[key] === 1 && actions[key].full === 'concurrent',
      'Нужен один шаг concurrent с указанным ключом')
    assert.ok(Array.isArray(actors) && actors.length === 2 && actors.every(x => typeof x === 'string' && x.trim()) &&
      actors[0] !== actors[1], 'Укажите двух участников в порядке first, second')
  } else assert.ok(key === undefined && actors === undefined)
  const comparison = ({ values, press, actor, ...rest }) => ({ ...rest, button: press !== undefined })
  for (const [i, a] of route.entries()) {
    const b = alternate[i]
    if (i <= cut) assert.deepEqual(b, a, 'До результата гонки маршрут должен быть одинаковым')
    assert.deepEqual(comparison(b), comparison(a), 'Изменился шаг, роль или ввод ' + a.key)
    if (bindings) {
      const from = String(a.actor), to = String(b.actor)
      if (bindings.tg.has(from) || bindings.max.has(to)) {
        assert.ok(bindings.tg.get(from) === to && bindings.max.get(to) === from, 'Другая привязка участника: ' + a.key)
      } else assert.equal(to, from, 'Нет привязки участника: ' + a.key)
    } else if (String(b.actor) !== String(a.actor)) {
      assert.ok(pair && actors.includes(String(a.actor)) && actors.includes(String(b.actor)),
        'Изменился участник вне проверенной пары')
    }
  }
  if (pair) {
    for (const [winner, rows] of [route, alternate].entries()) {
      const loser = actors[1 - winner]
      const tail = rows.slice(cut + 1).filter(row => String(row.actor) === loser)
      assert.ok(tail.some(row => row.press), 'Откройте черновик проигравшего его кнопкой')
    }
  }
  const proof = { kind, digests: [primary.digest, other.digest], ...(pair && { key, actors }) }
  if (bindings) proof.bindings = bindings.pairs
  const digest = createHash('sha256').update(JSON.stringify(proof)).digest('hex')
  return { proof, digest }
}

function combine (first, second, options) {
  for (const model of [first, second]) {
    assert.ok(!model.variant && !model.include, 'Передайте развёрнутые результаты двух репетиций')
    const result = compile(model.actions, model.route)
    assert.equal(model.routeDigest, result.digest, 'Маршрут изменён после репетиции')
    assert.deepEqual(model.counts, result.counts)
  }
  for (const name of ['actions', 'counts', 'previews', 'system']) assert.deepEqual(second[name], first[name], 'Разные ' + name)
  const variant = { ...options, alternate: second.route }
  const { digest } = validate(first.actions, first.route, variant)
  return structuredClone({ ...first, variant, routeDigest: digest })
}

function selectPair (proof, pair) {
  assert.ok(pair?.verified && (pair.winner === 0 || pair.winner === 1), 'Отсутствует подтверждённый результат lastSlot')
  assert.deepEqual(pair.branches.map(x => x.actor), proof.actors, 'Нарушен порядок участников lastSlot')
  return pair.winner
}

function humanRoute (human, flow) {
  const { route } = require('./workflow-human')
  const primary = route(human, flow)
  if (!flow.variant) return primary
  if (flow.variant.kind === 'outcomes') {
    for (const rows of flow.variant.alternatives) {
      const branch = route(human, { ...flow, route: rows })
      primary.fields = primary.fields.filter(f => branch.fields.includes(f))
      primary.buttons = primary.buttons.filter(([role, text]) => branch.buttons.some(([r, t]) => r === role && t === text))
      primary.corrected = primary.corrected && branch.corrected
    }
    return primary
  }
  const other = route(human, { ...flow, route: flow.variant.alternate })
  // Only common evidence may cover an entry button or a correction.
  return { ...primary, corrected: primary.corrected && other.corrected,
    buttons: primary.buttons.filter(([role, text]) => other.buttons.some(([r, t]) => role === r && text === t)) }
}

module.exports = {
  byOutcomes, outcomeIndex,
  byChannel: (tg, max, bindings) => combine(tg, max, { kind: 'channel', ...(bindings !== undefined && { bindings }) }),
  byWinner: (key, actors, first, second) => combine(first, second, { kind: 'lastSlot', key, actors: actors.map(String) }),
  validate, selectPair, humanRoute
}
