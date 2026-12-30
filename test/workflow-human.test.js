'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const h = require('../skills/quescha-bot/checks/workflow-human')
const { rehearse } = require('../skills/quescha-bot/checks/workflow-route')

const human = {
  roles: [{ name: 'Покупатель', entry: 'Открыть чат', button: 'Заказать', next: 'Выбор товара' }],
  inputs: { qty: { role: 'Покупатель', source: 'Сколько нужно покупателю', ask: 'Сколько штук?', format: 'Число', example: '3' } },
  correct: 'Исправить'
}
const actions = {
  home: { text: 'Мои заказы', buttons: ['Заказать'] },
  ask: { text: 'Блокнот\nСколько штук?\nНапример, 3', buttons: [] },
  preview: { text: 'Проверьте заказ', buttons: ['Исправить', 'Оформить'] },
  done: { text: 'Заказ принят', buttons: [] }
}

function example (value = '2', again = '3', screens = actions) {
  return rehearse({ human, actions: screens, model: key => screens[key], drive: async step => {
    await step('home', { actor: 10, as: 'Покупатель' })
    await step('ask', { actor: 10, press: 'Заказать' })
    await step('preview', { actor: 10, input: value, field: 'qty' })
    await step('ask', { actor: 10, press: 'Исправить' })
    await step('preview', { actor: 10, input: again, field: 'qty' })
    await step('done', { actor: 10, press: 'Оформить' })
  } })
}

test('human: каждая роль и источник известны до разработки', () => {
  h.design(human, human.roles)
  assert.throws(() => h.design(human, []), /роли/)
  const copy = structuredClone(human)
  copy.inputs.qty.source = 'из системы'
  assert.throws(() => h.design(copy), /где человек/)
  assert.throws(() => h.design(human, human.roles, [{ storage: 'list', name: 'Срок' }]), /пример настройки/)
  h.design({ ...human, settingsLists: [{ name: 'Параметры', settings: ['Срок'], example: '3 дня', where: 'Подсказка срока' }] },
    human.roles, [{ storage: 'list', name: 'Срок' }])
})

test('human: машинные строки, служебные ключи и пакеты не проходят как обычный ввод', async () => {
  for (const v of ['A|B|ALL', 'x;y;z;5', 'source="A-IN@1:1"', '2027-02-01T08:00:00Z', '{"lines":[1]}', 'scope=2\nqty=3']) {
    await assert.rejects(example(v), /JSON/)
  }
  for (const v of ['АК-1245', 'Пять синих блокнотов, доставить завтра', '14.05.2026', '3,5']) h.input(v)
  const flow = await example()
  assert.ok(!Object.hasOwn(flow.route[2], 'input'))
  h.coverage(human, [h.route(human, flow)])
  const same = await example('2', '2')
  assert.throws(() => h.coverage(human, [h.route(human, same)]), /исправление/)
  assert.throws(() => h.coverage(human, []), /нажатие/)
  delete flow.route[2].field
  assert.throws(() => h.route(human, flow), /ручной ввод/)
})

test('human: место вопроса, формат, права и отрицательное испытание', async () => {
  const ask = text => example('2', '3', { ...actions, ask: { text, buttons: [] } })
  await assert.rejects(ask('Сколько штук?\nСтрока 2\nСтрока 3'), /конце/)
  await assert.rejects(ask('Сколько штук?'), /формата/)
  await assert.rejects(ask('В конструкторе\nСколько штук?\nНапример, 3'), /владельцу/)
  const f = await example()
  f.route[2].negative = true
  assert.throws(() => h.route(human, f), /отказа/)
  const negative = await rehearse({ human, actions: { bad: { full: 'refusal' } }, model: () => 'Отказ',
    drive: step => step('bad', { actor: 1, as: 'Покупатель', negative: true, input: 'a|b|c', check: x => x === 'Отказ' }) })
  assert.deepEqual(h.route(human, negative).fields, [])
})

test('human: проверка подсказки ожидания и примеров настроек в данных', () => {
  const bot = { messages: [{ message: JSON.stringify([{ answervar: 5, text: 'Вставьте код | товар | версию' }]) }],
    global: [{ name: 'Срок', note: 'Пример: ' }] }
  assert.equal(h.inspect(bot, human).length, 2)
  bot.messages[0].message = [{ answervar: 5, text: 'Пришлите фото' }]
  bot.global[0].note = 'Срок в днях. Например, 5'
  assert.deepEqual(h.inspect(bot, human), [])
})

for (const ch of ['tg', 'max']) test('human: реальные формы событий ' + ch + ' на синтетических данных', async () => {
  const f = await example()
  const hook = h.observer(human)
  const event = text => ch === 'tg' ? { message: { chat: { id: 10 }, text } }
    : { update_type: 'message_created', message: { sender: { user_id: 10 }, body: { text } } }
  const reply = text => [{ метод: ch === 'tg' ? 'sendMessage' : 'max:POST /messages',
    j: { chat_id: 10, query: { user_id: 10 }, text } }]
  hook.before(ch, event('/start'), f.route[0])
  hook.after(ch, reply(actions.ask.text))
  hook.before(ch, event('2'), f.route[2])
  hook.finish()
  assert.throws(() => hook.before(ch, event('2')), /вне маршрута/)
  assert.throws(() => hook.before(ch, event('7'), f.route[2]), /отличается/)
  assert.throws(() => hook.after(ch, reply('Откройте конструктор')), /владельцу/)
  assert.throws(() => hook.finish(), /Скрытая/)
})

test('После ошибки сохраняются вопрос и пример в блоке и в Возврате', () => {
  const field = { ask: 'Укажите страницу.', format: 'Страница', example: 'стр. 1' }
  const spec = { inputs: { page: field } }
  const ok = h.inputPrompt(field, 'Проверьте документ.')
  assert.equal(ok, 'Проверьте документ.\nУкажите страницу.\nНапример: стр. 1')
  const broken = 'Проверьте документ. Укажите страницу.\n#{detail}'
  const bot = text => ({
    messages: [{ message: JSON.stringify([{ id: 'start', text: ok }, { id: 'retry', text }]) }],
    external: [{ id: 7, actions: JSON.stringify([{ conditions: [
      { exit: true, exittype: 'back', exitmes: ok }, { exit: true, exittype: 'back', exitmes: text }
    ] }]) }]
  })
  assert.deepEqual(h.reviewPrompts(bot(broken), spec), ['block:retry/page', 'return:7/0/1/page'])
  assert.deepEqual(h.reviewPrompts(bot(ok), spec), [])
  assert.deepEqual(h.reviewPrompts(bot(ok + '\n#{detail}'), spec), [])
  assert.deepEqual(h.reviewPrompts(bot(ok + '\nЕщё одно действие'), spec), ['block:retry/page', 'return:7/0/1/page'])
  assert.throws(() => h.inputPrompt({ ...field, example: '' }), /пример/)
  assert.equal(h.inputPrompt({ ask: 'Как вас зовут?' }), 'Как вас зовут?')
})

test('При проектировании настройка конструктора доступна только владельцу', () => {
  const spec = { roles: [{ name: 'Гость' }, { name: 'Владелец', owner: true }] }
  const draft = { name: 'identity', role: 'Гость', text: 'В конструкторе откройте список.' }
  assert.throws(() => h.checkOwnerScreens([draft], spec), /identity.*владельцу/)
  h.checkOwnerScreens([{ ...draft, role: 'Владелец' }], spec)
  h.checkOwnerScreens([{ ...draft, text: 'Передайте владельцу данные подключения.' }], spec)
})

test('явный повтор ввода ведёт к вопросу и примеру той же роли', () => {
  const field = { ask: 'Сколько стоит штука?', format: 'price', example: '91,00' }
  const spec = { inputs: { price: field } }
  const prompt = { id: 'question', text: h.inputPrompt(field), answervar: 'temp' }
  const check = (exitmes, target = prompt.id) => h.reviewRetries({ messages: [{ message: [prompt] }],
    external: [{ id: 42, actions: [{ conditions: [{ exit: true, exittype: 'back', exitmes,
      exitbtn: [{ name: 'Ввести ещё раз', action: 'nextmessage', nextMessage: target }] }] }] }] }, spec)
  assert.equal(check('Повторите ввод')[0].field, 'price')
  assert.match(check(field.ask)[0].reason, /пример/)
  assert.deepEqual(check(h.inputPrompt(field, 'Повторите ввод')), [])
  assert.deepEqual(check('Повторите ввод', 'unrelated'), [])
})
