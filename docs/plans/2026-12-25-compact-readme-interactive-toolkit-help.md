<!-- ralphex-base: 8e76f7aca19d164f289cc5fb7365f735df964318 -->

# Компактный README и интерактивная справка pi-toolkit
<!-- plan-slug: compact-readme-interactive-toolkit-help -->

## Goal

Сделать pi-toolkit понятным при первом знакомстве и удобным в ежедневной работе. Пользователь должен находить нужную команду по описанию задачи, не запоминая её название и не открывая GitHub.

Для этого сократить README, вынести подробную документацию в отдельные файлы и добавить интерактивную справку `/toolkit` с алиасом `/help`.

Весь пользовательский интерфейс и документация — на английском языке.

## Context

- Текущий `README.md` занимает 297 строк и совмещает презентацию пакета, справочник команд, инструкции по настройке, документацию Ralphex и технические ограничения. Некоторые команды описаны несколько раз.
- `extensions/toolkit.ts` уже регистрирует `/pi-toolkit-doctor`. Это естественная точка подключения справки без нового самостоятельного расширения.
- Пакет содержит независимо подключаемые расширения, четыре prompt templates и четыре skills. Пользователь может установить только часть ресурсов через настройки Pi.
- `pi.getCommands()` возвращает доступные команды расширений, промпты и навыки вместе с их фактическими именами, описаниями, типом и `sourceInfo`. В результат также входят ресурсы других пакетов.
- Pi предоставляет `ctx.ui.custom()` для интерактивного интерфейса и `ctx.ui.getEditorText()` / `ctx.ui.setEditorText()` для работы с редактором. В проекте уже применяются собственные TUI-компоненты в `extensions/btw/index.ts` и `extensions/ralphex/index.ts`.
- В установленной версии Pi нет встроенной команды `/help`. При конфликте одноимённых команд расширений Pi самостоятельно назначает им имена с числовыми суффиксами. Перехватывать чужие команды не требуется.
- `package.json` автоматически подключает `extensions/*.ts` и `extensions/*/index.ts`. Вспомогательные модули необходимо размещать вне этих шаблонов.
- npm-пакет сейчас не включает каталог `docs/`. Новая документация должна оставаться доступной как на GitHub, так и пользователям npm-пакета.
- Тесты `tests/package-selection.test.mjs`, `tests/duo.test.mjs`, `tests/simplify.test.mjs` и `tests/verify.test.mjs` проверяют содержимое текущего README. При переносе документации их необходимо адаптировать без потери полезных проверок.
- Проект использует Node.js 22.19+, встроенный `node:test`, `jiti` и `npm test`. Отдельных npm-команд для lint, build или typecheck нет.

## Scope

- Компактный англоязычный README ориентировочно на 50–70 строк.
- Подробная документация в тематических Markdown-файлах.
- Команды `/toolkit` и `/help` с одинаковым поведением.
- Локальная интерактивная палитра команд в Pi, включая Pi, запущенный в терминале Orca.
- Каталог команд с категориями, синтаксисом, описаниями, примерами и поисковыми синонимами.
- Поиск по названию команды, назначению и ключевым словам.
- Отображение только доступных ресурсов pi-toolkit.
- Просмотр подробностей и подстановка команды в редактор без автоматического выполнения.
- Адаптация существующих тестов документации и добавление проверок справки.

## Out of Scope

- Отдельное расширение, панель или приложение для Orca.
- Справочник всех встроенных команд Pi и сторонних пакетов.
- Изменение поведения существующих команд.
- Переименование или удаление существующих команд.
- Семантический поиск через LLM, embeddings, сетевые сервисы или внешние API.
- Автоматический запуск выбранной команды.
- История поиска, избранное, персональные рекомендации и отдельное хранилище настроек справки.
- Новые runtime-зависимости.

## Implementation Steps

### Task 1: Подготовить единый каталог команд и локальный поиск

**Files:**
- Create: `extensions/lib/toolkit-catalog.ts`
- Create: `tests/toolkit-catalog.test.mjs`
- Modify: `tests/package-selection.test.mjs`

- [x] Составить фактический перечень публичных команд из регистраций расширений, файлов `prompts/` и `skills/`, проверив поддерживаемые аргументы по существующим обработчикам.
- [x] Определить компактную структуру записи каталога: имя, тип ресурса, категория, краткое описание, полный синтаксис, примеры, поисковые синонимы и при необходимости существенные ограничения.
- [x] Заполнить каталог на английском языке для всех текущих пользовательских команд pi-toolkit, включая диагностику, аккаунты, статусы, Fleet и Ralphex.
- [x] Отличать команды расширений, prompt templates и навыки. Не выдавать внутренние инструменты вроде `backlog_choice` и `figma_get_screen_context` за slash-команды.
- [x] Сгруппировать команды по пользовательским задачам, а не по файловой структуре. Использовать понятные категории: `Everyday`, `Code & Quality`, `Git & Delivery`, `Planning & Review`, `Context & Recovery`, `Accounts & Usage`, `Tools & Diagnostics`.
- [x] Представить эквивалентные алиасы без дублирования одинаковых карточек. Сохранять возможность найти команду по любому доступному алиасу.
- [x] Реализовать построение доступного каталога на основе переданного результата `pi.getCommands()`. Проверять тип ресурса и принадлежность pi-toolkit через `sourceInfo`, учитывая установку из npm, Git и локального каталога.
- [x] Не показывать отключённые ресурсы, одноимённые команды сторонних расширений и несуществующие варианты вызова. Сохранять фактическое имя вызова, назначенное Pi при разрешении конфликтов.
- [x] Реализовать регистронезависимый локальный поиск с поддержкой запроса со слешем и без него, нескольких слов и совпадений по описанию, категории и синонимам.
- [x] Задать предсказуемое ранжирование: точное имя, начало имени, совпадение в имени, затем совпадения по назначению и ключевым словам. При одинаковой релевантности сохранять стабильный порядок.
- [x] Предусмотреть английские синонимы для типичных задач: `undo`, `restore`, `rollback`, `publish`, `push`, `review`, `schedule`, `remind`, `summarize`, `usage`, `quota`.
- [x] Проверить тестами полноту каталога относительно реальных регистраций пакета, отсутствие дубликатов, фильтрацию ресурсов, обработку алиасов, ранжирование и пустой результат.

### Task 2: Реализовать интерактивную палитру команд

**Files:**
- Create: `extensions/lib/toolkit-palette.ts`
- Create: `tests/toolkit-palette.test.mjs`

- [x] Реализовать TUI-компонент на существующем `@earendil-works/pi-tui`, используя принятые в проекте паттерны `ctx.ui.custom()`.
- [x] Сделать компактный интерфейс с полем поиска, группами команд, выделенной строкой, описанием выбранной команды и подсказками управления.
- [x] При открытии без запроса показывать наиболее полезные повседневные команды первыми, затем остальные категории. Не заполнять экран развёрнутыми описаниями всех команд одновременно.
- [x] Обновлять результаты непосредственно во время ввода, без отдельного подтверждения поиска.
- [x] Показывать для выделенной команды синтаксис, краткое назначение, один-два практических примера и существенные ограничения. Примеры не должны восприниматься как уже выполняемые действия.
- [x] Поддержать управление с клавиатуры: ввод и удаление текста, `↑` / `↓` для навигации, `Enter` для выбора, `Esc` для закрытия. Использовать переданный Pi менеджер клавиатурных привязок там, где он предоставляет соответствующие действия.
- [x] Реализовать прокрутку длинного списка, удержание выделенной строки в видимой области и корректное отображение в узком терминале без выхода за доступную ширину.
- [x] Использовать текущую тему Pi, читаемое выделение и корректное обрезание строк с учётом их экранной ширины. Не применять жёстко заданные ANSI-цвета.
- [x] Для пустого результата показывать `No matching commands` и возможность продолжить ввод или изменить запрос. `Enter` при отсутствии результата не должен возвращать команду.
- [x] Возвращать вызывающему обработчику выбранное имя команды либо признак отмены, не выполняя команду и не управляя редактором непосредственно из компонента.
- [x] Покрыть тестами навигацию, обновление фильтра, выбор, отмену, пустой результат, прокрутку и ограничение ширины.

Ориентир интерфейса:

```text
╭─ pi-toolkit ──────────────────────────────────────╮
│ Search commands...                                │
│                                                   │
│ Everyday                                          │
│ › /btw          Ask a side question                │
│   /later        Schedule a task                    │
│   /recap        Catch up on the current session    │
│                                                   │
│ Code & Quality                                    │
│   /simplify     Simplify changed code              │
│   /verify       Check application behavior         │
│                                                   │
│ /btw [question]                                   │
│ Ask without interrupting the main conversation.   │
│ Example: /btw explain this error                   │
│                                                   │
│ ↑↓ Navigate   Enter Insert   Esc Close            │
╰───────────────────────────────────────────────────╯
```

### Task 3: Подключить `/toolkit` и `/help` к Pi

**Files:**
- Modify: `extensions/toolkit.ts`
- Modify: `extensions/lib/toolkit-catalog.ts`
- Modify: `tests/toolkit-catalog.test.mjs`
- Modify: `tests/package-load.test.mjs`
- Modify: `tests/package-selection.test.mjs`
- Create: `tests/toolkit.test.mjs`

- [x] Зарегистрировать `/toolkit` и `/help` в существующем расширении `extensions/toolkit.ts` через один общий обработчик с понятными английскими описаниями для автодополнения Pi.
- [x] Сохранить существующий `/pi-toolkit-doctor` и его поведение без изменений.
- [x] Добавить справку и её алиас в каталог и проверки полноты регистраций.
- [x] Обрабатывать аргументы команды как начальный поисковый запрос: `/toolkit git`, `/help review`, `/toolkit rewind`, `/help /ship`.
- [x] При каждом открытии получать актуальный список ресурсов через `pi.getCommands()` и передавать отфильтрованный каталог в палитру. Не кэшировать список между сессиями и перезагрузками.
- [x] Для точного совпадения сразу выделять найденную команду и показывать её подробности, сохраняя возможность изменить запрос.
- [x] После выбора через `Enter` закрывать палитру и подставлять фактическое имя команды со слешем в редактор через `ctx.ui.setEditorText()`. Для команд с аргументами оставлять удобное место для дальнейшего ввода.
- [x] Не вставлять фиктивные аргументы, идентификаторы задач, флаги с побочными эффектами или полный демонстрационный пример вместо имени команды.
- [x] Не отправлять сообщение, не вызывать обработчик выбранной команды и не запускать модель. Проверять содержимое редактора через `ctx.ui.getEditorText()`, чтобы не затереть существующий черновик без явного согласия пользователя.
- [x] При отмене сохранять исходное состояние редактора.
- [x] Использовать `ctx.mode` и `ctx.hasUI` для определения доступности TUI. В RPC, print и JSON режимах не открывать неподдерживаемый интерактивный компонент; предоставлять краткий текстовый результат через доступный канал уведомлений, а при его отсутствии корректно завершаться без зависания.
- [x] Оставить разрешение конфликтов имён стандартному механизму Pi. Не перехватывать `/help` других расширений и не изменять пользовательские настройки.
- [x] Использовать существующий механизм `recordCommandUsage` для учёта открытия справки без сохранения поискового запроса и содержимого редактора.
- [x] Проверить тестами регистрацию обеих команд, общий обработчик, начальный поиск, подстановку без исполнения, отмену, защиту черновика, отсутствие TUI и независимую загрузку расширений.
- [x] Убедиться, что существующий пример минимальной конфигурации не получает новых команд автоматически.

### Task 4: Перестроить README и подробную документацию

**Files:**
- Modify: `README.md`
- Create: `docs/commands.md`
- Create: `docs/ralphex.md`
- Create: `docs/configuration.md`
- Modify: `package.json`
- Modify: `tests/package-selection.test.mjs`
- Modify: `tests/duo.test.mjs`
- Modify: `tests/simplify.test.mjs`
- Modify: `tests/verify.test.mjs`

- [x] Переписать README как короткую англоязычную страницу знакомства с продуктом, ориентируясь на 50–70 строк без искусственного уплотнения текста.
- [x] Начать с краткого объяснения назначения pi-toolkit и практической пользы пакета, а не перечисления внутренних модулей.
- [x] Оставить установку через npm, альтернативную установку из Git, минимальные требования, `/reload` и краткое предупреждение о доверии к устанавливаемому коду.
- [x] Разместить `/toolkit` и `/help` сразу после установки как основной способ знакомства с возможностями пакета. Показать несколько примеров поиска по задаче.
- [x] Оставить одну компактную таблицу наиболее полезных команд с короткими объяснениями, без повторного полного справочника и перечисления всех флагов.
- [x] Добавить заметные ссылки на справочник команд, Ralphex, настройку, инструкции для разработчиков и безопасность.
- [x] Перенести в `docs/commands.md` подробности повседневных команд, промптов, навыков, доставки, аналитики, восстановления, диагностики и остальных пользовательских возможностей. Описать управление палитрой и поведение алиаса при конфликтах.
- [x] Перенести в `docs/ralphex.md` настройку моделей, создание планов, выполнение, автономный режим, Claude review, возобновление работы и опциональный CDT-релиз.
- [x] Перенести в `docs/configuration.md` выборочное подключение модулей, аккаунты Codex, переменные окружения, интеграции, обновление, удаление и связанные ограничения. Явно указать подключение `+extensions/toolkit.ts` для пользователей минимальной конфигурации.
- [x] Сохранить существенные предупреждения о побочных эффектах, безопасности, хранении данных и внешних зависимостях. Удалять только дублирование, а не важные сведения.
- [x] Исправить относительные ссылки после переноса разделов. Проверить доступность документации из GitHub и опубликованного npm-пакета, используя подходящие для этих контекстов ссылки.
- [x] Добавить в `package.json` в список `files` только три новых публичных документа, не включая `docs/plans/`, внутренние планы и прочие служебные документы.
- [x] Перенести существующие проверки подробного синтаксиса, групп возможностей, промптов, навыков и путей расширений на соответствующие файлы документации. Сохранить проверку отсутствия удалённых возможностей и несуществующих точек входа.
- [x] Добавить проверки английского языка публичной документации, наличия `/toolkit` и `/help` в README, существования целевых файлов и корректности основных внутренних ссылок.
- [x] Убедиться, что справочник согласован с фактическим каталогом команд и не содержит неподдерживаемых вариантов вызова.

Предлагаемая структура README:

```markdown
# pi-toolkit

Short product description.

## Install

Installation and requirements.

## Find a command

/toolkit
/help
/help review
/toolkit git

## Everyday commands

A short table of common workflows.

## Documentation

- Command reference
- Ralphex workflows
- Configuration
- Contributing
- Security
```

## Validation

### Автоматические проверки

После каждой задачи запускать относящиеся к ней проверки, используя существующий `node:test`.

Каталог и палитра:

```bash
node --test tests/toolkit-catalog.test.mjs
node --test tests/toolkit-palette.test.mjs
```

Регистрация и интеграция с Pi:

```bash
node --test tests/toolkit.test.mjs \
  tests/package-load.test.mjs \
  tests/package-selection.test.mjs
```

Документация и существующие контракты:

```bash
node --test tests/package-selection.test.mjs \
  tests/duo.test.mjs \
  tests/simplify.test.mjs \
  tests/verify.test.mjs
```

Полная проверка проекта:

```bash
npm test
```

Проверка состава npm-пакета без создания архива:

```bash
npm pack --dry-run --json
```

Убедиться, что в состав пакета входят новые модули справки и три публичных документа, но не внутренние планы.

Дополнительно проверить размер README и отсутствие ошибок форматирования изменений:

```bash
wc -l README.md
git diff --check
```

### Ручная проверка в Pi

В интерактивной сессии Pi с подключённой локальной версией пакета проверить:

| Сценарий | Ожидаемый результат |
| --- | --- |
| `/toolkit` | Открывается сгруппированная палитра |
| `/help` | Открывается та же палитра |
| `/help git` | Доступны связанные с Git команды |
| `/toolkit rewind` | Сразу выделен `/rewind`, показаны синтаксис и примеры |
| Поиск `undo` | Находится `/rewind` |
| Поиск `publish` | Находится `/ship` |
| Поиск `remind` | Находится `/later` |
| Поиск `review` | Находятся подходящие команды ревью |
| Несуществующий запрос | Показано пустое состояние, интерфейс остаётся управляемым |
| `Enter` на `/ship` | Команда подставлена в редактор, отправка не начинается |
| `Enter` на `/commit` | Коммит не создаётся |
| `Esc` | Справка закрывается без изменения редактора |
| Непустой черновик | Исходный текст не теряется |
| Узкий терминал | Интерфейс остаётся читаемым, строки не выходят за границы |
| Светлая и тёмная темы | Выделение и подсказки читаемы |
| Выборочная загрузка модулей | Отключённые команды отсутствуют |
| Стороннее расширение с `/help` | Pi разрешает конфликт штатно, `/toolkit` остаётся доступной |
| Повторное открытие после `/reload` | Отображается актуальный набор ресурсов |

Дополнительно открыть справку в Pi, запущенном в терминале Orca, и проверить ввод, навигацию, отмену и подстановку команды.

Проверить, что открытие справки и поиск не инициируют запросы к модели, сетевые обращения или выполнение выбранных действий.

### Проверка документации

- Проверить визуальное отображение README и таблиц в Markdown.
- Убедиться, что установка и обе команды справки видны в начале страницы.
- Перейти по ссылкам на каждый новый документ и проверить обратные ссылки.
- Сопоставить примеры команд с фактическими обработчиками.
- Убедиться, что подробная документация Ralphex и настройки аккаунтов сохранилась после сокращения README.

## Acceptance Criteria

- README сокращён примерно с 297 до 50–70 строк и больше не дублирует полный справочник.
- Пользователь узнаёт о `/toolkit` и `/help` сразу после инструкции по установке.
- Обе команды открывают одну англоязычную интерактивную справку.
- Команду можно найти по её назначению, не зная точного имени.
- Справка показывает актуальные команды подключённых модулей pi-toolkit, их синтаксис и практические примеры.
- Выбор команды только подставляет её в редактор и не выполняет действие.
- Справка работает локально, без модели, сетевых запросов и новых зависимостей.
- Интерфейс работает в обычном терминале Pi и в терминале Orca.
- Подробная документация сохранена в тематических файлах и доступна пользователям GitHub и npm.
- Существующие команды и выборочная конфигурация пакета сохраняют совместимость.
- Все применимые автоматические проверки проходят успешно.

## Execution Notes

### Task 2

- Implemented `extensions/lib/toolkit-palette.ts`: a `ToolkitPalette` TUI component built on `@earendil-works/pi-tui` (`Input` for the search field, theme `fg` colors only, `truncateToWidth`/`visibleWidth`/`wrapTextWithAnsi` for width-safe rendering), following the existing `ctx.ui.custom()` patterns from `extensions/btw/overlay.ts` and the Ralphex model picker. Navigation uses the Pi-provided `KeybindingsManager` (`tui.select.up/down/pageUp/pageDown/confirm/cancel`). A `showToolkitPalette(ctx, commands, initialQuery?)` helper resolves with `{ command }` or `null` (cancel) and leaves editor handling to the Task 3 handler.
- Group headers render only for categories visible in the scroll window, so the default view shows Everyday commands first without listing every command's details at once.
- Added `tests/toolkit-palette.test.mjs` (12 tests) covering default ordering and grouping, arrow/page navigation with wrapping and highlight, live filtering on each keystroke, Enter selection, Esc cancellation, empty-result state (Enter selects nothing, typing still works), scrolling with the selection kept visible, width limits at 200/80/64/40/30 columns, initial-query preselection, example/notes display, single-fire callbacks, and the `showToolkitPalette` wiring with a fake `ctx.ui.custom`.
- Validation: `node --test tests/toolkit-palette.test.mjs` (12 pass), `node --test tests/toolkit-catalog.test.mjs` (16 pass), `npm test` (265 pass, 0 fail; confirms the new `extensions/lib/` module is not picked up as an extension entry point), `git diff --check` clean. No project formatter or typecheck command exists.
- Limitation: the manual Pi checks (interactive TUI session, Orca terminal, light/dark themes, real `/reload` flow) require an interactive Pi session and could not run in this worker; they are covered by the plan's manual checklist for a human session and remain unverified here.

### Task 3

- Registered `/toolkit` and `/help` in `extensions/toolkit.ts` through one shared handler (`openToolkitHelp`), keeping `/pi-toolkit-doctor` byte-identical. The handler records `recordCommandUsage(ctx, "toolkit")` first, rebuilds the catalog from `pi.getCommands()` on every opening, guards the palette with `ctx.mode === "tui" && ctx.hasUI`, and outside TUI reports a compact command list via `ctx.ui.notify` (or exits silently when no channel exists).
- On selection the handler inserts only `/<actual invocation name>` plus one trailing space when the entry syntax documents arguments; an existing editor draft is replaced only after `ctx.ui.confirm("pi-toolkit", "Replace the current draft with …?")` returns true. Esc/cancel never touches the editor; nothing is sent to the model and no command handler is invoked.
- Added a `toolkit` catalog card (category `Tools & Diagnostics`) with the `help` alias, so searching `help` or `/help` finds the card without duplicating it; updated `tests/toolkit-catalog.test.mjs`, the `tests/package-load.test.mjs` expected-command list, and `tests/package-selection.test.mjs` (catalog completeness now also asserts the minimal-config example does not gain `/toolkit`, `/help`, or the doctor).
- Added `tests/toolkit.test.mjs` (11 tests): shared registration with English descriptions, per-opening `pi.getCommands()` with foreign-resource filtering, initial-query preselection (`rewind`, `/ship`), insertion without execution (`/rewind ` vs `/commit`), conflict-suffix name insertion (`/btw:2 `), Esc draft preservation, consent-gated draft replacement, print/rpc/json fallbacks with and without a notification channel, empty-catalog warning, and a usage-event check proving the query and editor draft are never stored. The file loads `extensions/toolkit.ts` standalone, covering independent extension loading.
- Name conflicts are left entirely to Pi: both commands are plain `registerCommand` calls, and the catalog's existing conflict-suffix handling keeps cards callable under whatever invocation name Pi assigns.
- Validation: `node --test tests/toolkit.test.mjs tests/package-load.test.mjs tests/package-selection.test.mjs` (28 pass), `node --test tests/toolkit-catalog.test.mjs tests/toolkit-palette.test.mjs` (29 pass), `npm test` (277 pass, 0 fail), `git diff --check` clean, and `npm pack --dry-run` confirms `extensions/lib/toolkit-catalog.ts`, `extensions/lib/toolkit-palette.ts`, and `extensions/toolkit.ts` ship in the package (the three public docs belong to Task 4). No project formatter exists.
- Limitation: interactive Pi scenarios (real TUI session, Orca terminal, themes, `/reload`, third-party `/help` conflict resolution) still require a human manual session per the plan's checklist and remain unverified in this worker.

### Task 4

- Rewrote `README.md` as a 52-line English product page: purpose-first intro (including the separate Flutter/tax repos), npm + Git install with requirements, trust warning, and `/reload`; `/toolkit` + `/help` with task-based search examples immediately after Install; one compact 12-row everyday-commands table; and a Documentation list linking the command reference, Ralphex workflows, configuration, contributing, and security.
- Created `docs/commands.md` (capability groups, per-command details including palette controls, conflict-suffix alias behavior, non-TUI fallback, draft protection, and usage-event privacy), `docs/ralphex.md` (model setup, planning, execution, autonomous mode, Claude review, resume-after-failure, CDT release), and `docs/configuration.md` (selective loading with an explicit `+extensions/toolkit.ts` row for minimal setups, env variables, Codex accounts, integrations, update/uninstall). All essential side-effect, security, storage, and external-dependency warnings were carried over; only duplicated text was dropped.
- README doc links use absolute GitHub blob URLs so they resolve on both GitHub and npmjs.com; the three docs use relative links valid on GitHub and in the npm package files.
- `package.json` `files` now lists exactly `docs/commands.md`, `docs/ralphex.md`, `docs/configuration.md`; `docs/plans/` stays out of the package. Also fixed the moved-anchor link in `SECURITY.md` (selection guide now points to `docs/configuration.md#load-only-the-modules-you-need`) — a small necessary dependency of moving that section, recorded here per the task rules.
- Adapted `tests/package-selection.test.mjs` (CDT/limits assertions now target `docs/commands.md`; new tests: English-only public docs, README advertises `/toolkit` and `/help`, link targets exist locally and in the repo, only real entry points are documented, exact npm `files` doc list, and a catalog-consistency check asserting every `toolkitCatalog` syntax appears verbatim and no unsupported `/command` is mentioned — numeric conflict suffixes and the Pi built-ins `/reload` `/compact` are allowed), `tests/duo.test.mjs` (capability groups, prompt sections, removed-capability guards now on `docs/commands.md` + `docs/ralphex.md`, light README advertisement checks), `tests/simplify.test.mjs` and `tests/verify.test.mjs` (syntax/skill/result checks now on `docs/commands.md`).
- Verified Ralphex/rewind/ship/later syntaxes against the actual extension handlers before documenting them; the reference quotes the catalog syntax strings verbatim.
- Validation: `node --test tests/package-selection.test.mjs tests/duo.test.mjs tests/simplify.test.mjs tests/verify.test.mjs` (20 pass), `npm test` (281 pass, 0 fail), `npm pack --dry-run` shows exactly the three public docs and no `plans` paths, `wc -l README.md` = 52, `git diff --check` clean. No project formatter exists; the markdown was hand-checked for table/heading structure.
- Limitation: rendering checks in real GitHub/npm UIs and the interactive-Pi manual checklist remain unverified in this worker; automated link/syntax tests cover the structure instead.
