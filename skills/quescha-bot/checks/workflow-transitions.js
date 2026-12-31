'use strict'

// Explicit local tests for trusted, generated, synchronous JS actions.
// Never discover or execute test definitions in an imported archive.
const assert = require('node:assert/strict')
const vm = require('node:vm')
const { isDeepStrictEqual: equal } = require('node:util')
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const text = v => typeof v === 'string' && v.trim() !== ''

// Self-contained for embedding with takeInput.toString() in a generated action.
// The caller supplies a dedicated temporary slot, never a stored business field.
function takeInput (store, slot) {
  if (!Object.prototype.hasOwnProperty.call(store, slot) || store[slot] == null || store[slot] === '') {
    throw Error('Нет нового ввода: ' + slot)
  }
  const value = store[slot]
  store[slot] = ''
  return value
}

function parts (key) {
  assert.ok(text(key) && key.split('.').every(s => s && !['__proto__', 'prototype', 'constructor'].includes(s)),
    'Неверный путь ' + key)
  return key.split('.')
}

function get (store, key) {
  let value = store
  for (const segment of parts(key)) {
    if (typeof value === 'string' && /^\s*[\[{]/.test(value)) value = JSON.parse(value)
    if (value == null || !Object.hasOwn(value, segment)) return undefined
    value = value[segment]
  }
  return value
}

// Exact snapshot, including JSON objects stored as strings. Only explicitly
// expected writes may change. Missing, added and deleted siblings matter.
function snapshot (store, key) {
  const v = get(store, key)
  return typeof v === 'string' && /^\s*[\[{]/.test(v) ? JSON.parse(v) : structuredClone(v)
}

function verify (before, after, watch, writes, expect) {
  assert.ok(object(writes) && object(expect), 'Нужны объекты writes и expect')
  const paths = Object.keys(writes)
  for (const path of paths) {
    parts(path)
    assert.ok(watch.some(k => k === path || path.startsWith(k + '.')), 'Запись вне watch: ' + path)
    assert.ok(!paths.some(p => path.startsWith(p + '.')), 'Пересекающиеся записи: ' + path)
  }
  for (const key of watch) {
    let wanted = snapshot(before, key)
    for (const path of paths) {
      if (path === key) {
        assert.ok(!object(wanted), 'Укажите отдельные поля объекта ' + key)
        wanted = writes[path]
      } else if (path.startsWith(key + '.')) {
        const route = path.slice(key.length + 1).split('.')
        let parent = wanted
        for (const name of route.slice(0, -1)) {
          assert.ok(parent && Object.hasOwn(parent, name), 'Нет родителя ' + path)
          parent = parent[name]
        }
        assert.ok(object(parent) || Array.isArray(parent), 'Нет объекта ' + path)
        parent[route.at(-1)] = writes[path]
      }
    }
    const actual = snapshot(after, key)
    if (!equal(actual, wanted)) {
      const sub = object(wanted) && object(actual) &&
        [...new Set([...Object.keys(wanted), ...Object.keys(actual)])].find(k => !equal(wanted[k], actual[k]))
      throw Error('Неожиданное состояние ' + key + (sub ? '.' + sub : '') + '. Проверьте сохранность остальных полей')
    }
  }
  for (const [path, value] of Object.entries(expect)) {
    assert.ok(equal(get(after, path), value), 'Не совпало ожидаемое значение ' + path)
  }
}

function requiredCases (names, cases) {
  if (names === undefined) return
  assert.ok(Array.isArray(names) && names.length && names.every(text) &&
    new Set(names).size === names.length, 'transitionChecks: укажите разные имена проверок переходов')
  if (arguments.length > 1) {
    for (const name of names) assert.ok(Array.isArray(cases) && cases.some(c => c?.name === name),
      'Нет утверждённой проверки transitions: ' + name)
  }
}

// Check the actual substitution boundary, without evaluating expressions or
// assuming a conditional branch ran. The caller decides how to report risks.
function nativeRisks (actions, store = {}, before = {}) {
  const issues = new Set()
  function resolve (field) {
    const match = typeof field === 'string' && /^#\{([^{}]+)\}$/.exec(field)
    if (!match) return { value: field, fresh: true }
    const key = match[1]
    return Object.hasOwn(store, key)
      ? { value: store[key], fresh: !equal(store[key], before[key]) }
      : { fresh: false }
  }
  // ExternalSubstitution evaluates an unquoted scalar after interpolation.
  // An ISO date inside a JSON array, or a quoted operand, is not a subtraction.
  function scalar (field, path) {
    const { value, fresh } = resolve(field)
    if (fresh && typeof value === 'string' && /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(value.trim())) {
      issues.add("Поле «" + path + "»: дата ГГГГ-ММ-ДД вычисляется как вычитание. Для проверенной ISO-даты используйте одинарные кавычки вокруг подстановки '#{date}' или передайте ДД.ММ.ГГГГ без кавычек")
    }
  }
  function columns (poles) {
    for (const p of poles || []) scalar(p.value, p.pole)
  }
  function array (value) {
    if (Array.isArray(value)) return value
    if (typeof value !== 'string' || !value.trim().startsWith('[')) return null
    try { const a = JSON.parse(value); return Array.isArray(a) ? a : null } catch { return null }
  }
  for (const a of actions) {
    for (const op of a.operations || []) {
      if (op.type === 'list' && op.oplistaction?.value === 'addrow') columns(op.oplistpoles)
      for (const v of op.varsave || []) if (v.savetype?.value === 'addrow') columns(v.poles)
    }
    if (a.action?.value === 'createdoc' && Array.isArray(a.createdoc)) {
      for (const slot of a.createdoc) {
        const type = slot.type?.value ?? slot.type
        const path = 'createdoc.' + slot.name
        if (type === 'variable') scalar(slot.value, path)
        if (type === 'cycle' && Array.isArray(slot.vars)) {
          for (const v of slot.vars) scalar(v.value, path + '.' + v.name)
        }
        if (type === 'link') {
          scalar(slot.linkname, path + '.linkname')
          scalar(slot.url, path + '.url')
        }
      }
    }
    if (a.getdata?.addtolist?.value) columns(a.getdata.addtolistpoles)
    for (const c of a.conditions || []) {
      if (!c.exit || c.exittype !== 'back') continue
      for (const btn of c.exitbtn || []) {
        const name = resolve(btn.name)
        const labels = array(name.value)
        if (!name.fresh || !labels || !['nextmessage', 'nextdata'].includes(btn.action)) continue
        const fields = btn.action === 'nextdata' ? ['nextData'] : ['nextMessage', ...(btn.data ? ['data'] : [])]
        for (const k of fields) {
          const target = resolve(btn[k])
          if (target.value !== undefined && array(target.value)?.length !== labels.length) {
            issues.add('Кнопка «' + btn.name + '»: для массива подписей нужен массив ' + k + ' той же длины. Для фиксированных целей используйте отдельные кнопки')
          }
        }
      }
    }
  }
  return [...issues]
}

function runTransitions (bot, cases, report) {
  assert.ok(Array.isArray(cases) && cases.length, 'transitions: задайте последовательности действий')
  const cache = new Map(), names = new Set()
  function script (step) {
    assert.ok(text(step.scenario) && text(step.action), 'Укажите scenario и action из экспорта')
    const key = JSON.stringify([step.scenario, step.action])
    if (cache.has(key)) return cache.get(key)
    const scenarios = bot.external.filter(e => e.name === step.scenario)
    assert.equal(scenarios.length, 1, 'Не найден единственный сценарий ' + step.scenario)
    const all = JSON.parse(scenarios[0].actions)
    const actions = all.filter(a => a.name === step.action)
    assert.ok(actions.length === 1 && actions[0].action?.value === 'jscode', 'Не найдено единственное JS-действие ' + step.action)
    const code = actions[0].jscode?.data
    assert.ok(text(code) && !code.includes('#{'), 'Для последовательности используйте JS с varstore без подстановок #{…}')
    const js = new vm.Script('(function(varstore){\n' + code + '\n})(varstore)', { filename: 'compiled-action.js' })
    const entry = { js, tail: all.slice(all.indexOf(actions[0])) }
    cache.set(key, entry)
    return entry
  }
  return cases.map(test => {
    const { name, watch, steps } = test
    assert.ok(text(name) && !names.has(name), 'Укажите разные имена transitions')
    names.add(name)
    assert.ok(object(test.store) && Array.isArray(watch) && watch.length && Array.isArray(steps) && steps.length >= 2,
      name + ': нужны store, watch и минимум два шага')
    const roots = new Set(watch.map(k => parts(k)[0]))
    for (const k of watch) assert.ok(get(test.store, k) !== undefined, 'Инициализируйте поле watch: ' + k)
    assert.ok(new Set(watch).size === watch.length && !watch.some(k => watch.some(p => k.startsWith(p + '.'))),
      'Пути watch пересекаются')
    let store = structuredClone(test.store)
    let previousInput
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i]
      try {
        const input = step.set ?? {}
        assert.ok(object(input) && object(step.writes), 'Задайте writes явно, для показа экрана используйте {}')
        const set = { ...input }
        if (step.fromPrevious !== undefined) {
          assert.ok(i > 0 && object(step.fromPrevious), 'fromPrevious требует предыдущий шаг')
          for (const [target, source] of Object.entries(step.fromPrevious)) {
            assert.ok(parts(target).length === 1 && !roots.has(target) && !Object.hasOwn(set, target), 'Запрещена подстановка в ' + target)
            const array = Array.isArray(source)
            if (array) assert.equal(source.length, 1)
            const field = array ? source[0] : source
            const value = get(store, field)
            assert.ok(typeof value === 'string' && value.length > 0 && value !== get(previousInput, field),
              'Нет нового строкового результата предыдущего шага: ' + field)
            set[target] = array ? [value] : value
          }
        }
        for (const key of Object.keys(set)) {
          assert.ok(parts(key).length === 1 && !roots.has(key), 'Нельзя подставить проверяемое состояние через set: ' + key)
        }
        const before = { ...store, ...set }
        // One clean JS context per action. Only varstore survives a transition.
        const context = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false }, microtaskMode: 'afterEvaluate' })
        vm.runInContext('var varstore = JSON.parse(' + JSON.stringify(JSON.stringify(before)) + ')', context, { timeout: 1000 })
        const { js, tail } = script(step)
        js.runInContext(context, { timeout: 1000 })
        store = JSON.parse(vm.runInContext('JSON.stringify(varstore)', context, { timeout: 1000 }))
        assert.ok(object(store), 'Действие потеряло varstore')
        verify(before, store, watch, step.writes, step.expect ?? {})
        previousInput = before
        if (report) for (const issue of nativeRisks(tail, store, before)) report(step.scenario + ': ' + issue)
      } catch (e) {
        throw Error(name + ', шаг ' + (i + 1) + ' (' + step?.action + '): ' + e.message)
      }
    }
    return { name, steps: steps.length }
  })
}

module.exports = { takeInput, requiredCases, runTransitions, nativeRisks }
