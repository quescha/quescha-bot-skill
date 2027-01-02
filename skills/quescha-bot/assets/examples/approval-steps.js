'use strict'

// One independent expectation table for two roles, two channels and a clock.
// The test file supplies a small synthetic model. Keep a real adapter separate.
const channel = (tg, max) => ({ $channel: { tg, max } })
const spec = {
  actors: {
    employee: { id: channel(31, 71), first_name: 'Ирина' },
    owner: { id: 32, first_name: 'Алексей' }
  },
  steps: [
    { key: 'offer', actor: 'employee', start: true, save: 'initial',
      screen: { text: 'Заявка №7 · {{channel}}', buttons: ['Одобрить'] },
      values: { channel: channel('Telegram', 'MAX') }, expect: { access: true, journal: [] } },
    { key: 'admin', actor: 'owner', start: true,
      screen: { text: 'Доступ Ирины', buttons: ['Отозвать'] } },
    { key: 'remove', actor: 'owner', press: 'Отозвать',
      screen: { text: 'Доступ отозван', buttons: ['В меню'] },
      before: { access: true }, expect: { access: false },
      append: { journal: [{ action: 'revoked', by: 32 }] } },
    { key: 'old', actor: 'employee', press: 'Одобрить', from: 'initial',
      screen: { text: 'Доступ отозван', buttons: ['В меню'] },
      expect: { access: false, 'request.status': 'pending' },
      unchanged: ['journal', 'request'], result: { status: 'request.status' } },
    { tick: 'due', at: { instant: '2027-01-10T09:01:00+03:00', day: '2027-01-10', timeZone: 'Europe/Moscow' },
      expect: { deliveries: [{ to: 32, text: 'Заявка №7 ждёт проверки' }] }, unchanged: ['journal'] },
    { tick: 'repeat', at: { instant: '2027-01-10T09:02:00+03:00', day: '2027-01-10', timeZone: 'Europe/Moscow' },
      expect: { deliveries: [] }, unchanged: ['journal'] }
  ]
}
module.exports = spec
