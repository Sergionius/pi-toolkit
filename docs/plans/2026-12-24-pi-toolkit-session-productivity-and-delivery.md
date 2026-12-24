<!-- ralphex-base: a0b0dc61db0b79a2071cc2b631c860c435986fc1 -->

# Расширение pi-toolkit: управление сессиями, качеством кода и доставкой изменений

<!-- plan-slug: pi-toolkit-session-productivity-and-delivery -->

## Goal

Добавить в pi-toolkit десять пользовательских возможностей, адаптированных из Claude Code под существующую архитектуру Pi:

- `/btw` — независимые побочные вопросы.
- `/recap` — краткое восстановление контекста работы.
- `/later` — интерактивное управление отложенными задачами.
- `/simplify` — упрощение изменённого кода.
- `/verify` — проверка фактического поведения реализации.
- `/context` — визуализация использования контекста.
- `/focus` — компактный режим работы.
- `/ship` — единое управление доставкой изменений через Git и CDT.
- `/insights` — локальная аналитика использования Pi.
- `/rewind` — безопасное восстановление состояния файлов и диалога.

Все возможности должны работать независимо, не требовать модификации ядра Pi и сохранять совместимость с существующими командами toolkit.

## Context

### Архитектура проекта

- `package.json` автоматически подключает расширения из `extensions/*.ts` и `extensions/*/index.ts`, шаблоны из `prompts/` и skills из `skills/`.
- `extensions/lib/` содержит общие реализации, которые не регистрируются как самостоятельные расширения.
- Расширения можно выборочно подключать через настройки Pi.
- `tests/package-load.test.mjs` проверяет загрузку расширений и регистрацию команд.
- `tests/package-selection.test.mjs` проверяет список entry points, выборочную загрузку и англоязычную документацию.
- `CONTRIBUTING.md` требует независимости расширений, изолированных тестов и отсутствия реальных внешних действий при тестировании.
- Проект использует Node.js 22.19+, встроенный `node:test`, `jiti` и Bash-тесты. Отдельных npm-команд для сборки, lint и typecheck нет.

### Существующие реализации

- `extensions/later.ts` уже содержит `LaterScheduler`, парсинг относительного и абсолютного времени, отмену по ID, отмену всех задач и ожидание свободного агента.
- `extensions/commit.ts` экспортирует `commitAllChanges()`, проверяет состояние Git, использует `PI_COMMIT_MODEL` и создаёт локальный Conventional Commit без отправки изменений.
- `extensions/ralphex/cdt.ts` экспортирует `runCdtRelease()`, `ReleaseRequest` и `CdtReleaseResult`. Реализованы проверка конфигурации, inspection, plan, preflight, запрет production, передача ID задач, запуск через `cdt agent-release` и ожидание результата.
- `extensions/ralphex/process.ts` содержит существующий механизм запуска внешних процессов.
- `extensions/pi-fleet.ts` и `extensions/lib/fleet-core.ts` реализуют координацию параллельных сессий и владение файлами.
- `prompts/duo.md` и `prompts/discuss.md` задают существующие соглашения для пользовательских prompt templates.
- Проектная feedback-memory находится в `.pi/feedback-memory/memory.json` и обслуживается отдельным пакетом.

### Возможности и ограничения Pi

В установленном API Pi доступны:

- `ctx.modelRegistry.complete()` для независимых запросов к модели.
- `ctx.sessionManager.getBranch()`, `getEntries()`, `getLeafId()` и `buildContextEntries()` для работы с историей.
- `buildSessionContext()` и `convertToLlm()` для подготовки модельного контекста.
- `ctx.getContextUsage()` для получения оценки общего использования контекста.
- `ctx.ui.custom()`, `setWidget()`, `setStatus()`, `getToolsExpanded()`, `setToolsExpanded()` и `setWorkingVisible()` для управления интерфейсом.
- `ctx.navigateTree()` для навигации по истории сессии.
- `SessionManager.list()` и `SessionManager.listAll()` для обнаружения сохранённых сессий.
- События жизненного цикла агента, сообщений и инструментов.

Публичный API не гарантирует произвольную замену стандартного отображения всех сообщений и перехват выполнения абсолютно всех slash-команд. Реализация должна учитывать эти ограничения и не выдавать оценочные данные за точные.

### Git и CDT

Рабочие проекты используют GitHub и несколько собственных GitLab-серверов. Доставка должна работать без GitHub CLI, GitLab CLI и REST API.

Конфигурации `cdt.yaml` различаются между проектами. Некоторые тестовые пайплайны изменяют номер сборки, создают коммиты и выполняют собственные Git-операции. Порядок действий `/ship` нельзя определять исключительно по названию пайплайна.

## Scope

Реализация состоит из пяти функциональных этапов:

| Этап | Возможности |
|---|---|
| 1. Повседневная работа | `/btw`, `/recap`, `/later` |
| 2. Качество реализации | `/simplify`, `/verify` |
| 3. Управление сессией | `/context`, `/focus` |
| 4. Доставка и аналитика | `/ship`, `/insights` |
| 5. Восстановление состояния | `/rewind` |

Общие требования:

- Независимая выборочная загрузка каждого расширения.
- Переиспользование существующих механизмов вместо дублирования.
- Отсутствие обязательных внешних сервисов и новых платных зависимостей.
- Отсутствие фоновых LLM-запросов без явного включения пользователем.
- Корректная обработка отмены, ошибок, перезагрузки и смены сессии.
- Англоязычная публичная документация в соответствии с соглашениями проекта.
- Пользовательские ответы моделей на языке текущего диалога.
- Изолированные автоматические проверки без реальных учётных данных и внешних побочных эффектов.

## Out of Scope

- Изменение исходного кода или создание форка Pi.
- Воспроизведение внутренних реализаций Claude Code.
- Обязательное использование Claude, Codex или конкретного провайдера моделей.
- Реализация `/loop`, `/goal`, `/batch`, `/steward` и других невыбранных команд.
- Автоматическое создание PR/MR через CLI или REST API.
- Автоматическое объединение веток, force push и управление удалёнными ветками.
- Production-релизы через `/ship`.
- Облачное хранение аналитики и истории.
- Восстановление произвольного состояния операционной системы, внешних сервисов, баз данных и результатов выполненных команд через `/rewind`.
- Изменение поведения существующих `/commit` и Ralphex-сценариев за пределами необходимого извлечения общих функций.

## Implementation Steps

### Task 1: Подготовить общий механизм независимых запросов к модели

**Files:**
- Create: `extensions/lib/session-context.ts`
- Create: `extensions/lib/side-request.ts`
- Create: `tests/session-context.test.mjs`
- Create: `tests/side-request.test.mjs`

- [x] Реализовать получение снимка активного контекста сессии через публичные интерфейсы SessionManager.
- [x] Использовать разрешённую текущую ветку истории с учётом compaction и контекстных изменений, не отправляя модели всю необработанную JSONL-историю.
- [x] Корректно обрабатывать незавершённые вызовы инструментов и сообщения активного ответа, исключая некорректные пары вызовов и результатов.
- [x] Подготовить независимый вызов `ctx.modelRegistry.complete()` с отдельным системным заданием, идентификатором запроса и сигналом отмены.
- [x] Не передавать инструменты в независимый запрос и не вызывать основной цикл агента.
- [x] Использовать текущую модель по умолчанию и поддержать явный выбор `provider/model` для конкретного потребителя.
- [x] При недоступной явно выбранной модели возвращать понятную ошибку без незаметного переключения на другую.
- [x] Ограничивать входной контекст доступным окном модели, сохраняя актуальные сообщения и компактные сводки; явно отмечать неполный контекст.
- [x] Не изменять историю, состояние основной модели, очередь сообщений и настройки текущей сессии.
- [x] Обеспечить изоляцию отмены независимого запроса от выполняющегося основного запроса.
- [x] Проверить получение контекста после compaction, смену ветки, отмену, отсутствие модели, ошибки провайдера и отсутствие записи в основной диалог.

## Execution Notes

- Task 2 добавляет `extensions/btw/index.ts` и `extensions/btw/overlay.ts`: `/btw` использует `completeSideRequest()` напрямую, хранит ограниченную in-memory историю, поддерживает follow-up, отмену, навигацию и перенос в редактор.
- Overlay построен на публичном `ctx.ui.custom()` и `pi-tui` `ScrollView`/`Text`; Esc закрывает только окно, а Ctrl+C отменяет независимый запрос.
- Проверено `node --test tests/btw.test.mjs tests/package-load.test.mjs tests/package-selection.test.mjs` и `npm test` (173 теста и wrapper-проверка прошли).

- Реализованы `extensions/lib/session-context.ts` и `extensions/lib/side-request.ts` через публичные API Pi: `SessionManager`, `buildSessionContext`, `convertToLlm` и `ctx.modelRegistry.complete()`.
- Снимок следует активной ветке и compaction-aware контексту, фильтрует незавершённые tool-пары, ограничивает историю по окну модели и явно помечает неполный контекст.
- Независимый вызов передаёт только отдельный system prompt и сообщения, не пишет в SessionManager и принимает отдельный AbortSignal; явная недоступная модель завершается ошибкой без fallback.
- Проверено `node --test tests/session-context.test.mjs tests/side-request.test.mjs` и `npm test` (170 тестов и wrapper-проверка прошли).
- Task 3 добавляет `/recap` через `completeSideRequest()`, отдельный UI notification, context-state cache, refresh/auto controls, and opt-in resume recap after a 30-minute gap; `PI_RECAP_MODEL` selects an explicit side-request model.
- Проверено `node --test tests/recap.test.mjs tests/package-load.test.mjs tests/package-selection.test.mjs`, повседневная группа тестов и `npm test` (177 tests and wrapper check passed).
- Task 4 сохранил CLI-синтаксис `/later`, добавил меню через публичные `select`/`input`/`editor`/`confirm`, атомарные `runNow` и обновление задач с сохранением ID, а также интерактивный выбор для `/later cancel`.
- Проверено `node --test tests/later.test.mjs tests/later-idle.test.mjs`, `node --test tests/package-load.test.mjs tests/package-selection.test.mjs` и `npm test` (180 tests and wrapper check passed).
- Task 5 validation found that `tests/package-load.test.mjs` hard-coded the pre-Task-5 prompt list; updated that in-scope fixture to include the required `simplify.md` prompt.
- Task 5 added the `/simplify` prompt and `simplify` skill with scoped normal and read-only check workflows, plus focused coverage in `tests/simplify.test.mjs` and README documentation. Verified with `node --test tests/simplify.test.mjs tests/duo.test.mjs`, `node --test tests/package-load.test.mjs tests/package-selection.test.mjs`, and `npm test` (185 tests and wrapper check passed).
- Task 6 added the `/verify` prompt and skill. The skill infers scope from task changes and optional scenarios, selects safe project-specific behavioral checks, distinguishes observed evidence from assumptions, reports `PASS`/`FAIL`/`BLOCKED`/`NOT RUN`, avoids irreversible actions and automatic fixes, and cleans up temporary verification processes. Verified with `node --test tests/simplify.test.mjs tests/verify.test.mjs tests/duo.test.mjs` (10 tests passed).
- Task 7 added local `/context` using `ctx.getContextUsage()` and the Task 1 compaction-aware snapshot. The visualization labels its distribution as approximate, omits tool-result contents, and never calls a model or `/compact`. Entry-point checks and README were updated; the package-load fixture was also synchronized with the previously added `verify.md`.
- Verified with `node --test tests/context.test.mjs tests/package-load.test.mjs tests/package-selection.test.mjs` and `npm test` (191 tests and the wrapper check passed).

### Task 2: Реализовать `/btw` с независимым диалогом поверх текущей сессии

**Files:**
- Create: `extensions/btw/index.ts`
- Create: `extensions/btw/overlay.ts`
- Create: `tests/btw.test.mjs`
- Modify: `tests/package-load.test.mjs`
- Modify: `tests/package-selection.test.mjs`
- Modify: `README.md`

- [x] Зарегистрировать `/btw [question]` как самостоятельное расширение.
- [x] Использовать общий механизм независимых запросов без `waitForIdle()` и без постановки вопроса в очередь основного агента.
- [x] Создать адаптивный TUI overlay через `ctx.ui.custom()` с отображением вопроса, состояния запроса, ответа и подсказок управления.
- [x] Поддержать прокрутку длинного ответа, корректную обработку переноса строк и изменение размеров терминала.
- [x] Реализовать закрытие окна через Esc без прерывания основной задачи.
- [x] Поддержать отдельную явную отмену выполняющегося побочного запроса.
- [x] Реализовать уточняющие вопросы внутри побочного диалога с сохранением его контекста.
- [x] Хранить последние 20 побочных диалогов в памяти текущей сессии с ограничением общего объёма.
- [x] Поддержать повторное открытие через `/btw` без аргументов и навигацию между предыдущими диалогами.
- [x] Если история пуста, открывать ввод нового вопроса.
- [x] Добавить явное действие переноса выбранного диалога в редактор основной сессии, не отправляя его автоматически и не затирая существующий черновик.
- [x] Поддержать необязательную переменную `PI_BTW_MODEL` для выбора отдельной модели.
- [x] Очищать историю и отменять незавершённые побочные запросы при смене сессии и выгрузке расширения.
- [x] Проверить изоляцию истории, ограничение количества диалогов, уточняющие вопросы, отмену и отсутствие влияния на основной запрос.
- [x] Добавить новый entry point и команду в проверки пакета и описать использование в README.

### Task 3: Реализовать `/recap` и опциональное автоматическое восстановление контекста

**Files:**
- Create: `extensions/recap.ts`
- Create: `tests/recap.test.mjs`
- Modify: `tests/package-load.test.mjs`
- Modify: `tests/package-selection.test.mjs`
- Modify: `README.md`

- [x] Зарегистрировать команду `/recap`, используя механизм независимых запросов из Task 1.
- [x] Формировать краткую сводку из текущей ветки разговора: задача, выполненная работа, оставшиеся действия и известные блокеры.
- [x] Не выдумывать результаты, причины ошибок и выполненные проверки при недостатке информации.
- [x] Показывать сводку отдельно от основной истории, без добавления пользовательских или модельных сообщений.
- [x] Кешировать результат по идентификатору сессии и актуальному состоянию контекста, исключая повторный запрос при неизменившейся истории.
- [x] Реализовать `/recap refresh` для принудительного обновления.
- [x] Поддержать `/recap auto on`, `/recap auto off` и `/recap status`.
- [x] По умолчанию оставить автоматическую генерацию выключенной.
- [x] Для включённого режима использовать обнаруживаемые через публичный API события возобновления сессии и пользовательской активности после перерыва не менее 30 минут.
- [x] Не считать отсутствие сообщений доказательством потери фокуса терминала и не запускать отдельные фоновые таймеры генерации.
- [x] Не блокировать отправку нового пользовательского сообщения автоматической сводкой.
- [x] Поддержать необязательную переменную `PI_RECAP_MODEL`.
- [x] Проверить повторное использование кеша, его инвалидирование, пустую историю, смену сессии и отсутствие автоматических запросов по умолчанию.
- [x] Обновить проверки регистрации и документацию.

### Task 4: Добавить интерактивное управление `/later`

**Files:**
- Modify: `extensions/later.ts`
- Modify: `tests/later.test.mjs`
- Modify: `tests/later-idle.test.mjs`
- Modify: `README.md`

- [x] Сохранить существующий синтаксис относительного времени, абсолютного времени, `/later list`, `/later cancel <id>` и `/later cancel all`.
- [x] При вызове `/later` без аргументов открывать интерактивное меню вместо вывода только справки.
- [x] Показывать ID, запланированное время, оставшееся время, состояние ожидания свободного агента и краткое содержание каждой задачи.
- [x] Добавить действия создания задачи, выполнения сейчас, изменения времени, редактирования содержимого и отмены.
- [x] Поддержать `/later cancel` без ID с интерактивным выбором задачи.
- [x] Добавить подтверждение массовой отмены из интерактивного меню, не ломая существующий явный синтаксис.
- [x] При изменении задачи по возможности сохранять её ID и создавать новый таймер только после успешной валидации.
- [x] Исключить повторное выполнение задачи при одновременном срабатывании таймера и действия пользователя в меню.
- [x] Для действия выполнения сейчас сохранить существующие ограничения доставки сообщений занятому агенту.
- [x] Проверять актуальность выбранного ID перед выполнением действия, если задача могла завершиться во время открытого меню.
- [x] Добавлять в подтверждение создания задачи готовую подсказку `/later cancel <id>`.
- [x] Сохранить статус ближайшей задачи, очистку при смене сессии и in-memory характер расписания.
- [x] Обеспечить полезную текстовую справку, когда интерактивный интерфейс недоступен.
- [x] Расширить существующие тесты сценариями редактирования, отмены, закрытия меню, истечения таймера и ожидания свободного агента.

### Task 5: Добавить `/simplify` для упрощения изменённого кода

**Files:**
- Create: `prompts/simplify.md`
- Create: `skills/simplify/SKILL.md`
- Create: `tests/simplify.test.mjs`
- Modify: `tests/package-load.test.mjs`
- Modify: `README.md`

- [x] Создать короткий пользовательский prompt template, передающий аргументы специализированному skill без дублирования всех его инструкций.
- [x] Поддержать `/simplify`, `/simplify <path>` и `/simplify --check [path]`.
- [x] По умолчанию ограничить анализ текущими изменениями, включая staged, unstaged и относящиеся к задаче новые файлы.
- [x] При явном пути ограничивать работу указанной областью и необходимыми связанными контрактами.
- [x] Проверять повторное использование существующего кода, избыточные абстракции, сложность, лишние вычисления, мёртвый код и соответствие соглашениям проекта.
- [x] Не переписывать корректную реализацию только ради стилистических предпочтений.
- [x] Сохранять внешнее поведение, пользовательские изменения и публичные контракты.
- [x] В обычном режиме исправлять только подтверждённые проблемы и запускать подходящие существующие проверки.
- [x] В режиме `--check` ограничиваться отчётом без правок файлов и других изменяющих действий.
- [x] При отсутствии подходящих изменений завершать работу без искусственного расширения области.
- [x] Формировать краткий итог: что упрощено, что оставлено без изменения и какие проверки выполнены.
- [x] Не требовать Orca, Claude Code или дополнительных агентов.
- [x] Проверить наличие шаблона, skill, передачу аргументов, ограничения режима `--check` и включение в пакет.

### Task 6: Добавить `/verify` для проверки реального поведения приложения

**Files:**
- Create: `prompts/verify.md`
- Create: `skills/verify/SKILL.md`
- Create: `tests/verify.test.mjs`
- Modify: `README.md`

- [x] Реализовать `/verify` и `/verify <scenario>` через prompt template и специализированный skill.
- [x] Определять проверяемое изменение из текущей задачи, Git diff и явно переданного сценария.
- [x] Определять тип проекта по его файлам, командам запуска, документации и доступным инструментам.
- [x] Для Flutter предусмотреть запуск на доступном тестовом устройстве или эмуляторе и проверку пользовательского сценария.
- [x] Для веб-проектов использовать доступные браузерные средства, включая Orca Browser при наличии соответствующего окружения.
- [x] Для нативных приложений использовать доступные программные интерфейсы и GUI-инструменты, когда без них невозможно подтвердить поведение.
- [x] Для backend проверять наблюдаемое поведение через безопасную локальную или тестовую среду.
- [x] Для CLI проверять код завершения, вывод и ожидаемые побочные эффекты в изолированном окружении.
- [x] Для Pi-расширений предусмотреть проверку команды в изолированной сессии без доступа к реальным пользовательским секретам.
- [x] Не считать успешную компиляцию, статический анализ или прохождение unit-тестов достаточным подтверждением пользовательского сценария.
- [x] Разделять результаты на `PASS`, `FAIL`, `BLOCKED` и `NOT RUN` с конкретными наблюдениями.
- [x] Не выполнять production-действия, реальные платежи, отправку пользовательских данных или иные необратимые операции без отдельного разрешения.
- [x] Не исправлять найденные дефекты автоматически в рамках `/verify`.
- [x] Предусмотреть завершение запущенных для проверки временных процессов и сохранение пользовательского окружения.
- [x] Проверить структуру шаблона, содержимое skill, обработку отсутствующих инструментов и обязательное различение наблюдаемого результата и предположения.

### Task 7: Реализовать `/context` с визуализацией потребления контекста

**Files:**
- Create: `extensions/context/index.ts`
- Create: `extensions/context/usage.ts`
- Create: `tests/context.test.mjs`
- Modify: `tests/package-load.test.mjs`
- Modify: `tests/package-selection.test.mjs`
- Modify: `README.md`

- [x] Зарегистрировать `/context` как локальную команду без обращения к модели.
- [x] Получать общий размер окна, оценку использованных токенов и процент заполнения через `ctx.getContextUsage()`.
- [x] Обрабатывать отсутствующие данные и `null` после compaction без отображения ложного нулевого потребления.
- [x] Использовать общий механизм получения актуального контекста из Task 1.
- [x] Рассчитывать приблизительный вклад системного промпта, описаний инструментов, пользовательских сообщений, ответов модели и результатов инструментов.
- [x] Показывать вклад skills отдельно только при возможности надёжного выделения соответствующей части контекста.
- [x] Исключить двойной учёт вложенных инструкций и не складывать несовместимые оценки как точное общее значение.
- [x] Отмечать расчётные значения как приблизительные и отдельно показывать нераспределённую часть контекста.
- [x] Реализовать адаптивную диаграмму заполнения окна и список крупнейших потребителей.
- [x] Для результатов инструментов показывать название команды, безопасное краткое описание и оценку размера без вывода секретов и полного содержимого.
- [x] Добавить локальные рекомендации по уменьшению расхода контекста без автоматического выполнения `/compact`.
- [x] Проверить пустую историю, неизвестное потребление, большие ответы инструментов, compaction и отсутствие двойного учёта.
- [x] Обновить проверки пакета и документацию.

### Task 8: Реализовать `/focus` через публичный TUI API Pi

**Files:**
- Create: `extensions/focus.ts`
- Create: `tests/focus.test.mjs`
- Modify: `tests/package-load.test.mjs`
- Modify: `tests/package-selection.test.mjs`
- Modify: `README.md`

- [x] Зарегистрировать `/focus`, `/focus on`, `/focus off` и `/focus status`.
- [x] Использовать `/focus` без аргументов для переключения режима.
- [x] При включении сохранить доступные исходные настройки отображения инструментов.
- [x] Сворачивать стандартные результаты инструментов через `ctx.ui.setToolsExpanded(false)`.
- [x] Добавить компактный виджет текущей работы с количеством прочитанных и изменённых файлов, выполняемым инструментом и прошедшим временем.
- [x] Использовать события инструментов и агента для обновления статистики без дополнительных LLM-запросов.
- [x] Показывать статистику добавленных и удалённых строк только при наличии достоверных данных.
- [x] Сохранять видимость ошибок, запросов подтверждения и финального ответа модели.
- [x] Не скрывать пользовательские сообщения и не изменять содержимое истории.
- [x] При выключении восстанавливать исходное состояние интерфейса и удалять собственные виджеты и таймеры.
- [x] Корректно обрабатывать повторное включение, завершение задачи, отмену, выгрузку расширения и смену сессии.
- [x] Не использовать monkey patching, внутренние поля TUI и подмену стандартного рендерера Pi.
- [x] Документировать ограничения компактного режима, если публичный API не позволяет полностью скрыть стандартные строки инструментов.
- [x] Проверить восстановление исходного состояния, актуальность счётчиков и отсутствие оставшихся таймеров.

## Execution Notes

- Task 8 added `extensions/focus.ts` with public TUI controls, local event-driven statistics, safe line-delta handling, session cleanup, and a removable elapsed-time widget. `/focus` never changes session history or replaces Pi's renderer; the public API can collapse tool output but cannot guarantee removal of every standard tool row.
- Added isolated coverage in `tests/focus.test.mjs`, synchronized package registration fixtures, and documented the command and limitation in `README.md`.
- Verified `node --test tests/focus.test.mjs tests/package-load.test.mjs tests/package-selection.test.mjs` and `npm test` (194 tests and the wrapper check passed).

### Task 9: Подготовить переиспользуемую интеграцию CDT и анализ рисков

**Files:**
- Modify: `extensions/ralphex/cdt.ts`
- Create: `extensions/lib/cdt-preflight.ts`
- Modify: `tests/ralphex-cdt.test.mjs`
- Create: `tests/cdt-preflight.test.mjs`

- [x] Извлечь из существующей реализации CDT общую логику обнаружения конфигурации, получения списка пайплайнов, inspection, plan и preflight.
- [x] Сохранить совместимость `runCdtRelease()`, `ReleaseRequest` и `CdtReleaseResult` с текущими вызывающими Ralphex-сценариями.
- [x] Сохранить поддержку подменяемого runner для изолированных проверок.
- [x] Предоставить структурированное описание выбранного пайплайна для отображения до любых изменяющих операций.
- [x] Определять заявленный риск, production-признаки, доступные платформы, изменение версии, загрузку артефактов и известные Git-действия по фактическим данным CDT.
- [x] Различать отсутствие Git-действий, явно обнаруженные Git-действия и неопределённые побочные эффекты пользовательских скриптов.
- [x] Не считать произвольный скрипт безопасным исключительно по названию или аргументу.
- [x] Для `/ship` запрещать production и неоднозначные по назначению пайплайны, не подменяя их другим вариантом автоматически.
- [x] Обрабатывать отсутствие `cdt.yaml`, недоступность CDT, некорректный JSON, ошибки preflight и отсутствие выбранного пайплайна.
- [x] Сохранить существующий механизм `cdt agent-release start/status`, передачу ID задач, артефактов и статуса продолжающегося выполнения.
- [x] Сохранять известный `runId` при ошибке отслеживания уже начатой операции и не инициировать автоматический повтор.
- [x] Проверить отсутствие регрессий существующей Ralphex-интеграции и корректность анализа смешанных тестовых пайплайнов.

## Execution Notes

- Task 9 extracted reusable CDT configuration discovery, pipeline listing, inspection, planning, and preflight into `extensions/lib/cdt-preflight.ts`. It returns structured risk, platform, version, artifact, and Git-side-effect analysis; production and ambiguous pipelines are rejected without fallback, while `runCdtRelease()` retains its injectable runner and release flow.
- The Ralphex release result remains compatible and now preserves a known `runId` when status tracking fails. CDT tests cover mixed pipeline metadata, script uncertainty, missing configuration, malformed output, preflight errors, production rejection, forwarded IDs, timeout status, and tracking failures.

### Task 10: Реализовать Git-сценарии `/ship` и ссылки на PR/MR

**Files:**
- Create: `extensions/ship/index.ts`
- Create: `extensions/ship/git.ts`
- Create: `tests/ship-git.test.mjs`
- Create: `tests/ship.test.mjs`
- Modify: `extensions/commit.ts`
- Modify: `tests/commit.test.mjs`
- Modify: `tests/package-load.test.mjs`
- Modify: `tests/package-selection.test.mjs`
- Modify: `README.md`

- [x] Зарегистрировать независимое расширение `/ship` с интерактивным меню и явными режимами `/ship push` и `/ship pr`.
- [x] Переиспользовать `commitAllChanges()` и существующие проверки безопасного состояния репозитория без копирования механизма генерации сообщения.
- [x] При необходимости экспортировать существующую проверку состояния Git, сохранив поведение `/commit`.
- [x] Определять корень репозитория, текущую ветку, upstream, удалённый репозиторий и состояние рабочей директории.
- [x] Проверять detached HEAD, незавершённые Git-операции, конфликты, отсутствие remote и неоднозначность выбора remote.
- [x] Показывать до подтверждения полный состав предполагаемых изменений, включая staged, unstaged и untracked файлы.
- [x] Не включать в действие незаметно появившиеся после подтверждения изменения; при расхождении состояния запрашивать новое решение.
- [x] Предусмотреть отдельное предупреждение для основной ветки и изменений, принадлежащих другим активным сессиям Fleet.
- [x] Не выполнять изменяющие Git-операции без явного подтверждения итогового сценария.
- [x] Поддержать чистую рабочую директорию с существующими локальными изменениями истории, ещё не отправленными на remote, без создания пустого коммита.
- [x] Реализовать безопасный сценарий обычной отправки текущей ветки без force push, автоматического разрешения конфликтов и переписывания истории.
- [x] Определять платформу и web-адрес проекта из стандартных HTTPS и SSH remote URL, включая вложенные группы GitLab.
- [x] Для GitHub формировать ссылку на сравнение веток, для GitLab — ссылку на создание Merge Request.
- [x] Определять целевую ветку по доступному remote HEAD или запрашивать её при неоднозначности.
- [x] Корректно кодировать имена веток и не включать credentials из remote URL в вывод.
- [x] При неизвестной платформе показывать безопасную информацию о доставке без выдуманной ссылки.
- [x] Не использовать `gh`, `glab`, REST API и отдельные токены.
- [x] Явно различать созданную ссылку и реально существующий PR/MR.
- [x] Обрабатывать частичную ошибку сценария без автоматического повторения уже выполненных действий.
- [x] Проверить все изменяющие операции через подменяемый исполнитель команд, включая отмену, отказ Git, чистую директорию и повторный вызов после частичного успеха.

## Execution Notes

- Task 10 added an independent `/ship` extension with interactive, `push`, and `pr` modes. It reuses `/commit`'s commit workflow, previews complete Git state, checks repository safety and Fleet ownership, revalidates before mutation, pushes without history rewriting, and generates sanitized GitHub/GitLab PR/MR preparation links without creating or verifying them. Git operations use injectable executors in isolated tests.
- Verified with `node --test tests/commit.test.mjs tests/ship-git.test.mjs tests/ship.test.mjs tests/package-load.test.mjs tests/package-selection.test.mjs` and `npm test` (204 tests and the wrapper check passed).

### Task 11: Интегрировать опциональные тестовые сборки CDT в `/ship`

**Files:**
- Modify: `extensions/ship/index.ts`
- Create: `extensions/ship/cdt.ts`
- Modify: `tests/ship.test.mjs`
- Create: `tests/ship-cdt.test.mjs`
- Modify: `README.md`

- [x] Добавить в меню `/ship` опциональные сценарии тестовой сборки и комбинированной доставки изменений.
- [x] Скрывать CDT-сценарии при отсутствии `cdt.yaml`; отсутствие CDT не должно мешать Git-сценариям.
- [x] Поддержать `/ship test`, `/ship test <task-id>`, передачу нескольких ID и явный выбор тестового пайплайна через `--pipeline`.
- [x] Поддержать комбинированный режим `/ship pr --test` с теми же параметрами CDT.
- [x] Использовать результаты анализа из Task 9 для выбора доступных тестовых пайплайнов.
- [x] При наличии нескольких подходящих вариантов предлагать интерактивный выбор с указанием платформ и известных действий.
- [x] Показывать до подтверждения выбранный пайплайн, ID задач, изменения версии, назначения загрузки и обнаруженные Git-операции.
- [x] Для тестового сценария без отдельной Git-доставки не добавлять собственных Git-операций toolkit.
- [x] Для комбинированного режима учитывать фактическое изменение версии и состояние Git после выполнения CDT.
- [x] Исключить повторное создание коммита и повторную отправку изменений, если соответствующее действие уже выполнено пайплайном.
- [x] При неизвестных побочных эффектах пользовательских скриптов не выполнять комбинированный сценарий автоматически; показать причину и доступные раздельные действия.
- [x] Для пайплайна с известными Git-операциями требовать отдельного явного подтверждения этих операций.
- [x] Не запускать Git-продолжение при ошибке, неопределённом результате или продолжающейся работе CDT.
- [x] Использовать `runCdtRelease()` с сохранением его ограничений и не создавать второй механизм запуска релизов.
- [x] Показывать компактный прогресс без вывода полного лога сборки.
- [x] В итоговом сообщении отображать подтверждённый статус, пайплайн, версию, артефакты, путь к логу, состояние Git и ссылку на PR/MR при наличии.
- [x] При продолжающейся операции показывать `runId` и способ проверки статуса без повторного запуска.
- [x] Исключить запуск production-пайплайнов любыми аргументами `/ship`.
- [x] Проверить сценарии проектов без CDT, с несколькими пайплайнами, самостоятельным изменением версии, custom hooks, ошибкой и длительным выполнением через подменяемый runner.

## Execution Notes

- Task 11 added optional `/ship test` and `/ship pr --test` flows backed by the shared CDT preflight analysis and `runCdtRelease()`. CDT menu entries appear only with `cdt.yaml`; test-only runs do not add Git operations, while combined runs preview and confirm Git effects, reject unknown custom effects, and avoid duplicate commit/push actions declared by a successful pipeline.
- Added injected-runner coverage for missing CDT configuration, multiple/production filtering, previews, task IDs, artifacts, run IDs, unknown hooks, failures, and the no-Git test path. Verified `node --test tests/ship-cdt.test.mjs tests/ship.test.mjs tests/ship-git.test.mjs`, `node --test tests/package-load.test.mjs tests/package-selection.test.mjs`, and `npm test` (208 tests and the wrapper check passed).

### Task 12: Реализовать локальный сбор и агрегацию данных `/insights`

**Files:**
- Create: `extensions/insights/index.ts`
- Create: `extensions/insights/collect.ts`
- Create: `extensions/insights/aggregate.ts`
- Create: `extensions/lib/usage-events.ts`
- Create: `tests/insights.test.mjs`
- Modify: `tests/package-load.test.mjs`
- Modify: `tests/package-selection.test.mjs`
- Modify: `README.md`

- [x] Зарегистрировать `/insights` с поддержкой периодов `7d`, `30d` и произвольного корректного количества дней.
- [x] Поддержать `--project` и `--all`, используя текущий проект по умолчанию.
- [x] Обнаруживать доступные сохранённые сессии через публичные методы `SessionManager.list()` и `SessionManager.listAll()`.
- [x] Обрабатывать данные за выбранный период без изменения исходных файлов сессий.
- [x] Агрегировать активность по дням, проектам, моделям и провайдерам.
- [x] Рассчитывать количество сообщений, вызовов инструментов, ошибок и доступное потребление токенов.
- [x] Показывать стоимость только при наличии соответствующих достоверных данных и различать неизвестную и нулевую стоимость.
- [x] Учитывать реальные события использования команд и skills, когда они представлены в данных.
- [x] Не считать упоминание команды в ответе модели, существование расширения или время изменения файла доказательством вызова.
- [x] Реализовать локальный механизм регистрации подтверждённых вызовов собственных команд toolkit через общий helper и доступные события Pi.
- [x] Не перехватывать команды путём модификации внутренних механизмов Pi.
- [x] При отсутствии полного покрытия отображать источник данных, период наблюдения и ограничения статистики.
- [x] Хранить только минимальные метаданные событий без аргументов команд, текстов сообщений, секретов и ответов инструментов.
- [x] Предусмотреть отключение сбора, ограничение срока хранения и очистку накопленных метаданных.
- [x] Исключить двойной учёт отдельных событий и повторяющихся записей при обработке веток истории.
- [x] Обрабатывать повреждённые или недоступные файлы сессий без прекращения всего анализа.
- [x] Проверить агрегацию на искусственных сессиях с известными значениями, неполной историей и несовпадающими источниками данных.

## Execution Notes

- Task 12 added a local `/insights` extension with validated day periods, project/all session selection through public SessionManager APIs, read-only active-branch collection, and aggregation by day, project, model, and provider.
- Added privacy-preserving, opt-in JSONL usage metadata with 90-day pruning, clear/off controls, confirmed tool event recording, deduplication, malformed-session tolerance, and explicit source/limitation reporting. Costs remain unknown unless session usage reports a numeric value, including zero.
- Verified with `node --test tests/insights.test.mjs tests/package-load.test.mjs tests/package-selection.test.mjs` and `npm test` (213 tests and wrapper check passed).

### Task 13: Добавить фактическую регистрацию использования команд toolkit

**Files:**
- Modify: `extensions/lib/usage-events.ts`
- Modify: `extensions/backlog-choice.ts`
- Modify: `extensions/codex-accounts.ts`
- Modify: `extensions/codex-status.ts`
- Modify: `extensions/commit.ts`
- Modify: `extensions/later.ts`
- Modify: `extensions/pi-fleet.ts`
- Modify: `extensions/plan/index.ts`
- Modify: `extensions/ralphex/index.ts`
- Modify: `extensions/toolkit.ts`
- Modify: `extensions/zai-status.ts`
- Modify: `extensions/btw/index.ts`
- Modify: `extensions/recap.ts`
- Modify: `extensions/context/index.ts`
- Modify: `extensions/focus.ts`
- Modify: `extensions/ship/index.ts`
- Modify: `extensions/insights/index.ts`
- Modify: `tests/insights.test.mjs`
- Modify: `tests/package-load.test.mjs`

- [x] Подключить общий механизм регистрации к фактическим обработчикам собственных slash-команд toolkit.
- [x] Для расширений, предоставляющих только инструменты, использовать подтверждённые события вызова инструментов без создания искусственных slash-команд.
- [x] Регистрировать имя команды, время, анонимизируемый идентификатор проекта и результат при наличии, не сохраняя введённые аргументы.
- [x] Различать команду, вызванную пользователем, и автоматически доставленное сообщение только при наличии подтверждённой информации об источнике.
- [x] Не регистрировать один вызов повторно при прохождении через общий обработчик и обработчик alias.
- [x] Сохранить независимость расширений от загрузки `/insights`; при отсутствии активного сбора helper не должен писать данные.
- [x] Ошибки локального сбора статистики не должны блокировать или изменять поведение основной команды.
- [x] Поддержать фактическое использование новых команд, добавляемых последующими задачами плана.
- [x] Проверить отсутствие регрессий существующих обработчиков, выборочной загрузки и поведения при отключённой аналитике.

## Execution Notes

- Task 13 подключил `recordCommandUsage()` к фактическим обработчикам toolkit slash-команд, сохранил канонические имена для Codex alias-команд и не создал искусственные slash-команды для tool-only Fleet; существующая регистрация `tool_execution_end` учитывает подтверждённые вызовы инструментов.
- Идентификаторы проектов хешируются перед записью, аргументы не сохраняются, helper работает только при включённом сборе и все ошибки записи поглощаются. Выбор команды, источника и автоматической доставки не расширяется за пределы подтверждённой информации.
- Проверено `node --test tests/insights.test.mjs tests/package-load.test.mjs tests/package-selection.test.mjs` и `npm test` (214 тестов и wrapper-проверка прошли).

### Task 14: Реализовать локальный HTML-отчёт `/insights`

**Files:**
- Modify: `extensions/insights/index.ts`
- Create: `extensions/insights/report.ts`
- Create: `extensions/insights/recommendations.ts`
- Create: `tests/insights-report.test.mjs`
- Modify: `README.md`

- [x] Генерировать самостоятельный HTML-отчёт без CDN, внешних скриптов и сетевых запросов.
- [x] Размещать отчёт в приватном локальном каталоге данных Pi, не создавая файлов внутри рабочего дерева проекта.
- [x] Добавить сводные показатели, график активности, распределение по моделям и проектам, потребление токенов и стоимость.
- [x] Показывать реальные вызовы команд, инструментов и доступные подтверждённые сведения об использовании skills.
- [x] Выделять повторяющиеся категории ошибок и потенциально автоматизируемые последовательности действий на основе доступных данных.
- [x] Поддержать необязательное локальное чтение `.pi/feedback-memory/memory.json` текущего проекта для анализа повторяющихся пользовательских замечаний.
- [x] Не изменять feedback-memory и не включать в HTML исходные пользовательские сообщения, evidence, credentials и необработанные логи.
- [x] Формировать рекомендации по прозрачным локальным правилам без обязательного обращения к модели.
- [x] Различать отсутствие подтверждённых вызовов за период и доказанное отсутствие использования.
- [x] Добавить раздел с пояснением источников, ограничений и полноты аналитики.
- [x] Экранировать динамические HTML-значения и исключить выполнение содержимого файлов сессий как кода.
- [x] Показывать путь к сформированному отчёту и предлагать открытие в браузере без обязательного запуска внешнего приложения.
- [x] Проверить формирование отчёта при пустых данных, частичных данных, вредоносных HTML-строках и отсутствии feedback-memory.

## Execution Notes

- Task 14 добавил автономный HTML-отчёт `/insights` с inline CSS, локальным приватным хранением в каталоге Pi, сводками активности, подтверждёнными вызовами, прозрачными rule-based рекомендациями и безопасным чтением только поля `rule` из project-local feedback-memory. Динамические значения экранируются, исходные сообщения/evidence/credentials/logs не включаются, а открытие браузера не запускается автоматически.
- Проверено `node --test tests/insights.test.mjs tests/insights-report.test.mjs`, `node --test tests/package-load.test.mjs tests/package-selection.test.mjs` и `npm test` (217 тестов и wrapper-проверка прошли).

### Task 15: Реализовать изолированное хранение контрольных точек `/rewind`

**Files:**
- Create: `extensions/rewind/checkpoints.ts`
- Create: `extensions/rewind/storage.ts`
- Create: `tests/rewind-storage.test.mjs`

- [x] Реализовать локальное хранилище контрольных точек вне Git-рабочего дерева и вне пользовательской истории коммитов.
- [x] Использовать приватный каталог данных Pi с разделением по реальному пути репозитория и worktree.
- [x] Связывать контрольные точки с идентификатором сессии, веткой истории, пользовательским сообщением и временем создания.
- [x] Сохранять исходное состояние изменяемых файлов до первой поддерживаемой операции записи в рамках задачи.
- [x] Хранить признаки существования файла, содержимое, контрольную сумму и необходимые права доступа.
- [x] Различать создание нового файла, изменение существующего и удаление в пределах поддерживаемых операций.
- [x] Обеспечить хранение ожидаемого состояния после завершения отслеживаемых изменений для последующего обнаружения конфликтов.
- [x] Использовать дедупликацию одинакового содержимого и атомарную запись метаданных.
- [x] Ограничить срок хранения, число контрольных точек и общий объём данных с предсказуемой очисткой старых снимков.
- [x] Исключить `.git`, служебное хранилище Pi, секреты, credentials, небезопасные символьные ссылки и файлы за пределами разрешённого рабочего дерева.
- [x] Для слишком больших, неподдерживаемых или исключённых файлов фиксировать неполноту контрольной точки вместо молчаливого пропуска.
- [x] Не использовать `git reset --hard`, `git clean`, пользовательский stash, изменение Git index или создание служебных коммитов.
- [x] Проверить изоляцию worktree, восстановимость содержимого, ограничения путей, повреждённые метаданные и очистку старых снимков.

## Execution Notes

- Task 15 added private, worktree-keyed checkpoint storage under the Pi data directory. It stores original and expected file snapshots with existence, mode, SHA-256 content blobs, explicit create/modify/delete classification, atomic metadata writes, content deduplication, bounded retention/count/bytes cleanup, and incomplete-point reasons for sensitive, oversized, unsupported, or symlink paths. It never invokes Git or writes inside the worktree.
- Verified with `node --test tests/rewind-storage.test.mjs` and `npm test` (223 tests and the wrapper check passed).

### Task 16: Подключить автоматическое создание контрольных точек к жизненному циклу Pi

**Files:**
- Create: `extensions/rewind/index.ts`
- Create: `extensions/rewind/tracking.ts`
- Modify: `extensions/rewind/checkpoints.ts`
- Create: `tests/rewind-tracking.test.mjs`
- Modify: `tests/package-load.test.mjs`
- Modify: `tests/package-selection.test.mjs`
- Modify: `README.md`

- [x] Зарегистрировать расширение `/rewind` и подключить существующий механизм регистрации использования команд.
- [x] Создавать логическую контрольную точку на границе новой пользовательской задачи, а не для каждого внутреннего шага модели.
- [x] Связывать задачу с реальным ID пользовательского сообщения после его появления в SessionManager.
- [x] Использовать события до и после вызова инструментов для фиксации поддерживаемых изменений файлов.
- [x] Для стандартных `edit` и `write` сохранять исходное состояние до выполнения инструмента и подтверждённое состояние после успешной записи.
- [x] При нескольких изменениях одного файла в рамках задачи сохранять первоначальную версию и последнее подтверждённое состояние.
- [x] Не приписывать изменения произвольных bash-команд текущей сессии только на основании общего Git diff.
- [x] Помечать потенциально изменяющие операции, для которых невозможно надёжно определить состав затронутых файлов, как неполное покрытие контрольной точки.
- [x] Отдельно учитывать незавершённые, отменённые и завершившиеся ошибкой задачи.
- [x] Не считать внешние изменения пользователя или других агентов частью автоматически восстанавливаемого набора.
- [x] Сохранять корректную привязку контрольных точек при смене сессии, переходах по дереву и возобновлении Pi.
- [x] Предусмотреть `/rewind status`, `/rewind on`, `/rewind off` и управление сохранёнными контрольными точками.
- [x] Не блокировать основную работу агента при невозможности создать снимок, но явно обозначать отсутствие защиты.
- [x] Проверить жизненный цикл на имитации событий Pi, включая повторные записи, bash, отмену и изменение активной ветки истории.

## Execution Notes

- Task 16 added `/rewind` lifecycle tracking with one private checkpoint per user task, late binding to the persisted user-message ID, and session/tree cleanup. Standard `edit` and `write` calls capture the first pre-write state and latest successful post-write state; bash and unknown potentially mutating tools mark coverage incomplete without attributing paths from Git diffs.
- Checkpoint outcomes distinguish completed, aborted, and failed tasks. Snapshot errors are contained and surfaced as warnings, while command usage is recorded through the shared insights helper. `/rewind status`, `on`, `off`, `list`, and `clear` manage the local checkpoint collection; restoration remains scoped to later rewind tasks.
- Verified with `node --test tests/rewind-storage.test.mjs tests/rewind-tracking.test.mjs tests/package-load.test.mjs tests/package-selection.test.mjs` and `npm test` (226 tests and the wrapper check passed).

### Task 17: Реализовать безопасное восстановление файлов и предварительный просмотр `/rewind`

**Files:**
- Create: `extensions/rewind/restore.ts`
- Create: `extensions/rewind/preview.ts`
- Modify: `extensions/rewind/index.ts`
- Modify: `extensions/rewind/checkpoints.ts`
- Modify: `extensions/lib/fleet-core.ts`
- Create: `tests/rewind-restore.test.mjs`

- [x] Реализовать построение накопленного набора изменений от выбранной контрольной точки до текущего состояния активной ветки.
- [x] Для каждого файла определить ожидаемое текущее состояние и состояние, которое должно быть восстановлено.
- [x] Перед изменением сравнивать фактическое состояние файлов с последним подтверждённым снимком.
- [x] Блокировать автоматическое восстановление файлов с непредвиденными изменениями пользователя или другого агента.
- [x] Переиспользовать существующие публичные или извлечённые функции Fleet для проверки активного владения файлами без обязательной загрузки `/fleet`.
- [x] При отсутствии безопасного доступа к информации о владении не обещать защиту от параллельных изменений и повторно проверять содержимое непосредственно перед записью.
- [x] Показывать список восстанавливаемых, создаваемых, удаляемых, конфликтующих и неподдерживаемых файлов.
- [x] Добавить предварительный просмотр изменений без записи в рабочую директорию.
- [x] Для неполных контрольных точек явно показывать ограничения и не предлагать полный автоматический откат как гарантированно безопасный.
- [x] Требовать подтверждение перед восстановлением файлов.
- [x] Перед восстановлением создавать отдельную обратную контрольную точку для отмены операции.
- [x] Использовать безопасную запись файлов с повторной проверкой путей, защитой от подмены символьных ссылок и сохранением поддерживаемых прав доступа.
- [x] Не затрагивать Git index, чужие изменения и файлы, не входящие в подтверждённый набор.
- [x] При частичной ошибке прекращать операцию, безопасно компенсировать уже выполненные изменения при возможности и показывать точный список оставшихся проблем.
- [x] Реализовать `/rewind undo` с теми же проверками конфликтов.
- [x] Проверить конфликты с ручными изменениями, Fleet-владением, создание и удаление файлов, накопленный откат нескольких задач и восстановление после ошибки.

## Execution Notes

- Task 17 добавил построение накопительного плана восстановления, безопасный preview и восстановление только подтверждённых файлов. Перед записью выполняются повторные проверки содержимого, Fleet-владения и симлинков; создаётся обратная контрольная точка, а частичные ошибки компенсируются по возможности. `/rewind preview`, `/rewind restore <id>` и `/rewind undo` используют одинаковые проверки и требуют подтверждения для записи.
- Добавлены изолированные проверки ручных конфликтов, Fleet-владения и накопительного восстановления. Исправлена очистка blob-снимков: оригинальные и ожидаемые версии одного файла теперь обе учитываются при дедупликации.
- Проверено `node --test tests/rewind-storage.test.mjs tests/rewind-tracking.test.mjs tests/rewind-restore.test.mjs tests/package-load.test.mjs tests/package-selection.test.mjs tests/pi-fleet.test.mjs` и `npm test` (229 тестов и wrapper-проверка прошли).

### Task 18: Завершить интерактивный `/rewind` с восстановлением диалога

**Files:**
- Modify: `extensions/rewind/index.ts`
- Create: `extensions/rewind/menu.ts`
- Modify: `extensions/rewind/restore.ts`
- Create: `tests/rewind.test.mjs`
- Modify: `README.md`

- [x] При вызове `/rewind` показывать список пользовательских задач активной ветки с временем, кратким описанием и доступной статистикой файлов.
- [x] Выделять полностью защищённые, частично защищённые и доступные только для навигации по диалогу точки.
- [x] Добавить действия восстановления кода и диалога, только кода, только диалога, предварительного просмотра и отмены.
- [x] Для диалога использовать `ctx.navigateTree()` и фактическую семантику выбора пользовательского сообщения, возвращающую состояние перед выбранной задачей.
- [x] Не редактировать JSONL-файлы сессий напрямую и не удалять существующие ветки истории.
- [x] Запрещать запуск восстановления во время активного ответа агента, compaction или другой операции восстановления.
- [x] Для комбинированного режима заранее проверять доступность обеих частей операции.
- [x] При отмене или ошибке навигации после изменения файлов использовать обратную точку для безопасной компенсации либо предоставлять явный сценарий восстановления, если состояние изменилось.
- [x] Сохранять прежнюю позицию диалога для поддержки отмены комбинированного восстановления.
- [x] Не выполнять автоматически сообщения, возвращённые в редактор после перехода по дереву.
- [x] При отмене меню не менять файлы, историю и позицию диалога.
- [x] Поддержать возобновление сессии с существующими контрольными точками.
- [x] Проверить все режимы восстановления, недоступную историю, отмену навигации и независимость восстановления диалога от состояния Git.

## Execution Notes

- Task 18 added an interactive `/rewind` task browser with timestamps, descriptions, file counts, protection labels, and actions for combined, file-only, dialog-only, preview, and cancellation flows. Dialog restoration uses `ctx.navigateTree()` on the selected user message's parent, preserving Pi's append-only history and never submitting returned messages.
- Combined restoration preflights file safety and dialog availability, blocks active or queued agent work and concurrent rewinds, preserves the prior leaf when navigation errors, and reports the undo checkpoint when file restoration succeeded but navigation could not be completed. Resumed sessions discover existing checkpoints through the private storage and active branch.
- Added isolated menu/navigation/cancellation coverage in `tests/rewind.test.mjs` and documented the workflow and limitations in `README.md`. Verified the rewind/Fleet group, package registration checks, and `npm test` (233 tests and wrapper checks passed).

### Task 19: Согласовать общую документацию и совместимость набора расширений

**Files:**
- Modify: `README.md`
- Modify: `config/package-selection.example.json`
- Modify: `tests/package-load.test.mjs`
- Modify: `tests/package-selection.test.mjs`
- Modify: `tests/duo.test.mjs`

- [x] Систематизировать README по группам возможностей: повседневная работа, качество кода, контекст, доставка, аналитика и восстановление.
- [x] Для каждой команды указать синтаксис, примеры, зависимости, управление состоянием и ограничения.
- [x] Сохранить англоязычную публичную документацию и существующий компактный формат справочника.
- [x] Документировать `PI_BTW_MODEL`, `PI_RECAP_MODEL` и существующий `PI_COMMIT_MODEL`.
- [x] Описать различие между `/commit`, `/ship push`, `/ship pr`, `/ship test` и комбинированным режимом.
- [x] Описать хранение и удаление данных `/insights` и контрольных точек `/rewind`.
- [x] Зафиксировать ограничения восстановления bash-изменений, внешних побочных эффектов и неподдерживаемых файлов.
- [x] Сохранить существующую минимальную выборочную конфигурацию пакета и привести дополнительные примеры подключения новых возможностей без обязательного включения всего набора.
- [x] Проверить, что общие библиотеки не загружаются как самостоятельные расширения.
- [x] Проверить отсутствие дублирования имён команд, конфликтов prompt templates и регистрации вспомогательных модулей.
- [x] Проверить совместную работу новых расширений и сохранение существующих сценариев `/duo`, `/discuss`, `/commit`, `/later`, Fleet и Ralphex.
- [x] Убедиться, что ни одна новая возможность не требует обязательной установки CDT, Orca или отдельного провайдера для загрузки пакета.

## Execution Notes

- Task 19 reorganized the public README into workflow groups, added a compact command reference, and documented state, dependencies, limits, model environment variables, delivery boundaries, local data retention, and rewind safety limitations.
- Preserved the minimal package-selection example while explicitly disabling optional skills and prompts; documented independent extension opt-ins in the README.
- Added registration checks for shared-library exclusion, duplicate commands and prompt names, and compatibility documentation for existing Duo, Discuss, Fleet, Commit, Later, and Ralphex workflows.
- Verified with `node --test tests/package-load.test.mjs tests/package-selection.test.mjs tests/duo.test.mjs` and `npm test` (234 tests and the wrapper check passed).

## Validation

### Автоматические проверки

Использовать существующую инфраструктуру `node:test` и `jiti`.

Общие проверки регистрации и выборочной загрузки после добавления каждого entry point:

```bash
node --test tests/package-load.test.mjs tests/package-selection.test.mjs
```

Повседневная работа и независимые запросы:

```bash
node --test tests/session-context.test.mjs tests/side-request.test.mjs tests/btw.test.mjs tests/recap.test.mjs tests/later.test.mjs tests/later-idle.test.mjs
```

Prompt templates и skills:

```bash
node --test tests/simplify.test.mjs tests/verify.test.mjs tests/duo.test.mjs
```

Управление контекстом и интерфейсом:

```bash
node --test tests/context.test.mjs tests/focus.test.mjs
```

Git и CDT:

```bash
node --test tests/commit.test.mjs tests/ralphex-cdt.test.mjs tests/cdt-preflight.test.mjs tests/ship-git.test.mjs tests/ship.test.mjs tests/ship-cdt.test.mjs
```

Аналитика:

```bash
node --test tests/insights.test.mjs tests/insights-report.test.mjs
```

Контрольные точки и восстановление:

```bash
node --test tests/rewind-storage.test.mjs tests/rewind-tracking.test.mjs tests/rewind-restore.test.mjs tests/rewind.test.mjs tests/pi-fleet.test.mjs
```

Полная существующая проверка проекта:

```bash
npm test
```

Выполнять соответствующие группы проверок после появления перечисленных в них файлов. На промежуточных этапах запускать уже существующие релевантные тесты.

Использовать временные каталоги, искусственные сессии, подменяемые модели, подменяемый UI и исполнители команд. Не использовать реальные API-ключи, рабочие пользовательские сессии, удалённые Git-операции и запуск CDT-сборок.

### Ручная проверка повседневной работы

1. Запустить длительную задачу в изолированной интерактивной сессии Pi.
2. Во время выполнения открыть `/btw` и получить ответ на вопрос по уже известному контексту.
3. Убедиться, что основная задача продолжает выполняться, а побочный диалог не появляется в основной истории.
4. Закрыть и повторно открыть `/btw`, задать уточняющий вопрос, проверить историю и перенос текста в редактор.
5. Вызвать `/recap` дважды без изменения контекста и убедиться в отсутствии повторного модельного запроса.
6. Создать несколько задач `/later`, изменить одну, отменить другую и проверить отсутствие повторного срабатывания.

### Ручная проверка качества и TUI

1. На изолированном примере с избыточной реализацией проверить, что `/simplify --check` не изменяет файлы.
2. Проверить, что обычный `/simplify` ограничивает изменения выбранной областью.
3. Для `/verify` проверить успешно работающий сценарий, воспроизводимый дефект и отсутствие необходимого окружения.
4. Убедиться, что `/context` корректно отображается до и после compaction.
5. Проверить `/focus` в узком и широком терминале, во время выполнения нескольких инструментов, ошибки и отмены.
6. Убедиться, что выключение `/focus` восстанавливает прежнее отображение.

### Ручная проверка `/ship` без внешних действий

1. Проверить меню в проекте без `cdt.yaml` и в тестовом окружении с искусственными конфигурациями CDT.
2. Проверить формирование ссылок GitHub и GitLab для SSH и HTTPS remote, включая вложенные группы и ветки с `/`.
3. Убедиться, что `/ship pr` не заявляет о создании PR/MR.
4. Проверить предварительное отображение изменений и отмену до любых изменяющих действий.
5. На подменяемом CDT проверить неизвестные Git-действия, production-пайплайн, смену версии, длительное выполнение и ошибку.
6. Убедиться, что комбинированный режим не инициирует повторное выполнение действия, уже выполненного CDT.

### Ручная проверка аналитики

1. Подготовить изолированный набор сессий с известными вызовами команд и распределением токенов.
2. Проверить отчёты для текущего проекта, всех проектов и нескольких периодов.
3. Убедиться, что простое упоминание имени команды не увеличивает статистику вызовов.
4. Проверить открытие HTML без доступа к сети.
5. Убедиться, что отчёт и метаданные не содержат исходных сообщений, аргументов команд и секретов.
6. Проверить отключение сбора и очистку накопленных данных.

### Ручная проверка восстановления

1. В отдельном временном репозитории подготовить существующий файл с незакоммиченными пользовательскими изменениями.
2. Выполнить несколько последовательных изменений через инструменты Pi.
3. Проверить предварительный просмотр и восстановление до выбранной задачи.
4. Убедиться, что исходные пользовательские изменения сохранены.
5. Вручную изменить защищённый файл после выполнения задачи и убедиться, что восстановление обнаруживает конфликт.
6. Повторить сценарий с файлом, принадлежащим другой Fleet-сессии.
7. Проверить неполную контрольную точку после изменения через произвольную bash-команду.
8. Проверить восстановление только диалога, только файлов и комбинированный режим.
9. Проверить `/rewind undo`, отмену меню и повторное открытие сессии.
10. Убедиться, что Git index, пользовательские ветки и история коммитов не изменяются механизмом контрольных точек.

## Acceptance Criteria

- Все десять выбранных возможностей доступны через соответствующие slash-команды.
- Каждое расширение можно подключить независимо через существующий механизм выбора ресурсов Pi.
- `/btw` работает параллельно основной задаче, поддерживает уточнения и историю, не загрязняя основной контекст.
- `/recap` формирует актуальную краткую сводку и не выполняет автоматических запросов без включения пользователем.
- `/later` позволяет управлять задачами через меню и сохраняет обратную совместимость.
- `/simplify` поддерживает исправление и режим анализа без изменений.
- `/verify` различает подтверждённое поведение, ошибку и невозможность проверки.
- `/context` показывает общее потребление и честно обозначенную приблизительную детализацию.
- `/focus` уменьшает визуальный шум и восстанавливает исходное состояние интерфейса при отключении.
- `/ship` поддерживает Git-доставку и формирование ссылок на PR/MR без дополнительных CLI и токенов.
- `/ship` поддерживает опциональные тестовые CDT-сценарии, не запускает production и не дублирует известные действия пайплайна.
- `/insights` формирует автономный локальный HTML-отчёт на основании подтверждённых данных и показывает ограничения статистики.
- `/rewind` поддерживает предварительный просмотр, восстановление файлов и диалога, отмену восстановления и обнаружение конфликтов.
- Неподдерживаемые изменения не маскируются под успешно защищённые контрольными точками.
- Существующие возможности pi-toolkit продолжают работать без изменения пользовательских сценариев.
- Полный набор `npm test` проходит без реальных внешних побочных эффектов.
- Реализация не требует изменения ядра Pi или обязательной установки дополнительных внешних сервисов.
