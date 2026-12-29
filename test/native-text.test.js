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
