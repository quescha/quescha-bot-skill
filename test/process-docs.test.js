'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8')


test('installed authoring docs never depend on private paths and resolve local links', () => {
  const folder = path.join(root, 'skills', 'quescha-bot')
  const manifest = JSON.parse(read('skills/quescha-bot/bundle-manifest.json'))
  const docs = Object.keys(manifest.files).filter(name => name.endsWith('.md'))
  for (const name of docs) {
    const file = path.join(folder, name)
    const body = fs.readFileSync(file, 'utf8')
    assert.doesNotMatch(body, /stend-smoke|СБОРКА-готовые-боты|ОБРАТНОЕ-ПЛАНИРОВАНИЕ|AGENTS\.md/)
    for (const link of body.matchAll(/\[[^\]\r\n]+\]\(([^\s)]+)\)/g)) {
      if (/^https?:/.test(link[1])) continue
      const [relative] = link[1].split('#')
      const target = relative ? path.resolve(path.dirname(file), decodeURIComponent(relative)) : file
      assert.ok(target.startsWith(folder + path.sep) && fs.existsSync(target), name + ' -> ' + link[1])
    }
  }
  for (const name of ['SKILL.md', 'references/checks.md', 'references/generation-guide.md', 'references/planning.md']) {
    assert.match(fs.readFileSync(path.join(folder, name), 'utf8'), /после импорта/i)
  }
  const publicRule = 'Получив описание бота создавай максимально полный и полезный функционал в боте, даже если описание сформулировано недостаточно полно и конкретно. Используй глубокий анализ.'
  assert.ok(read('skills/quescha-bot/references/genbot_instructions_ru_max.txt').includes(publicRule))
})

test('one agent can create or edit a bot and estimate a timed series in the installed skill', () => {
  const skill = read('skills/quescha-bot/SKILL.md')
  const checks = read('skills/quescha-bot/references/checks.md')
  assert.match(skill, /создание или изменение бота самостоятельно/)
  assert.match(skill, /references\/checks\.md#run-budget/)
  assert.match(checks, /<a id="run-budget"><\/a>/)
  assert.match(checks, /node bin\/quescha-bot\.js budget --steps/)
  assert.match(checks, /штатный путь ввода/)
})

test('delegated builds preserve verification and independent acceptance', () => {
  const skill = read('skills/quescha-bot/SKILL.md')
  const guide = read('skills/quescha-bot/references/generation-guide.md')
  assert.ok(skill.includes('(references/generation-guide.md#delegation)'))
  const section = guide.split('<a id="delegation"></a>')[1].split('## 2.')[0]
  assert.match(section, /один выбранный исполнитель проектирует, собирает и тестирует/)
  assert.match(section, /проверяет полноту проекта до кода/)
  assert.match(section, /независимо сверяет точный ZIP и доказательства/)
  assert.match(section, /не заменяй явно выбранную без согласия/)
  assert.match(section, /повтор или плановое обслуживание/)
  assert.match(section, /документы\/отчёт и первый самостоятельный запуск/)
  assert.match(skill, /в явно слепом сравнении не открывай целевой архив/)
  assert.match(skill, /фиксации SHA нового кандидата/)
  assert.match(section, /Не выдавай суженную утилиту за полный процесс/)
})
