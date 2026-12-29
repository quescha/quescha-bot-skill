# Quescha Bot Skill

Опишите в чате, какой бот вам нужен. Quescha Bot Skill помогает вашему AI-агенту создать бота, проверить его и подготовить ZIP для загрузки в [Quescha](https://quescha.com). Навык работает в Codex, Claude Code, Kimi Code, Cursor и DeepSeek Harness.

## Первый бот

Если навык ещё не установлен, скопируйте это сообщение в чат с агентом. Замените пример про салон своей задачей.

```text
Установи Quescha Bot Skill из https://github.com/quescha/quescha-bot-skill. Возьми папку skills/quescha-bot целиком. Затем создай бота для записи в салон. Пусть клиент выберет услугу и свободное время, а после записи получит подтверждение.
```

Навык устанавливается один раз. Если агент не может скачать его сам, воспользуйтесь [инструкцией для вашего агента](#установка-по-агентам).

## Создание бота

Когда навык уже установлен, просто расскажите, что бот должен делать.

> Создай бота для записи в салон. Клиент выбирает услугу, видит цену и свободное время, оставляет имя и телефон. После записи пришли ему подтверждение, а администратору — уведомление.

Можно начать с короткой просьбы и добавить подробности по ходу разговора.

> Мы работаем со вторника по субботу с 10 до 19 часов. Стрижка занимает час, укладка — полчаса. Не предлагай время, которое уже занято.

Агент сам создаст бота, проверит сценарии на примерах и подскажет, где найти готовый ZIP.

## Изменение существующего бота

Если у агента уже есть актуальная версия бота, напишите в том же чате, что хотите изменить.

> В разделе «Мои записи» добавь кнопку «Отменить запись». Перед отменой спроси подтверждение. Если клиент передумал, оставь запись как есть.

Уточнить правило можно следующим сообщением.

> Разреши отмену, только если до визита осталось хотя бы два часа. Если времени меньше, предложи позвонить в салон.

Если бот пока только в Quescha, откройте **«Настройки аккаунта» → «Экспорт / Импорт / Слияние»**, скачайте ZIP проекта и приложите его к сообщению. Агент сам внесёт изменения, проверит их и подготовит новый ZIP. Сохраните исходный архив как резервную копию.

## Как запустить бота в Quescha

Для нового бота выберите **«Настройки аккаунта» → «Импортировать»** и загрузите ZIP. Проект откроется в визуальном редакторе. Подключите нужные каналы и интеграции, затем проверьте диалог в мессенджере. Например, запишитесь на услугу и попробуйте отменить запись.

Для обновления работающего бота выберите **«Слияние»** и приложите изменённую выгрузку этого аккаунта. Укажите разделы, которые менял агент, и проверьте ID и связанные объекты в предпросмотре. Чтобы сохранить текущие данные, оставьте замену строк и значений выключенной. Для следующей правки скачайте свежий экспорт. Агент работает с файлами на вашем компьютере. Логин, пароль и токен Quescha ему не нужны.

## Установка по агентам

Агенту нужны Node.js 18 или новее, доступ к файлам и возможность запускать локальные команды. Если вы уже установили навык через чат, этот раздел можно пропустить.

Чтобы проверить установку, спросите агента «Установлен ли у тебя Quescha Bot Skill и готов ли он к работе?»

### Kimi Code

Пользовательский каталог: `~/.agents/skills/quescha-bot` (также поддерживается `~/.kimi-code/skills/quescha-bot`). Для одного проекта: `.agents/skills/quescha-bot`.

```bash
git clone https://github.com/quescha/quescha-bot-skill.git
mkdir -p ~/.agents/skills
cp -R quescha-bot-skill/skills/quescha-bot ~/.agents/skills/quescha-bot
```

Windows PowerShell:

```powershell
git clone https://github.com/quescha/quescha-bot-skill.git
New-Item -ItemType Directory -Force "$HOME\.agents\skills" | Out-Null
Copy-Item -Recurse -Force "quescha-bot-skill\skills\quescha-bot" "$HOME\.agents\skills\quescha-bot"
```

Вызов: `/skill:quescha-bot создай бота ...`. Автоматический вызов также разрешён по описанию skill. [Официальная документация Kimi Code](https://www.kimi.com/code/docs/en/kimi-code-cli/customization/skills.html).

### Claude Code

```bash
git clone https://github.com/quescha/quescha-bot-skill.git
mkdir -p ~/.claude/skills
cp -R quescha-bot-skill/skills/quescha-bot ~/.claude/skills/quescha-bot
```

Для проекта используйте `.claude/skills/quescha-bot`. Вызов: `/quescha-bot создай бота ...`. [Официальная документация Claude Code](https://docs.anthropic.com/en/docs/claude-code/skills).

### Codex

```bash
git clone https://github.com/quescha/quescha-bot-skill.git
mkdir -p ~/.agents/skills
cp -R quescha-bot-skill/skills/quescha-bot ~/.agents/skills/quescha-bot
```

Для проекта используйте `.agents/skills/quescha-bot`. В Codex выберите skill через `/skills` или упомяните `$quescha-bot` в prompt. [Официальная документация Codex](https://developers.openai.com/codex/skills/).

### Cursor

```bash
git clone https://github.com/quescha/quescha-bot-skill.git
mkdir -p ~/.cursor/skills
cp -R quescha-bot-skill/skills/quescha-bot ~/.cursor/skills/quescha-bot
```

Поддерживаются также `~/.agents/skills`, `.cursor/skills` и `.agents/skills`. В Agent chat введите `/` и выберите `quescha-bot`. [Официальная документация Cursor](https://cursor.com/docs/context/skills).

### DeepSeek Harness

Пользовательские каталоги: `~/.dsh/skills/quescha-bot` и `~/.agents/skills/quescha-bot`; проектные: `.dsh/skills/quescha-bot` и `.agents/skills/quescha-bot`.

```bash
git clone https://github.com/quescha/quescha-bot-skill.git
mkdir -p ~/.dsh/skills
cp -R quescha-bot-skill/skills/quescha-bot ~/.dsh/skills/quescha-bot
```

Выберите skill в каталоге `/` или попросите агента вызвать `quescha-bot`. [Официальное описание обнаружения skills в DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/skills.md).

### Другой Agent Skills-совместимый агент

Скопируйте папку `skills/quescha-bot` целиком в каталог навыков агента. Если навык не появился после установки, начните новую сессию или перезапустите агента.

## Как удалить skill

Удалите установленную папку `quescha-bot` и перезапустите агента. Рабочие папки, ZIP и проекты Quescha при этом не изменяются.

macOS / Linux:

```bash
rm -rf ~/.agents/skills/quescha-bot   # Kimi Code или Codex
rm -rf ~/.claude/skills/quescha-bot  # Claude Code
rm -rf ~/.cursor/skills/quescha-bot  # Cursor
rm -rf ~/.dsh/skills/quescha-bot     # DeepSeek Harness
```

Windows PowerShell:

```powershell
Remove-Item -Recurse -Force "$HOME\.agents\skills\quescha-bot"  # Kimi Code или Codex
Remove-Item -Recurse -Force "$HOME\.claude\skills\quescha-bot" # Claude Code
Remove-Item -Recurse -Force "$HOME\.cursor\skills\quescha-bot" # Cursor
Remove-Item -Recurse -Force "$HOME\.dsh\skills\quescha-bot"    # DeepSeek Harness
```

Выполняйте только команду для своего агента. Если установка была проектной, удалите `.agents/skills/quescha-bot`, `.claude/skills/quescha-bot`, `.cursor/skills/quescha-bot` или `.dsh/skills/quescha-bot` внутри проекта. Если Kimi Code использовал `~/.kimi-code/skills`, удалите `~/.kimi-code/skills/quescha-bot`. Каталог `~/.agents` может быть общим для нескольких агентов: его удаление отключит skill во всех них.

## Для разработчиков навыка

Как агент планирует работу, собирает ZIP и проверяет результат, описано в [инструкции агента](skills/quescha-bot/SKILL.md), [руководстве по проверкам](skills/quescha-bot/references/checks.md) и [списке типичных ошибок](skills/quescha-bot/references/traps.md). В комплекте есть [пример бота для записи](skills/quescha-bot/assets/examples/booking/).

Пользовательские сценарии и тесты выполняются с правами текущего пользователя. Проверяйте код из сторонних источников перед запуском.

### Формат

- [Схема и 18 полей](docs/export-format.md)
- [JSON Schema](schema/bot-export.schema.json)
- [Руководство генерации](skills/quescha-bot/references/generation-guide.md)

### Разработка и аудит

```bash
npm install
npm run check
```

После изменения файлов комплекта обновите манифест командой `node -e "require('./skills/quescha-bot/src/bundle').generate(require('./package.json').version)"` и повторите `npm run check`.

Перед публикацией аудит проверяет состав файлов, секреты, абсолютные пути и запрещённые серверные импорты. Не добавляйте в репозиторий реальные выгрузки клиентов, `.env`, архивы рабочих ботов или исходники платформы.
