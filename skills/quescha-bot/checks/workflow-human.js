'use strict'

// Only synthetic examples belong in the design. Never print captured input.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const filled = v => typeof v === 'string' && !!v.trim()
const plain = s => String(s ?? '').trim()
const setup = /(?:в конструкторе|откройте конструктор|глобальн\w*[а-яё]* переменн|constructor settings|global variables?)/iu
const technical = /(?:[{\[]\s*["{]\s*[\wа-яё.-]+["']\s*:|(?:^|[\s,;|])(?:source|scope|payload|channel|actorId|projectId|clientId|requestedBy|requestId|userId|recordId|schemaVersion|versionId|at)\s*=[^=\n]|(?:telegram|max):\d{4,}|\b\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z\b)/iu
const assignments = /(?:^|\n)\s*[a-z][a-z_0-9]*\s*=/gi
const instruction = /(?:введ|укаж|напиш|встав|пришл|отправ|заполн|пример|строк|формат|send |enter |type |example|paste )/iu
const example = /(?:пример(?: значения)?|образец|например|example|e\.g\.)[\s:.,—-]*[^\s:.,—-]/iu
function machine (value) {
  const s = plain(value)
  return technical.test(s) || s.split('\n').some(line => (line.match(/;/g) || []).length >= 3 || (line.match(/\|/g) || []).length >= 2 || (line.match(/\t/g) || []).length >= 2) || (s.match(assignments) || []).length >= 2
}

function design (spec, roles, settings = []) {
  assert.ok(spec && Array.isArray(spec.roles) && spec.roles.length, 'human.roles: нужен путь человека для каждой роли')
  const names = new Set(), menu = new Set()
  for (const role of spec.roles) {
    assert.ok(filled(role.name) && !names.has(role.name) && filled(role.entry) && filled(role.next),
      'human.roles: нужны уникальное имя, способ входа и следующий шаг')
    names.add(role.name)
    if (role.receiveOnly === true) {
      assert.ok(!role.button, 'У получателя без действий не должно быть кнопки входа в задачу')
    } else {
      assert.ok(filled(role.button) && !machine(role.button), role.name + ': укажите кнопку начала задачи')
      menu.add(role.button)
    }
  }
  if (roles) assert.deepEqual([...names].sort(), roles.map(r => r.name).sort(), 'human.roles: сверьте все роли с паспортом')
  assert.ok(spec.roles.filter(r => r.owner === true).length <= 1, 'Укажите одну роль владельца')
  assert.ok(spec.inputs && typeof spec.inputs === 'object' && !Array.isArray(spec.inputs), 'human.inputs: перечислите только ручной ввод')
  for (const [key, x] of Object.entries(spec.inputs)) {
    assert.ok(/^[A-Za-z][\w.-]*$/.test(key) && spec.roles.some(r => r.name === x.role && !r.receiveOnly) &&
      filled(x.source) && filled(x.ask) && filled(x.example), key + ': нужны роль, реальный источник, вопрос и безопасный пример')
    assert.ok(!machine(x.ask) && !machine(x.example), key + ': разделите ввод. Служебные данные заполняет бот')
    assert.ok(!/^(?:id|код|из системы|пользователь|из бота|ввод вручную)$/iu.test(plain(x.source)),
      key + ': где человек видит это значение до ввода?')
    if (x.lookup !== undefined) assert.ok(filled(x.lookup), key + ': объясните, что ищем без записи данных')
    if (x.format !== undefined) assert.ok(filled(x.format), key + ': укажите понятный формат')
  }
  const lists = spec.settingsLists ?? []
  assert.ok(Array.isArray(lists) && lists.every(l => filled(l?.name) && filled(l.where) && filled(l.example)),
    'human.settingsLists: нужны имя, место примера и пример записи')
  for (const s of settings.filter(v => v?.storage === 'list')) {
    assert.ok(lists.some(l => l.name === s.name || l.settings?.includes(s.name)), 'Добавьте пример настройки из списка для ' + s.name)
  }
  if (Object.values(spec.inputs).some(x => !x.lookup)) {
    assert.ok(filled(spec.correct) && !menu.has(spec.correct), 'human.correct: укажите отдельную кнопку исправления')
  }
}

// Use the same editable ending on the initial screen and after invalid input.
function inputPrompt (field, prefix = '', exampleLabel = 'Например') {
  assert.ok(filled(field?.ask), 'Укажите вопрос для ввода')
  if (field.format) assert.ok(filled(field.example), 'Укажите пример формата')
  const text = [plain(prefix), field.ask, field.format && exampleLabel + ': ' + field.example]
    .filter(Boolean).join('\n')
  ask(field, text, 'inputPrompt')
  return text
}

// A complete multiline example is a single logical part of the ending.
function ending (field, prompt) {
  const split = value => plain(value).split(/\r?\n/).map(plain).filter(Boolean)
  const lines = split(prompt)
  const sample = field.format ? split(field.example) : []
  if (sample.length > 1) {
    const tail = lines.slice(-sample.length)
    const complete = tail.length === sample.length && tail[0].endsWith(sample[0]) &&
      tail.slice(1).every((s, i) => s === sample[i + 1])
    const question = complete && (lines[lines.length - sample.length - 1]?.includes(field.ask) ||
      tail[0].slice(0, -sample[0].length).includes(field.ask))
    return { question, example: complete }
  }
  const last = lines.slice(-2)
  return { question: last.some(s => s.includes(field.ask)),
    example: !field.format || last.some(s => s.includes(field.example)) }
}

// Source-only diagnostic. Dynamic values can change the last two lines.
// The observer must still verify the actual response to the same participant.
function reviewPrompts (bot, spec) {
  const formats = Object.entries(spec?.inputs || {}).filter(([, f]) => f?.format && filled(f.ask) && filled(f.example))
  if (!formats.length) return []
  const findings = new Set()
  const review = (raw, id) => {
    if (!filled(raw)) return
    const text = raw.replace(/#\{[^}]+\}|\[(?:Actions|External)\]/g, '')
    for (const [key, f] of formats) {
      if (!text.includes(f.ask)) continue
      const end = ending(f, text)
      if (!end.question || !end.example) {
        findings.add(id + '/' + key)
      }
    }
  }
  for (const m of bot.messages || []) {
    const blocks = typeof m.message === 'string' ? JSON.parse(m.message) : m.message
    for (const block of blocks || []) review(block.text, 'block:' + block.id)
  }
  for (const sc of bot.external || []) {
    const actions = typeof sc.actions === 'string' ? JSON.parse(sc.actions) : sc.actions
    if (!Array.isArray(actions)) continue
    actions.forEach((a, i) => {
      if (Array.isArray(a?.conditions)) a.conditions.forEach((c, j) => {
        if (c?.exit && c.exittype !== 'startmes') review(c.exitmes, 'return:' + sc.id + '/' + i + '/' + j)
      })
    })
  }
  return [...findings]
}

// Map explicit retry buttons back to the exact question in this archive.
// Dynamic replies still require the runtime observer for the same actor.
function reviewRetries (bot, spec) {
  const targets = new Map(), findings = []
  const inputs = Object.entries(spec?.inputs || {}).filter(([, field]) => filled(field?.ask))
  if (!inputs.length) return findings
  for (const m of bot.messages || []) {
    const blocks = typeof m.message === 'string' ? JSON.parse(m.message) : m.message
    for (const block of blocks || []) {
      if (!block.answervar || block.dontwaitanswer || !filled(block.text)) continue
      const matches = inputs.filter(([, f]) => block.text.includes(f.ask))
      if (matches.length === 1) targets.set(String(block.id), matches[0])
    }
  }
  if (!targets.size) return findings
  for (const sc of bot.external || []) {
    const actions = typeof sc.actions === 'string' ? JSON.parse(sc.actions) : sc.actions
    for (const a of actions || []) for (const c of a.conditions || []) {
      if (!c.exit || c.exittype !== 'back' || !Array.isArray(c.exitbtn)) continue
      for (const btn of c.exitbtn) {
        if (btn.action !== 'nextmessage' || !/повтор|ещ[её] раз|retry|try again/i.test(btn.name)) continue
        const pair = targets.get(String(btn.nextMessage?.value ?? btn.nextMessage))
        if (!pair) continue
        const [field, specField] = pair
        try { ask(specField, c.exitmes, field) } catch (e) {
          if (e.code !== 'ERR_ASSERTION') throw e
          findings.push({ scenario: sc.id, field, reason: e.message })
        }
      }
    }
  }
  return findings
}

function inspect (bot, spec) {
  const prompts = reviewPrompts(bot, spec)
  if (prompts.length) console.log('CHECK_INPUT_PROMPT', JSON.stringify(prompts),
    'Сверьте вопрос и пример в последних двух строках, включая ответ на ошибку. Для подстановок проверьте итоговый текст.')
  const issues = []
  for (const m of bot.messages || []) {
    const blocks = typeof m.message === 'string' ? JSON.parse(m.message) : m.message
    for (const b of blocks || []) {
      const t = plain(b.text)
      if (!b.dontwaitanswer && b.answervar && instruction.test(t) && machine(t)) {
        issues.push('Блок ' + (b.name || b.id) + ': сложная строка. Дайте выбор записи и запросите только новый факт')
      }
    }
  }
  for (const g of bot.global || []) {
    if (!filled(g.note) || !example.test(g.note)) {
      issues.push('Настройка «' + g.name + '»: добавьте понятное примечание с безопасным примером значения')
    }
  }
  for (const list of spec?.settingsLists || []) {
    if (!filled(list.name) || !filled(list.example) || !filled(list.where) || !(bot.lists || []).some(x => x.name === list.name)) {
      issues.push('Для списка настроек нужны точное имя, пример записи и место, где его видит владелец')
    }
  }
  return issues
}

function ask (field, prompt, key) {
  const end = ending(field, prompt)
  assert.ok(end.question, key + ': перед вводом покажите в конце сообщения, что нужно прислать')
  assert.ok(end.example, key + ': покажите пример специального формата рядом с вопросом')
}

function route (spec, flow) {
  const { expand } = require('./workflow-route')
  const last = new Map(), roles = new Map()
  const buttons = [], fields = [], entered = new Map(), editing = new Set()
  let corrected = false
  for (const r of flow.route || []) {
    const id = String(r.actor)
    if (r.as !== undefined) {
      assert.ok(spec.roles.some(x => x.name === r.as), r.key + ': неизвестная роль')
      if (roles.get(id) !== r.as) { entered.delete(id); editing.delete(id); last.delete(id) }
      roles.set(id, r.as)
    }
    const role = roles.get(id)
    const action = flow.actions[r.key]
    assert.ok(role, r.key + ': укажите as при первом действии участника')
    if (r.negative !== undefined) assert.equal(r.negative, true)
    if (r.negative) {
      assert.equal(action.full, 'refusal', r.key + ': отрицательный ввод требует проверки отказа')
      assert.ok(r.inputHash && !r.press, r.key + ': отрицательный ввод нужно передать через send')
    }
    if (!r.negative && r.press) buttons.push([role, r.press])
    if (spec.correct && r.press === spec.correct && !r.negative) editing.add(id)
    if (r.field || (r.inputHash && !r.negative)) {
      const field = Object.hasOwn(spec.inputs, r.field) && spec.inputs[r.field]
      assert.ok(field && r.inputHash && !r.press, r.key + ': свяжите ручной ввод с human.inputs через field')
      assert.equal(field.role, role, r.key + ': другая роль заполняет поле')
      ask(field, last.get(id), r.field)
      // Legacy refusals have no model text. A declared screen must repeat
      // the question before the series, in addition to the live observer.
      if (r.negative && !action.text) continue
      if (r.negative) {
        const prompt = expand(action, r.values, r.key).text
        ask(field, prompt, r.field)
        assert.ok(!machine(prompt) && (!setup.test(prompt) || spec.roles.some(x => x.name === role && x.owner === true)),
          r.key + ': проверьте инструкцию при повторе')
        last.set(id, prompt)
        continue
      }
      const seen = entered.get(id) || new Map()
      if (editing.delete(id) && seen.has(r.field) && seen.get(r.field) !== r.inputHash && !field.lookup) corrected = true
      seen.set(r.field, r.inputHash)
      entered.set(id, seen)
      fields.push(r.field)
    }
    const target = expand(action, r.values, r.key)
    if (target.text && instruction.test(target.text)) assert.ok(!machine(target.text),
      r.key + ': сложная инструкция на экране. Замените технический ввод выбором или вопросом')
    if (target.text && setup.test(target.text)) assert.ok(spec.roles.some(x => x.name === role && x.owner === true),
      r.key + ': инструкция по настройке видна не владельцу')
    last.set(id, target.text)
  }
  return { buttons, fields, corrected }
}

function coverageGaps (spec, routes) {
  const missing = []
  const buttons = routes.flatMap(r => r.buttons)
  const fields = new Set(routes.flatMap(r => r.fields))
  for (const r of spec.roles) {
    if (!r.receiveOnly && !buttons.some(([role, label]) => role === r.name && label === r.button)) {
      missing.push(r.name + ': не проверено нажатие «' + r.button + '»')
    }
  }
  for (const field of Object.keys(spec.inputs)) if (!fields.has(field)) missing.push('Не пройден ввод ' + field)
  if (spec.correct && !routes.some(r => r.corrected)) missing.push('Нужно нажать исправление и ввести другое значение ранее заполненного поля')
  return missing
}

function coverage (spec, routes) {
  const missing = coverageGaps(spec, routes)
  assert.ok(!missing.length, missing.join('\n'))
}

// Used both before packaging and at the real incoming webhook, including ui.step.
function input (value, row) {
  if (row?.negative) {
    assert.equal(createHash('sha256').update(JSON.stringify(value)).digest('hex'), row.inputHash,
      row.key + ': отрицательный ввод отличается от модели')
    return
  }
  assert.ok(filled(value), 'Для обычного ввода нужна строка от человека')
  assert.ok(!machine(value), 'Не просите человека собирать JSON, системные реквизиты или строку данных. Используйте кнопки, форму или загрузку источника')
  if (row) {
    assert.ok(row.field && row.inputHash, row.key + ': фактический ввод не описан в модели')
    assert.equal(createHash('sha256').update(JSON.stringify(value)).digest('hex'), row.inputHash, row.key + ': ввод отличается от модели')
  }
}

// The model fixes a launch parameter separately from a typed field. The same
// parameter must reach the expected private actor on both native transports.
function checkStart (channel, body, row) {
  const payload = row?.startPayload
  if (payload === undefined) return false
  assert.ok(typeof payload === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(payload) &&
    row.actor != null && !row.inputHash && !row.field && !row.negative && !row.press,
  'Ссылка запуска требует участника и отдельного параметра')
  const actor = String(row.actor)
  if (channel === 'tg') {
    const msg = body.message
    assert.ok(msg?.chat?.type === 'private' && msg.from?.id != null && msg.chat.id != null &&
      String(msg.chat.id) === actor && String(msg.from.id) === actor && !body.callback_query &&
      msg.text === '/start ' + payload, row.key + ': не совпадает ссылка запуска Telegram или её получатель')
  } else {
    assert.ok(channel === 'max' && body.update_type === 'bot_started' && body.user?.user_id != null &&
      body.chat_id != null && String(body.user.user_id) === actor && String(body.chat_id) === actor &&
      body.payload === payload, row.key + ': не совпадает ссылка запуска MAX или её получатель')
  }
  return true
}

function observer (spec) {
  const last = new Map(), roles = new Map()
  let invalid = false
  const protect = fn => (...args) => {
    try { return fn(...args) } catch (e) { invalid = true; throw e }
  }
  return {
    before: protect((channel, body, row) => {
      const msg = body.message
      const text = channel === 'tg' ? msg?.text : body.update_type === 'message_created' ? msg?.body?.text : undefined
      const actor = channel === 'tg' ? (msg?.chat?.id ?? body.callback_query?.from?.id)
        : (body.callback?.user?.user_id ?? msg?.sender?.user_id ?? body.chat_id)
      if (row?.as && actor != null && String(actor) === String(row.actor)) roles.set(String(actor), row.as)
      if (checkStart(channel, body, row)) return
      if (!filled(text) || (text === '/start' && !row?.inputHash)) return
      const id = String(actor)
      assert.ok(row && String(row.actor) === id, 'Ввод вне маршрута участника')
      input(text, row)
      if (row.negative && !row.field) return
      const field = spec.inputs[row.field]
      assert.ok(field && field.role === roles.get(id), row.key + ': чужой ввод')
      ask(field, last.get(id), row.field)
    }),
    after: protect((channel, rows, row) => {
      const retry = row?.negative && row.field
      if (retry) last.delete(String(row.actor))
      for (const r of rows) {
        if (r.отказ || !['sendMessage', 'editMessageText', 'max:POST /messages', 'max:PUT /messages'].includes(r.метод)) continue
        const j = r.j || {}, id = String(channel === 'tg' ? j.chat_id : j.query?.user_id ?? j.query?.chat_id ?? (r.метод === 'max:PUT /messages' ? row?.actor : undefined))
        if (!filled(j.text)) continue
        if (setup.test(j.text)) assert.ok(spec.roles.some(x => x.owner === true && x.name === roles.get(id)),
          'Инструкция по конструктору показана не владельцу')
        last.set(id, j.text)
      }
      if (retry) ask(spec.inputs[retry], last.get(String(row.actor)), retry)
    }),
    finish () { assert.ok(!invalid, 'Скрытая ошибка маршрута пользователя') }
  }
}

// Same rule as the runtime observer. Check declared screens before building.
function checkOwnerScreens (blocks, human) {
  if (!Array.isArray(human?.roles)) return
  for (const block of blocks) {
    if (!block || typeof block.text !== 'string' || !setup.test(block.text)) continue
    assert.ok(human.roles.some(r => r.owner === true && r.name === block.role),
      (block.name || block.stage || 'Экран') + ': настройка конструктора доступна не владельцу. Перенесите её в инструкцию владельца')
  }
}

module.exports = { checkStart, design, inspect, checkOwnerScreens, inputPrompt, reviewPrompts, reviewRetries, machine, input, route, coverage, coverageGaps, observer }
