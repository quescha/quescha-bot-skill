'use strict'

// The same data-only validation runs in the compiler, editor export checks and runtime.
const reserved = new Set(['status', 'reason', 'missing', 'rows', 'count', 'ocr', 'preview'])
function keyOK (name) {
  return typeof name === 'string' && /^[a-z][a-z0-9_]{0,23}$/.test(name) && !reserved.has(name) && !(name in Object.prototype)
}
function canonical (s) {
  return s.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase().replace(/ё/g, 'е').replace(/[:：]+$/, '').trim()
}
function labels (field) {
  return field.label.split('|').map(canonical)
}
function validate (cfg) {
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg) ||
    (cfg.ocr !== undefined && typeof cfg.ocr !== 'boolean' && cfg.ocr !== 'account') ||
    (cfg.mode !== undefined && !['fields', 'text', 'ai'].includes(cfg.mode))) throw Error('Проверьте режим чтения документа')
  if (Object.keys(cfg).some(k => !['fields', 'ocr', 'mode', 'instruction'].includes(k))) throw Error('Лишняя настройка извлечения документа')
  if (cfg.instruction !== undefined && (cfg.mode !== 'ai' || typeof cfg.instruction !== 'string' || cfg.instruction.length > 1000)) {
    throw Error('Уточнение для ИИ должно быть текстом до 1000 символов в режиме ai')
  }
  if (cfg.mode === 'text') {
    if (cfg.fields !== undefined && (!Array.isArray(cfg.fields) || cfg.fields.length)) throw Error('Для полного текста поля не нужны')
    return cfg
  }
  if (!Array.isArray(cfg.fields) || !cfg.fields.length || cfg.fields.length > 100) throw Error('Укажите 1–100 полей')
  const keys = new Set()
  const names = new Set()
  for (const f of cfg.fields) {
    if (!f || !keyOK(f.key) || keys.has(f.key)) throw Error('Проверьте имя переменной документа и повторы')
    if (!['value', 'column'].includes(f.type) || Object.keys(f).some(k => !['type', 'label', 'key'].includes(k))) throw Error('Укажите тип поля value или column')
    if (typeof f.label !== 'string' || f.label.length > 100 || /[<>\r\n{}]/.test(f.label)) throw Error('Проверьте подпись поля документа')
    for (const label of labels(f)) {
      if (!label || names.has(label)) throw Error('Пустая или повторная подпись поля документа')
      names.add(label)
    }
    keys.add(f.key)
  }
  return cfg
}
function checkStep (steps, i) {
  const cfg = validate(steps[i].extractdoc)
  const inbound = steps.filter(a => Array.isArray(a.conditions) && a.conditions.some(c =>
    c && !c.exit && c.nextaction && steps[i].id && c.nextaction.value === steps[i].id))
  if (i === 0 || !inbound.length) throw Error('Нужен прямой переход от приёма медиа к extractdoc через next')
  for (const prev of inbound) {
    const type = prev.acceptmedia && prev.acceptmedia.type
    if (!prev.action || prev.action.value !== 'sendmedia' || !type || !['file', 'image'].includes(type.value)) {
      throw Error('Перед extractdoc нужен приём одного файла или изображения в том же сценарии')
    }
    if (type.value === 'image' && !cfg.ocr) throw Error('Для фотографии включите распознавание')
  }
}
module.exports = { validate, keyOK, canonical, labels, checkStep }
