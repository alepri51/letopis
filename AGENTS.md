# letopis — карта для агента
> Загружен автоматически через `@AGENTS.md` в CLAUDE.md — перечитывать не нужно.
> Карта говорит, где смотреть; истина — код.

## Паспорт
**letopis 4.1.0** (не выпущена; в npm `latest` — 4.0.1): `main` — последний выпуск (тег `v` + версия из `lib/package.json`, npm `latest`; версии с дефисом — dist-tag `next`), разработка — ветка `dev`. Версия — `lib/package.json` = верхняя запись `lib/CHANGELOG.md`. Выпуск — только по команде владельца. Unit-тестов нет (правило владельца, CLAUDE.md): поведение закрепляют исполняемые примеры со снимками (M-EXAMPLES), сценарии `services/*/scenario.mjs` и soak.
npm-пакет `letopis` (каталог `lib/`, ESM, Node ≥ 22, TypeScript) — хранилище версионированных сущностей на PostgreSQL 18: три таблицы (`entity`, `log`, `secret`), целостность, квартиры (арендаторы) и права проверяет база (триггеры и RLS), поверх — цепочки `me.Класс(фильтр).Связь().rows()`. Дом: `setup(мастер-ключ, имя)` строит схему и выдаёт пропуск консьержа → `connect(pass)` — консьерж (`House`) → `open(ключ)`/`resume`/`accept` — корень квартиры жильца (`Room`, `me`); журнал — `LETOPIS_LOG` (M-LOG). Строгий режим: неизвестное имя (класс, поле, опция) и массовая правка без `{ all: true }` — отказ. Рантайм-зависимость одна — `postgres`; необязательные peer-зависимости: Zod 4 (`letopis/model`), `@electric-sql/pglite` и `@electric-sql/pglite-socket` (`setup(…, { pglite })` для разработки без PostgreSQL), `@modelcontextprotocol/server` (`letopis/mcp`). CLI `letopis`: `sync`, `types`, `load`, `maintain`, `mcp` (`lib/src/cli.ts`).

## Протокол
1. Модуль — по таблице «Модули»; входные файлы — сразу в Read, без обхода каталогов.
2. «Как работает X» — сначала трасса `docs/atlas/F-*.md` (якоря сверены на `0bb10f1`; MCP — только в карточке), затем код; решения и их причины — `lib/CHANGELOG.md` и `reports/ASSESSMENT.md`.
3. Карточка модуля подмешивается сама при Read его файла: инварианты, «что ещё менять», побочки, проверка. Перед опорой на неё — `node docs/atlas/atlas-stale.mjs --card M-<ID>`: строки, где упомянутое исчезло из кода или переехало.
4. Поиск — субагентом `atlas-scout`. Если всё же Explore/Plan — вставь в промпт нужные строки «Модули» и «Омонимы»: встроенные агенты не видят CLAUDE.md.
5. Ответ — со ссылками `путь:символ`, проверенными в этой сессии; поведение кода отделяй от планов в документах.
6. Не читай «Не читать».
7. Параллельные правки: модуль — единица write-scope; общие файлы правит один исполнитель.

## Процессы и режимы
| Процесс | Где | Режим | Вход |
|---|---|---|---|
| Примеры со снимками | `cd examples && npm run check` (`npm run snapshots` — записать) | каждый `examples/<раздел>/NN-имя.ts` запускается сам, вывод сверяется со снимком `examples/_snapshots/`; база — `ENTITY_DSN`; сайт `guide/` их только читает; unit-тестов нет — правило владельца (CLAUDE.md); устройство — M-EXAMPLES | `examples/run.ts` |
| Сверка документов | `cd lib && npm run check:docs` | без БД: версия, ссылки и якоря, контракт API, шаг версии, ревизия, нумерация и оглавление README, `ops` (таблицы операторов == `lib/src/ops.ts`; обновить — `npm run ops:tables`), `literals` и `messages` (тексты ошибок — только ключи каталога `lib/src/messages`); полный список — M-RELEASE | `lib/scripts/check-docs.mjs` |
| Шаг версии | `cd lib && npm run check:semver` (`-- --release` — в release.yml) | контракт API и ревизия движка против тега прошлого выпуска; шаг не меньше нужного (README, «Версии и совместимость»); входит в `check:docs` | `lib/scripts/check-semver.mjs` |
| Проверка перед выпуском | `cd lib && npm run prerelease` (база — `ENTITY_DSN`) | шаги по очереди: typecheck, check:docs, typecheck сайта и примеров, примеры со снимками, ER, покрытие, сборка сайта, песочница, сборка `lib`, программа памятки (`cheatsheet`), резервная копия (`backup`), сценарии четырёх сервисов, `soak` 15 минут, `check:package` с живым прогоном; первый красный шаг останавливает прогон (`--only=шаг` — повтор, `--skip=шаг` — пропуск); итог — таблица в `checkpoint.md` каталога логов или в файле `--report` | `lib/scripts/prerelease.mjs` |
| Долгий прогон | `cd lib && npm run soak` (`SOAK_HOURS`, по умолчанию 24; `0.25` — шаг prerelease) | смешанная нагрузка одного процесса: заказ и `inc` суммы магазина одним планом, `inc` счётчиков, читатели, подписки, `maintain()` раз в минуту, консьерж: вход по паролю, коду и токену с выходом `closeAll()`, приглашения, `as()`; заведение и удаление классов; в конце сверка журнала запросом; база — `ENTITY_DSN` (мастер-ключ), дом `m_soak` строится заново; замеры → results/soak.csv, критерии §7.7 → results/soak.md (каталог — `SOAK_OUT`); код 1 — критерий нарушен | `lib/bench/soak.mjs` |
| Проверка пакета | `cd lib && npm run check:package` | тарбол → чистая папка → импорт экспортов из контракта; живой прогон на `ENTITY_DSN` (без `LETOPIS_PKG_LIVE` — если база отвечает; `=1` — обязателен, `=0` — без него) | `lib/scripts/check-package.mjs` |
| GitHub Actions | `.github/workflows/` | ci — push в dev и PR в dev и main: `test` (typecheck, `npm audit --include=dev`, check:docs с check:semver, check:package без живого прогона), `guide` (сайт: typecheck, ER, покрытие, генераторы, термины), `live` (`prerelease --skip=soak` на PostgreSQL 18); Node — из `.nvmrc`; tag — push в main; release — published (check:semver, npm, dist-tag `next` для версий с дефисом, проверка пакета из реестра) | `docs/atlas/F-RELEASE.md` |

## Модули
Карточка — `.claude/rules/atlas/<ID>.md`.
| ID | Суть | Вход |
|---|---|---|
| M-ENGINE | таблицы, роли, триггеры, классы, `merge`, `inc`, каскад, неизменный ключ и класс строки, журнал, коды ошибок, ревизия движка | `lib/sql/10-core.sql`, `lib/sql/15-errors.sql`, `lib/sql/40-class.sql`, `lib/sql/60-write.sql`, `lib/sql/99-revision.sql` |
| M-VALIDATE | v5, JSON Schema → jsonpath в базе (валидатор на TypeScript — M-MODEL) | `lib/sql/30-validate.sql` |
| M-ACCESS | сторона базы: контекст, сессии, RLS, ACL, ключи и вход в SQL; `acl.ts` | `lib/sql/20-context.sql`, `lib/sql/50-acl.sql`, `lib/sql/80-auth.sql`, `lib/src/acl.ts` |
| M-HOUSE | дом на стороне Node: консьерж `connect(pass)`, квартиры, ключи, приглашения, почтальон, удаление аккаунтов, хэши секретов | `lib/src/house.ts`, `lib/src/auth.ts`, `lib/src/token-hash.ts` |
| M-MODEL | `letopis/model`, реестр, CLI, валидатор и JSON Schema на TypeScript | `lib/src/model.ts`, `lib/src/registry.ts`, `lib/src/sync.ts`, `lib/src/cli.ts`, `lib/src/validate.ts`, `lib/src/jsonschema.ts` |
| M-QUERY | `find_ids()`, срез `log_refs_at`, построитель чтения, проверка имён полей, `versions` | `lib/sql/70-read.sql`, `lib/src/sql.ts`, `lib/src/ops.ts` |
| M-WRITE | планы, батч, транзакции, отказы строгого режима, загрузчик | `lib/src/write.ts`, `lib/src/tx.ts`, `lib/src/load.ts` |
| M-API | ядро подключения `openDb`, фасад db, Proxy цепочек, ошибки, каталог сообщений, строгие типы цепочек, `loose` | `lib/src/index.ts`, `lib/src/core.ts`, `lib/src/chain.ts`, `lib/src/errors.ts`, `lib/src/typed.ts` |
| M-LOG | журнал: события, уровни, `LETOPIS_LOG`, маскировка секретов; «как добавить событие» | `lib/src/log.ts`, `lib/src/messages/log.ts` |
| M-TIME | история, подписка, кэш результатов, режимы сигналов, `maintain` | `lib/sql/90-time.sql`, `lib/src/watch.ts`, `lib/src/admin.ts`, `lib/src/cache.ts`, `lib/src/signals.ts` |
| M-BOOTSTRAP | дом: `setup()`, `demolish()`, установщик, пропуск консьержа, PGlite, TLS, штамп движка в схеме | `lib/src/up.ts`, `lib/src/pglite.ts`, `lib/src/tls.ts`, `db/apply.mjs` |
| M-SEEDS | системный сид, демо-домен | `lib/sql/95-seed.system.sql`, `lib/src/demo/booking.ts`, `lib/sql/seed.booking.sql`, `lib/scripts/gen-seed-booking.mjs` |
| M-RELEASE | CI, тег, релиз, prerelease, check-docs, check-package, контракт API, памятка, резервная копия | `lib/scripts/prerelease.mjs`, `lib/scripts/check-docs.mjs`, `lib/scripts/check-package.mjs`, `lib/scripts/gen-api-contract.mjs`, `.github/workflows/` |
| M-EXAMPLES | исполняемые примеры со снимками — проверка проекта и её эталон: раннер, общие помощники, разделы, снимки | `examples/run.ts`, `examples/_runner/runner.ts`, `examples/_shared/example.ts` |
| M-BENCH | замеры, долгий прогон | `lib/bench/` |
| M-MCP | инструменты MCP: `letopis/mcp`, `letopis mcp`, описание модели `letopis_model` | `lib/src/mcp.ts`, `lib/src/describe.ts` |

Без карточек (решение владельца): сайт-руководство `guide/` (страницы, покрытие и генераторы — `guide/scripts/`; примеры со снимками он только читает — они в M-EXAMPLES, решение владельца 27.12.2026) и демо-сервисы `services/` (устройство — `services/<имя>/README.md`, сценарии — `services/<имя>/scenario.mjs`, стенд — `services/compose.yaml`).

## Омонимы
- `count()` — число сущностей последнего шага; число путей — `count({ paths: true })` (`lib/src/chain.ts:ChainCore`).
- `history` — свойство класса `true`/`false`: вести ли журнал (`lib/sql/40-class.sql`); чтение истории — `versions()`, `asOf()`.
- удаление аккаунта — не глагол цепочки (`purge()` нет): консьерж `db.deleteAccount(account)`, жилец `me.deleteAccount()` (`lib/sql/80-auth.sql:account_delete`); удаление квартиры — `me.deleteTenant()`.
- `account` — аккаунт жильца, один на весь дом; квартира (`tenant`) — где он сейчас работает; переход в другую квартиру — новый вход (`House.open`, `House.in`/`as` у консьержа), шага цепочки `.account()` нет — это имя ищется среди классов и ролей.
- `connect` — в пакете только `connect(pass)` консьержа (`lib/src/house.ts:connect`); прежнее подключение по строке и ключу — внутреннее `lib/src/core.ts:openDb`.
- `LOCK`, замок — строки-замки `secret` вида `LOCK` (семейство класса, `maintain`: `lib/sql/60-write.sql:lock_row`, `:lock_try`); `lock()` транзакции `me.begin()` (не шаг цепочки) — пользовательская advisory-блокировка; у самого `me` — отказ `tx_required`.
- `cache` — кэш результатов: `.cache()` в цепочке, `connect(pass, { cache })` (опция подключения), `me.cache` — у корня квартиры (`lib/src/core.ts:DbCore`; у консьержа `House` поля `cache` нет), свойство класса `cache { ttl }`; `meta` — свободные метаданные класса и связи в реестре, база их не толкует.

## Общие файлы
- `lib/src/types.ts` — общие типы, списки методов цепочки, корня и батча (`CHAIN_METHODS`, `DB_METHODS`, `BATCH_METHODS`), `DDL_REVISION`; правит один исполнитель.
- `lib/package.json` — версия (обязана совпадать с верхней записью CHANGELOG и `package-lock.json`), scripts, `files`, `exports`; `lib/tsconfig.json` (проверка типов `src` и `bench`), `lib/tsconfig.build.json` (сборка `src`).
- `.gitignore`, `.gitattributes`, `LICENSE` == `lib/LICENSE`.

## Сквозные правила
- Деплой (CLAUDE.md): пуш только в dev → PR dev→main → merge → тег (tag.yml) → публикация Release → npm. Выпуск — только по команде владельца.
- Утверждения о поведении — только по коду; история решений — `lib/CHANGELOG.md`, оценка готовности 4.0 — `reports/ASSESSMENT.md`, старые планы `reports/PLAN-LETOPIS-*.md` — история.
- Новое поведение и исправленная ошибка — в том же PR программой, которая без правки падает (пример со снимком, шаг сценария сервиса или блок памятки); существующий снимок меняется только с согласия владельца и отдельным PR (M-EXAMPLES).
- Атлас (карточки, трассы, этот файл) обновляет только скилл `atlas-sync` по команде владельца. В одном коммите с кодом — контракт API (`cd lib && npm run api:contract`), если изменились экспорты, методы или тексты ошибок; связность ловит `cd lib && npm run check:docs`.
- Документация пакета — `lib/README.md`, `lib/AGENT-CHEATSHEET.md`, `lib/llms.txt`, только на русском и только о нынешней версии: прошлые версии и совместимость с ними не описываются (история — `lib/CHANGELOG.md`).

## Трассы
`docs/atlas/F-*.md`, якоря сверены на `0bb10f1`: F-READ (чтение), F-WRITE и F-DELETE (запись и удаление), F-ACCESS и F-AUTH (права и вход), F-WATCH (подписка, кэш), F-BOOT (`setup()` и `connect(pass)`), F-RELEASE (от коммита до npm). Сторож карты: `node docs/atlas/atlas-stale.mjs` (`--card M-<ID>`, `--full`, `--json`).

## Документы
| Документ | Что это | Как читать |
|---|---|---|
| `reports/ASSESSMENT.md` | оценка готовности 4.0 к промышленной эксплуатации (15.12.2026) | по разделам |
| `reports/PLAN-LETOPIS-2.0.md` | план 2.0 (история): правила версий, долгий прогон, строгий режим | §2 решения владельца |
| `lib/README.md` | руководство: дом по шагам, модель, запись, чтение, удаление, транзакции | по оглавлению; «Справочник API» (в нём «Зарезервированные имена»), «Ошибки» |
| `lib/AGENT-CHEATSHEET.md`, `lib/llms.txt` | шпаргалка и указатель для агента-пользователя пакета (входят в пакет) | целиком |
| `lib/CHANGELOG.md` | история версий; версия = `lib/package.json` | grep `## \[` |
| `lib/api-contract.json` | машинный контракт API, генерируется (`npm run api:contract`) | grep имени |
| `BACKLOG.md` | бэклог | по заголовку |

## Не читать
`lib/node_modules/`, `lib/dist/` (сборка), `lib/package-lock.json`, `reports/` кроме `ASSESSMENT.md`, `PLAN-LETOPIS-1.0.md`, `PLAN-LETOPIS-1.1.md`, `PLAN-LETOPIS-2.0.md`, `PROPOSAL-SVOD.md`, `PROPOSAL-SVITOK.md`, `ZAPIS-CONCEPT.md` (`01–08`, `raw/` — приложения оценки 0.21.0 от 2026-09-24, к 4.x не относятся), `examples/_snapshots/` (читать только снимок нужного примера), `examples/package-lock.json`, `.env` (секреты другого проекта), `RESEARCH.md` (исторический, проект под старым именем entity-chain).
