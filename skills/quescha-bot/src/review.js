'use strict'

const fs = require('fs')
const path = require('path')
const { ARRAY_FIELDS } = require('./constants')

const baseline = 'original-inventory.json'
const nonempty = value => typeof value === 'string' && value.trim().length > 0

function inventory (bot, files) {
  const items = []
  for (const field of ARRAY_FIELDS) {
    for (const row of Array.isArray(bot?.[field]) ? bot[field] : []) {
      if (!row || row.id == null) continue
      const key = field + '/' + row.id
      items.push(key)
      if (field === 'messages') {
        let blocks
        try { blocks = JSON.parse(row.message) } catch { continue }
        if (Array.isArray(blocks)) {
          for (const block of blocks) if (block && block.id != null) items.push(key + '/blocks/' + block.id)
        }
      }
    }
  }
  return [...new Set(items.concat(files))].sort()
}

function saveInventory (root, bot, entries) {
  const files = entries.map(e => e.name).filter(n => n.startsWith('upload/') && !n.endsWith('/'))
  fs.writeFileSync(path.join(root, baseline), JSON.stringify(inventory(bot, files), null, 2) + '\n')
}

// Only explicit local paths and Quescha-hosted bot media refer to ZIP entries.
// A text/JS fragment containing a filename is not by itself a file reference.
function attachments (bot) {
  const found = new Set()
  function visit (item) {
    if (typeof item === 'string') {
      if (/^\s*(?:\[|\{)/.test(item)) {
        try { visit(JSON.parse(item)) } catch {}
        return
      }
      const match = item.match(/^(?:(?:\.\/|\/)?upload\/|(?:https?:\/\/[^/]+)?\/static\/upload\/bot\/[^/]+\/)([^?#\r\n]+)(?:[?#].*)?$/i)
      if (match) {
        let name = match[1]
        try { name = decodeURIComponent(name) } catch {}
        found.add('upload/' + name)
      }
    } else if (item && typeof item === 'object') Object.values(item).forEach(visit)
  }
  visit(bot)
  return found
}

function review (validation, bot, config, files, root) {
  const issues = validation.issues
  const error = (code, item, message) => issues.push({ severity: 'error', code, path: item, message })
  for (const file of attachments(bot)) {
    if (!files.has(file)) error('E_MEDIA_MISSING', file, 'Отсутствует вложение ' + file)
  }
  if (root && (config.imported || fs.existsSync(path.join(root, baseline)))) {
    const before = JSON.parse(fs.readFileSync(path.join(root, baseline), 'utf8'))
    if (!Array.isArray(before) || !before.every(nonempty)) throw new Error('Непригодный ' + baseline)
    const after = new Set(inventory(bot, [...files]))
    for (const key of before) {
      if (!after.has(key) && !nonempty(config.allowRemovals?.[key])) {
        error('E_REMOVED', key, 'Удалено при правке: ' + key + '. Восстановите или укажите причину в allowRemovals.')
      }
    }
  }
  const allowed = config.allowWarnings || []
  if (!Array.isArray(allowed)) throw new Error('allowWarnings должен быть массивом')
  for (const issue of issues.filter(i => i.severity === 'warning')) {
    const match = allowed.find(a => a && nonempty(a.reason) && ['code', 'path', 'message'].every(k => a[k] === issue[k]))
    if (match) issue.acceptedReason = match.reason
  }
  validation.errors = issues.filter(i => i.severity === 'error').length
  validation.unresolved = issues.filter(i => i.severity === 'warning' && !i.acceptedReason).length
  validation.ok = !validation.errors && !validation.unresolved
  return validation
}

function coverage (requirements, tests, mutations) {
  if (requirements === undefined) return { ok: true, tracked: false, results: [] }
  if (!Array.isArray(requirements) || !requirements.length) throw new Error('requirements: укажите требования задания')
  const seen = new Set()
  const results = requirements.map(({ id, description, test, mutation }) => {
    if (!nonempty(id) || seen.has(id) || !nonempty(description) || !nonempty(test) || !nonempty(mutation)) {
      throw new Error('Требование: уникальный id, description, test и mutation')
    }
    seen.add(id)
    const tested = tests.results.some(t => t.name === test && t.ok)
    const caught = mutations.results.some(m => m.name === mutation && m.ok && m.caughtBy.includes('test:' + test))
    return { name: id, description, test, mutation, ok: tested && caught, message: tested && caught ? '' : 'Указанный тест должен проходить на оригинале и обнаруживать указанную поломку' }
  })
  return { ok: results.every(r => r.ok), tracked: true, results }
}

module.exports = { inventory, saveInventory, review, coverage }
