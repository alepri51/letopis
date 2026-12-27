---
paths:
  - 'examples/**'
synced: 0bb10f1
---
# M-EXAMPLES — исполняемые примеры со снимками: проверка проекта и её эталон

**Инварианты и грабли**
- Unit-тестов нет и не пишутся (`CLAUDE.md`): новое поведение и исправленная ошибка — пример со снимком (раздел/NN-имя.ts) в том же PR. Существующий снимок меняется только с согласия владельца и отдельным PR, не вместе с правкой кода. Под правило попадает и всё, что переписывает чужие снимки: метки и порядок в `runner.ts`/`program.ts`, дом «Ромашка» и Анна в `prepare.ts`.
- Снимок пишет сам код (`npm run snapshots`): `<id>.json` с метками и `<id>.real.json` с настоящими значениями (только показ). `--check` ничего не пишет и сравнивает `.json` строкой целиком (CRLF → LF); нет снимка — провал. Поле `output` — вывод самостоятельной программы (`examples/_runner/program.ts`): код выхода не 0, пустой вывод или ссылка программы на файлы репозитория — провал.
- Детерминизм: uuid → «Класс «имя»» / «Класс·N» / «id·N» (аккаунты — по имени, служебный — «консьерж»); время — `tN` (одна транзакция — один момент, по часам базы), «шаг N», «установка», «через N дн»; токены, версия пакета, `sql=` хэш, ключ `ms`, материал секретов, шаг TOTP — метки. Внутри транзакции строки журнала и `entity` переставляются по меткам (id строк с ключом выводятся из случайного id квартиры). Порядок — `byText` по кодам символов, не `localeCompare`; пример, который печатает сортировку `localeCompare`, зависит от ICU Node.
- Сигналы шага ловит отсечка: `flushSignals` всех консьержей, затем свой `pg_notify` с меткой `session:<hex>` в канал схемы. Метка — в форме чужой сессии: иначе подключения сбросили бы кэш и разбудили подписки. Без пауз по времени.
- Код шага на сайте — тело `run` из литерала `steps` в `example({…})`, найденное по AST: шаги — литералом, не переменной. Строки `// скрыть` в показ не идут; в программе читателя пометка срезается, строка остаётся. `expect.error` — шаг обязан упасть именно с этим `code`.
- `example()` запускает файл сам (`examples/_runner/direct.ts`), если раннер не поставил метку `RUNNER` до импорта.
- Дома: раннер — `g_<id>` (сносится), запуск файла — `x_<id>` (остаётся), программа — `example_<id>` (сносится). Имя режется до 41 знака, `demolishHouses` сносит по префиксу: id, совпадающие в первых 41 знаке, делят дом.
- Гонки — `examples/_shared/race.ts:waitForLock`: вторая транзакция — промисом без await, пример ждёт, пока база покажет ожидание блокировки. Считаются ожидающие во всей базе, а не в схеме: примеры `examples/money/` не гонять одновременно с другим прогоном, бенчем или soak на той же базе.
- Обрыв связи — `examples/_shared/proxy.ts:commitProxy`: `before` — COMMIT не дошёл, откат; `after` — база зафиксировала, ответ не пришёл. COMMIT узнаётся по тексту: letopis шлёт его простым запросом. Подключение через прокси — `max: 1`, `listen: false`.
- Почтальон-заглушка `examples/_shared/postman.ts`: письма копятся в общем ящике `mail` процесса; токен и код берутся `lastLetter(адрес, вид)` — последнее письмо, в ответах вызовов их нет.
- PGlite — только `examples/install/04-pglite.ts`: дом в процессе, без RLS, `max: 1`, `listen: false`; пакеты @electric-sql/pglite и pglite-socket — в `examples/package.json`.
- `letopis` в примерах — исходники `lib/src` (`examples/tsconfig.json`); у программы — пакет-заглушка в её папке, `npx letopis` идёт в `lib/src/cli.ts`. Сборка `lib` не нужна.

**Что ещё менять вместе**
- Новый пункт API (экспорт, метод, опция, код ошибки, команда CLI) → пример с ним в `covers`: `coverage --strict` в CI `guide` падает на непокрытом и на неизвестном пункте. Новые `covers` и тексты примеров → перегенерировать `gen-api`, `gen-errors`, `gen-nuances` в `guide/scripts/` (их `--check` в CI); тексты сверяет `check-terms.ts`.
- Пример показывают страницы `guide/pages/` через тег Example с id примера: сверка этого не требует, но генераторы ссылаются на страницу, где он стоит, иначе — на страницу раздела. Новый раздел → подписи `TITLES` в `gen-errors.ts` и `gen-nuances.ts`.
- `prepare.ts` (дом, «Ромашка», Анна) ↔ та же подготовка строками в `guide/.vitepress/standalone.ts`; новый помощник `examples/_shared/` → подпись `KIT_TITLE` там же; `examples/_shared/cli.ts` ↔ `examples/_shared/cli-npx.ts` (замена в программе читателя).
- Метки вывода программы (`examples/_runner/program.ts:labelOutput`) использует и `sandbox-check.ts`.

**Состояние и побочки**
- `ENTITY_DSN` — мастер-ключ, по умолчанию `localhost:15433`; на этом адресе `ensureDatabase` сам поднимает Docker-контейнер `letopis-pg18`, иначе база должна отвечать. Программе и песочнице передаётся `ADMIN_DSN`, переменные `npm_*` снимаются; `SANDBOX_TIMEOUT_MS` — предел песочницы (120 с).
- Временные каталоги examples/.standalone-… (программа) и examples/.sandbox-… (песочница сайта) — в `.gitignore`, удаляются после прогона; остатки чистятся при следующем.

**Неимпортные связи**
- Сайт находит пример и снимок по id (`guide/scripts/examples.ts`, `guide/.vitepress/theme/Example.vue`); `guide/server.mjs` запускает `examples/_runner/sandbox.ts` с рабочим каталогом `examples/`.
- Шаги `examples typecheck`, `examples` (`npm run check`) и `sandbox` в `lib/scripts/prerelease.mjs`; CI: `guide` — typecheck и покрытие, `live` — prerelease без soak.

**Проверка**
- `cd examples && npm run check` (фильтр по части пути — npm run check -- basics/01); запись — `npm run snapshots`, разница — в git; `npm run typecheck`.

**Точки входа**
- `examples/run.ts` — прогон, запись и сверка снимков
- `examples/_runner/runner.ts:runExample` — дом, шаги, снимок, метки
- `examples/_runner/prepare.ts:prepare` — подготовка дома примера
- `examples/_runner/program.ts:runProgram` — самостоятельная программа и поле `output`
- `examples/_shared/example.ts:example` — каркас примера, `Ctx`
- `examples/_runner/db.ts:ensureDatabase` — база и контейнер

**Не здесь**
- Шаги и порядок prerelease, CI → M-RELEASE; `setup()`, консьерж, почтальон в библиотеке → M-HOUSE; PGlite в библиотеке → M-BOOTSTRAP; soak → M-BENCH.
