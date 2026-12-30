'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { nativeTextReview } = require('../skills/quescha-bot/checks/dryrun')

function sample (text, fields = [], code = "v.result = 'Оформить заявку'", exitmes = '') {
  const block = { id: 'main0001', text, externalbefore: { value: 42 }, btn: [{ name: 'В меню' }] }
  const data = { operations: [{ type: 'vars', varsave: fields.map(([varname, value]) => ({
    target: { value: 'var' }, varname, value
  })) }] }
  const script = { jscode: { data: code }, conditions: [{ exit: true, exittype: 'back', exitmes }] }
  return nativeTextReview({
    messages: [{ message: JSON.stringify([block]) }],
    external: [{ id: 42, actions: JSON.stringify([data, script]) }]
  })
}

test('A button or a fallback assignment cannot demonstrate editable body text', () => {
  assert.deepEqual(sample('#{result}'), ['main0001'])
  assert.deepEqual(sample('[Actions]', [['result', 'Не отправлено']], undefined, '#{result}'), ['main0001'])
  assert.deepEqual(sample('#{result}', [['title', 'Открыть']], 'v.result = v.titleExtra'), ['main0001'])
  assert.deepEqual(sample('#{result}', [['title', '#{g_Порог}']], 'v.result = v.title'), ['main0001'])
})

test('Text in a block, reply or separate field and a silent redirect', () => {
  assert.deepEqual(sample('Заявка № #{result}'), [])
  assert.deepEqual(sample('[Actions]', [], undefined, 'Заявка № #{result}'), [])
  assert.deepEqual(sample('[Actions]'), [])
  assert.deepEqual(sample('#{result}', [['title', 'Заявка']], 'v.result = v.title'), [])
  assert.deepEqual(sample('[Actions]', [['Заголовок', 'Документы']], 'v.result = V["Заголовок"]', '#{result}'), [])
})

test('Each role is checked separately, including a return below a shared heading', () => {
  const block = { id: 'role0001', text: '👋 Добрый день!\n[Actions]', externalbefore: { value: 7 } }
  const actions = [{
    operations: [{ type: 'vars', varsave: [{ target: { value: 'var' }, varname: 'title', value: 'Мои заявки' }] }],
    jscode: { data: "v.first = v.title; v.second = 'Заявки команды. Выберите сотрудника.'; v.total = 5" },
    conditions: ['Доступ закрыт', '#{first}', '#{second}'].map(exitmes => ({ exit: true, exittype: 'back', exitmes }))
  }]
  const review = () => nativeTextReview({
    messages: [{ message: JSON.stringify([block]) }],
    external: [{ id: 7, actions: JSON.stringify(actions) }]
  })
  assert.deepEqual(review(), ['role0001'])
  block.text = '[Actions]'
  assert.deepEqual(review(), ['role0001'])
  actions[0].conditions[2].exitmes = 'Заявки команды (#{total}). Выберите сотрудника.'
  assert.deepEqual(review(), [])
  actions[0].conditions[1].exitmes = 'Мои заявки\n#{roleLine}'
  block.text = '👋 Добрый день!\n[Actions]'
  assert.deepEqual(review(), [])
})
