'use strict'

const fs = require('fs')
const path = require('path')
const { readZip, writeBotArchive } = require('./zip')
const { workflow, hash, routeComparison } = require('../checks/workflow-coverage')
const {
  loadBot, initWorkspace, importWorkspace, runTests,
  runMutations, verifyBuild, checkBot, summarize
} = require('./workspace')

async function inspect (archive, root, expected) {
  const entries = readZip(archive)
  const data = entries.find(x => x.name === 'data.txt')
  if (!data) throw new Error('В архиве нет data.txt')
  if (expected !== undefined && data.data.toString('utf8') !== expected) throw new Error('data.txt отличается от проверенной сборки')
  const bot = JSON.parse(data.data.toString('utf8'))
  const files = new Set(entries.filter(e => !e.name.endsWith('/')).map(e => e.name))
  const validation = await checkBot(root, bot, files)
  return { entries: entries.map(x => ({ name: x.name, bytes: x.data.length })), ...validation, summary: summarize(bot) }
}

async function publish (root, target, bot) {
  const text = JSON.stringify(bot)
  const dir = path.dirname(target)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = fs.mkdtempSync(path.join(dir, '.quescha-'))
  const file = path.join(tmp, 'candidate.zip')
  try {
    const archive = writeBotArchive(file, bot, path.join(root, 'upload'))
    const checked = await inspect(file, root, text)
    if (!checked.ok) return { ...checked, stage: 'inspect' }
    fs.writeFileSync(path.join(root, 'data.txt'), text, 'utf8')
    const same = fs.existsSync(target) && fs.lstatSync(target).isFile() &&
      fs.statSync(target).size === archive.bytes && hash(fs.readFileSync(target)) === hash(fs.readFileSync(file))
    if (!same) fs.renameSync(file, target)
    return { ok: true, archive: { ...archive, output: target, sha256: hash(fs.readFileSync(target)) }, verified: true, summary: checked.summary }
  } finally {
    if (fs.existsSync(file)) fs.unlinkSync(file)
    fs.rmdirSync(tmp)
  }
}

const HELP = `Quescha Bot Skill — создание ZIP для импорта в Quescha

Использование:
  quescha-bot init <папка> [--name "Название"] [--slug id]
  quescha-bot plan [папка] [--lock] [--json]
  quescha-bot budget --steps N --step-ms N [--timeout-ms N] [--outer-ms N] [--json]
  quescha-bot check [папка] [--json]
  quescha-bot test [папка] [--json]
  quescha-bot mutate [папка] [--json]
  quescha-bot pack [папка] [--output файл.zip] [--json]
  quescha-bot build [папка] [--output файл.zip] [--json]
  quescha-bot unpack <архив.zip> <папка> [--force] [--json]
  quescha-bot inspect <архив.zip> [--workspace папка] [--json]
  quescha-bot verify [--json]

build = check + test + mutate + pack. Node.js 18+, сеть и API-ключи не нужны.`

async function main (args) {
  const json = args.includes('--json')
  const clean = args.filter(x => x !== '--json')
  const command = clean[0]
  try {
    if (!command || command === '--help' || command === '-h' || command === 'help') {
      if (json) print({ ok: true, help: HELP }, true)
      else console.log(HELP)
      return command ? 0 : 2
    }
    let output
    switch (command) {
      case 'budget': {
        output = { command, ...require('../checks/run-budget').budgetFromArgs(clean.slice(1)) }
        break
      }
      case 'verify': {
        output = { command, ...require('./bundle').verify() }
        break
      }
      case 'init': {
        const dir = required(clean[1], 'Укажите папку: init <папка>')
        output = { ok: true, command, ...initWorkspace(dir, { name: option(clean, '--name'), slug: option(clean, '--slug'), force: clean.includes('--force') }) }
        break
      }
      case 'plan': {
        const root = path.resolve(clean[1] && clean[1] !== '--lock' ? clean[1] : '.')
        const { requirements } = require('./workspace').readConfig(root)
        const lock = clean.includes('--lock')
        const data = workflow(root, { required: true, requirements: requirements || [], design: requirements }, lock ? 'lock' : 'design')
        output = { command, ok: true, ...data, message: (lock ? 'План зафиксирован' : 'План проверен') + ' SHA-256 ' + data.digest }
        break
      }
      case 'check': {
        const { root, bot } = await loadBot(clean[1] || '.')
        output = { command, ...await checkBot(root, bot), summary: summarize(bot) }
        break
      }
      case 'test': {
        const { root, bot } = await loadBot(clean[1] || '.')
        output = { command, ...await runTests(root, bot) }
        break
      }
      case 'mutate': {
        const { root, bot } = await loadBot(clean[1] || '.')
        output = { command, ...await runMutations(root, bot) }
        break
      }
      case 'pack':
      case 'build': {
        const { root, bot } = await loadBot(clean[1] || '.')
        const config = require('./workspace').readConfig(root)
        let plan
        function checkPlan () {
          plan = workflow(root, { required: config.coverageRequired, requirements: config.requirements || [], design: config.requirements }, 'build')
          if (plan && command === 'pack') throw Error('Для проекта с планом используйте build с тестами и мутациями')
          if (plan?.routes) plan.comparison = routeComparison(plan.routes, bot)
        }
        const { validation, tests, mutations } = command === 'build'
          ? await verifyBuild(root, bot, checkPlan) : { validation: await checkBot(root, bot) }
        if (!validation.ok) {
          output = { command, ok: false, stage: 'check', ...validation }
          break
        }
        if (command === 'pack') checkPlan()
        let coverage
        if (command === 'build') {
          if (!tests.ok) { output = { command, ok: false, stage: 'test', ...tests }; break }
          if (!mutations.ok) { output = { command, ok: false, stage: 'mutate', ...mutations }; break }
          coverage = require('./review').coverage(config.requirements, tests, mutations)
          if (!coverage.ok) { output = { command, stage: 'requirements', ...coverage }; break }
        }
        const target = path.resolve(option(clean, '--output') || path.join(root, 'dist', config.slug + '.zip'))
        output = { command, validation, coverage, plan, ...await publish(root, target, bot) }
        break
      }
      case 'unpack': {
        const archive = required(clean[1], 'Укажите архив: unpack <архив.zip> <папка>')
        const dir = required(clean[2], 'Укажите папку назначения')
        const entries = readZip(archive)
        const result = importWorkspace(archive, dir, entries, { force: clean.includes('--force'), slug: option(clean, '--slug') })
        output = { command, root: result.root, config: result.config, ...await checkBot(result.root, result.bot), summary: summarize(result.bot) }
        break
      }
      case 'inspect': {
        const archive = required(clean[1], 'Укажите архив: inspect <архив.zip>')
        const workspace = clean.includes('--workspace') ? path.resolve(required(option(clean, '--workspace'), 'Укажите папку после --workspace')) : undefined
        output = { command, archive: path.resolve(archive), ...await inspect(archive, workspace), sha256: hash(fs.readFileSync(archive)) }
        break
      }
      default:
        print({ ok: false, message: `Неизвестная команда: ${command}`, help: HELP }, json)
        return 2
    }
    print(output, json)
    return output.ok ? 0 : 1
  } catch (e) {
    print({ ok: false, message: e.message }, json)
    return 2
  }
}

function print (output, json) {
  if (json) { console.log(JSON.stringify(output, null, 2)); return }
  if (output.help) console.log(output.help)
  if (output.message) console.log(output.message)
  if (output.unquoted?.length) console.log('Сверьте вручную фрагменты вне цитат:', JSON.stringify(output.unquoted))
  if (output.root) console.log(`Папка: ${output.root}`)
  if (output.archive && typeof output.archive === 'object') console.log(`ZIP: ${output.archive.output}\nРазмер: ${output.archive.bytes} байт; вложений: ${output.archive.files}`)
  if (output.summary) console.log(`Состав: ${output.summary.chains} цепочек, ${output.summary.blocks} блоков, ${output.summary.lists} списков, ${output.summary.scenarios} сценариев, ${output.summary.actions} действий`)
  if (output.validation) print(output.validation, false)
  if (output.coverage) console.log(output.coverage.tracked ? 'Проверено требований: ' + output.coverage.results.length : 'Связи требований с тестами не заданы')
  if (output.verified) console.log('Итоговый ZIP проверен')
  if (Array.isArray(output.issues)) {
    for (const issue of output.issues) console.log(`${issue.severity === 'error' ? 'ОШИБКА' : 'ЗАМЕЧАНИЕ'} ${issue.code} ${issue.path}: ${issue.message}${issue.acceptedReason ? " (обосновано: " + issue.acceptedReason + ")" : ""}`)
    console.log(`Проверка: ${output.errors} ошибок, ${output.warnings} замечаний`)
  }
  if (Array.isArray(output.results)) {
    for (const item of output.results) {
      console.log(`${item.ok ? 'OK' : 'ОШИБКА'} ${item.name}${item.message ? ': ' + item.message : ''}${item.caughtBy ? ' → ' + item.caughtBy.join(', ') : ''}`)
    }
    if (output.failed !== undefined) console.log(`Тесты: ${output.total - output.failed}/${output.total}`)
    if (output.missed !== undefined) console.log(`Мутации: поймано ${output.caught}/${output.total}, пропущено ${output.missed}`)
  }
  if (output.ok && output.command === 'init') console.log('Шаблон создан. Отредактируйте bot.json, затем запустите build.')
}

function option (args, name) {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
function required (value, message) { if (!value || value.startsWith('--')) throw new Error(message); return value }

module.exports = { main, HELP }
