---
paths:
  - 'lib/src/log.ts'
  - 'lib/src/messages/log.ts'
synced: 0bb10f1
---
# M-LOG — журнал letopis: события операций в логгер приложения, уровни, маскировка; как добавить событие

**Инварианты и грабли**
- Секрет в журнал не попадает. Строки события (`msg`, `chain`, `detail`, `ctx`) идут через `maskText` (учётка в строке подключения, `password=`, `letopis_key=`, `letopis_bypass=`, `password '…'` в SQL, ключи `lts_…`); `detail` и `ctx` — через `Log.clean`: поле с именем секрета (`SECRET_KEY` и `redact`) — `'***'`, строка ≤ 1000, глубина ≤ 6, массив ≤ 50, ключей ≤ 100. Строку подключения — только `maskDsn` (схема, хост, база), текст чужой ошибки — `safeErrorText`, текст SQL — `sqlText`; значения параметров SQL — только их числом. Событие мимо `Log.build` — утечка.
- Ошибка PostgreSQL в событии — только SQLSTATE и имена объектов схемы (`pgNames`, текст `log.db_error`): её текст, DETAIL, WHERE и HINT несут данные. DETAIL и HINT — полем `db`, только с `logDbDetail` и порогом `debug`. У ошибки letopis параметры `value`, `text` и поле `data` строк в `detail` — `'***'`.
- Уровень — из `LOG_EVENTS` (или `fields.level`). Событие `error` — только `Log.error`: штатный отказ (`EXPECTED_CODES`, нарушения данных) — `warn`; одна ошибка — одно событие (`logged`), сколько бы обёрток её ни пробросили.
- Дорогие поля (`chainText`, `detail`) — после `log.wants(событие)`; но `traced` и `instrument` собирают поля (`done`, `spec`) до порога: текст `me.sql` строится и на `info`. Выключенный журнал (`NOLOG`, порог `off`) — `traced`, `guarded`, `instrument` отдают сам вызов без обёртки.
- Сбой логгера или сборки события операцию не ломает: событие пропускается; сбой сборки — молча, сбой самого логгера — в stderr один раз на процесс (`log.logger_failed`); отказ промиса логгера тоже ловится.
- Событие записи (`WRITE_EVENTS`) учитывает `log.mark` до проверки порога: по этому счётчику `tx.commit` в `me.begin()` идёт уровнем `info` с `detail.writes`. `traced` и `instrument` зовут `mark` сами, прямой `emit` — нет (образец — терминал записи в `lib/src/chain.ts`).
- Приёмник и порог выбирает `makeLog` один раз: опции `log`, `logLevel`, `redact`, `logDbDetail` у `connect()`/`setup()`, иначе `LETOPIS_LOG` (`envLevel`: уровень; `1`, `true` и прочее непустое — `info`; пусто, `0`, `false`, `no`, `off` — журнала нет). Нет ни того, ни другого — `NOLOG`. Неверная опция — `invalid_data` (`log.bad_*`) до подключения. Производные фасады — `child()`: тот же приёмник и порог.
- Подробность SQL: событие `sql` (`debug`) дают только соединения, обёрнутые `traceSql` при создании (порог `debug` на момент `connect()`/`setup()`): текст одной строкой (`sqlText` ≤ 2000, но `detail` режет `clean` — в событии ≤ 1000), число параметров, строк, SQLSTATE отказа, `ctx` из `withCtx`. Новый пул или соединение мимо `traceSql` событий `sql` не даёт. `me.sql` пишет ещё `raw`.

**Что ещё менять вместе** — новое событие
- Имя, уровень и `ru` — запись `LOG_EVENTS` (`lib/src/messages/log.ts`), `LogEventName` выводится сам; событие пишет данные — ещё `WRITE_EVENTS`.
- Место вызова: операция — `traced(log, 'имя', { op }, fn, done)` (время, `slowMs` → `api.slow_op`, `error`); синхронный шаг — `guarded`; методы объекта API — `instrument` со spec (как `lib/src/acl.ts:ACL_LOG`); иначе `if (log.wants(…)) log.emit(…)`. Предупреждение — `lwarn(ключ, …, { log })` (`lib/src/errors.ts`): событие `warning` или `console.warn`.
- Таблицы «Основные события» — README «Логирование» (`lib/README.md`) и `guide/pages/logging/index.md`; основные имена — ещё в JSDoc `LOG_EVENTS`: он печатается в справочник сайта, свежесть проверяет `gen-api.ts --check` (CI `guide`); таблицы сверяются руками.
- Новое поле события — `LogEvent` (`lib/src/types.ts`), `Log.build`, README («**Событие** — объект») и «Формат события» сайта. Новая опция — `LogOptions`, `makeLog` и его вызовы с опциями поимённо (`lib/src/core.ts:openDb`, `lib/src/up.ts:setup` — без них опция молча не действует), `CONNECT_OPTIONS`/`HOUSE_OPTIONS`/`SETUP_OPTIONS`, ключ `log.bad_*`, таблица опций README, пункты `connect.*`/`setup.*` в `guide/coverage/api-docs.ts` и `covers` примера.
- Имён событий в `lib/api-contract.json` нет: `cd lib && npm run api:contract` — когда тронуты экспорты, методы, коды или тексты ошибок `letopis…:` (тексты `log.bad_*` в контракт не входят); затем `npm run check:docs`.

**Состояние и побочки**
- env `LETOPIS_LOG`: `makeLog` читает при каждом подключении, `envLog` (кэш по значению) — для мест без подключения, через `setEnvWarnSink` — и для `lwarn`. CLI `--log` — `stderrLog`. stderr: JSON-строки событий (`LETOPIS_LOG` без `log`) и `log.logger_failed`.
- Модуль: `logged`, `loggerFailed`, счётчик меток `nextTx` (`b…` — `me.begin()`, `t…` — `transaction()`), `ctxStore`.

**Неимпортные связи**
- `KV_PASSWORD` ↔ параметры пропуска (`letopis_key`, `letopis_bypass`; M-BOOTSTRAP, M-HOUSE): новый секретный параметр — сюда же. `LOG_EVENTS` в `MESSAGES` не входит, записи `log.*` — входят (`lib/src/messages/index.ts`).

**Проверка**
- `examples/logging/01-log.ts` (вход, запись, удаление, квартиры, маскировка, `LOG_EVENTS`) и `examples/logging/02-consumer.ts` (`ctx`, `logDbDetail`, `slowMs`, `ping`), снимки `examples/_snapshots/logging/`: `cd examples && npx tsx run.ts logging --check` (`ENTITY_DSN` — свой PostgreSQL 18) или `npm run prerelease` в `lib`. Новое событие или маскировку закрепить шагом примера со снимком.

**Точки входа**
- `lib/src/log.ts:makeLog` — логгер по опциям и `LETOPIS_LOG`
- `lib/src/log.ts:traced` — операция с событием и ошибкой; `lib/src/log.ts:instrument` — обёртка объекта API
- `lib/src/log.ts:maskText` — маскировка строк; `lib/src/log.ts:traceSql` — события `sql`
- `lib/src/messages/log.ts:LOG_EVENTS` — каталог событий

**Не здесь**
- Подключение и фасад, где ставятся обёртки (`lib/src/core.ts`), → M-API; события входа и квартир → M-HOUSE; журнал данных (таблица `log`) → M-ENGINE.
