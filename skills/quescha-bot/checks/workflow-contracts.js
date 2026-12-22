'use strict'

// Independent expectations belong to the approved plan. A route can change
// without editing the outcomes, the document policy or the reference data.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { documentDelivery } = require('./workflow-cases')
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const key = /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/
const text = x => typeof x === 'string' && !!x.trim()
const object = x => x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).length > 0
const has = (x, k) => Object.hasOwn(x, k) && x[k] !== undefined
const canonical = v => Array.isArray(v) ? v.map(canonical)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])])) : v

function validate (list) {
  assert.ok(Array.isArray(list) && list.length, 'Нужны обязательные результаты')
  const ids = new Set()
  for (const e of list) {
    assert.ok(text(e?.id) && key.test(e.id) && !ids.has(e.id), 'Пустой или повторный ID результата')
    ids.add(e.id)
    if (e.kind === 'preview') {
      assert.ok(text(e.screen?.text) && Array.isArray(e.screen.buttons) && e.screen.buttons.every(text) &&
        e.screen.buttons.filter(s => s === e.saveLabel).length === 1, e.id + ': нужна одна кнопка сохранения')
      assert.ok(has(e, 'before') && has(e, 'saved'), 'Нужны состояния до и после сохранения')
      assert.notDeepEqual(e.before, e.saved, 'Сохранение должно изменять состояние')
    } else if (e.kind === 'document') {
      assert.ok(['original', 'regenerated'].includes(e.policy), e.id + ': выберите режим PDF')
      assert.ok(text(e.name) && e.to != null && text(String(e.to)) && text(e.expected?.text) &&
        text(e.expected.version) && object(e.expected.fields) && object(e.expected.layout),
      e.id + ': нужны получатель, имя, полный текст, версия, поля и проверяемые параметры оформления')
      if (has(e, 'originalSHA256')) {
        assert.equal(e.policy, 'original')
        assert.match(e.originalSHA256, /^[a-f0-9]{64}$/)
      }
    } else assert.ok(e.kind === 'result' && has(e, 'expected'), e.id + ': укажите тип и эталон результата')
  }
  return hash(JSON.stringify(canonical(list)))
}

function validatePlan (contracts) {
  assert.ok(object(contracts), 'testContracts: нужны режимы')
  for (const [mode, list] of Object.entries(contracts)) {
    assert.match(mode, /^[a-zA-Z0-9_-]+$/)
    validate(list)
  }
}

function samePlan (approved, current) {
  validatePlan(approved)
  validatePlan(current)
  assert.deepEqual(current, approved, 'Изменились обязательные результаты или их эталоны')
}

function contractRun (list, deliver = documentDelivery) {
  const digest = validate(list)
  const plan = structuredClone(list)
  const checks = []
  let pending = false, failed = false, closed = false
  async function run (id, kind, check) {
    try {
      const e = plan[checks.length]
      assert.ok(!closed && !pending && !failed && e && e.id === id && e.kind === kind,
        'Пропуск, повтор или нарушение порядка: ' + id)
      pending = true
      const details = await check(e)
      assert.ok(!failed && !closed)
      checks.push({ id, kind, ...details })
      pending = false
    } catch (error) { failed = true; throw error }
  }
  return {
    result (id, actual) {
      return run(id, 'result', e => { assert.deepEqual(actual, e.expected, id) })
    },
    preview (id, { read, submit, open, save }) {
      return run(id, 'preview', async e => {
        assert.deepEqual(await read(), e.before, id + ': исходные данные')
        let screen = await submit()
        assert.deepEqual(await read(), e.before, id + ': запись при вводе')
        if (open !== undefined) {
          screen = await open()
          assert.deepEqual(await read(), e.before, id + ': запись при предпросмотре')
        }
        assert.deepEqual(screen, e.screen, id + ': неверный предпросмотр')
        await save(e.saveLabel)
        assert.deepEqual(await read(), e.saved, id + ': неверная запись после подтверждения')
      })
    },
    document (id, { first, repeat, parse }) {
      return run(id, 'document', async e => {
        assert.ok(first && repeat && first !== repeat && first.snapshot !== repeat.snapshot &&
          first.files?.[0]?.bytes !== repeat.files?.[0]?.bytes &&
          (!first.rows || first.rows !== repeat.rows), id + ': нужны две независимые выдачи и два чтения истории')
        assert.ok(Buffer.isBuffer(first.snapshot) && first.snapshot.length, id + ': нужен исходный снимок')
        const snapshot = Buffer.from(first.snapshot)
        assert.deepEqual(repeat.snapshot, snapshot, id + ': изменён снимок истории')
        const inspect = async item => {
          assert.ok(Buffer.isBuffer(item.snapshot) && item.snapshot.length, id + ': нужен исходный снимок')
          const bytes = item.files?.[0]?.bytes
          assert.ok(Buffer.isBuffer(bytes) && bytes.subarray(0, 5).toString() === '%PDF-', 'Нужен PDF')
          const fileHash = await deliver({ ...item, to: e.to, name: e.name, expected: structuredClone(e.expected), parse })
          assert.equal(fileHash, hash(bytes))
          return fileHash
        }
        const firstHash = await inspect(first)
        const repeatHash = await inspect(repeat)
        assert.deepEqual(first.snapshot, snapshot)
        assert.deepEqual(repeat.snapshot, snapshot)
        if (e.policy === 'original') {
          if (e.originalSHA256) assert.equal(firstHash, e.originalSHA256, 'Не тот первоначальный экземпляр')
          assert.equal(repeatHash, firstHash, 'Подменён оригинал PDF')
        }
        return { firstHash, repeatHash, snapshotHash: hash(snapshot) }
      })
    },
    finish () {
      assert.ok(!closed, 'Проверка уже завершена')
      closed = true
      assert.ok(!failed && !pending && checks.length === plan.length, 'Нет полного подтверждения testContracts')
      return { digest, checks: structuredClone(checks) }
    }
  }
}

function verifyEvidence (list, evidence) {
  assert.equal(evidence?.digest, validate(list), 'Не совпали эталоны результатов')
  assert.ok(Array.isArray(evidence.checks))
  assert.deepEqual(evidence.checks.map(c => [c.id, c.kind]), list.map(c => [c.id, c.kind]),
    'Пропуск, повтор или перестановка обязательной проверки')
  list.forEach((e, i) => {
    if (e.kind !== 'document') return
    const c = evidence.checks[i]
    for (const field of ['firstHash', 'repeatHash', 'snapshotHash']) assert.match(c[field], /^[a-f0-9]{64}$/)
    if (e.policy === 'original') {
      assert.equal(c.firstHash, c.repeatHash)
      if (e.originalSHA256) assert.equal(c.firstHash, e.originalSHA256)
    }
  })
}

module.exports = { validate, validatePlan, samePlan, contractRun, verifyEvidence }
