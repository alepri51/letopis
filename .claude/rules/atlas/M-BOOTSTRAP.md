---
paths:
  - 'lib/src/up.ts'
  - 'lib/src/{pglite,tls}.ts'
  - 'db/apply.mjs'
synced: 0bb10f1
---
# M-BOOTSTRAP — дом: setup(), demolish(), install(), штамп движка, пропуск консьержа, PGlite, TLS

**Инварианты и грабли**
- Имя дома → схема `v2.<имя>`, роль консьержа `letopis_c_<имя>`, служебная роль дома `letopis_a_<имя>` (`@APP@`; имя ≤ 41 знака, `houseNames`). Роли — объекты кластера; их держит дом того же имени в другой базе, а в этой базе дома нет — отказ `boot.house_elsewhere` до изменений (копию дома в другой базе `setup()` примет — `rotate` на ней ломает пропуск живого дома). `demolish()` роли удаляет, кроме занятых таким домом.
- `install()` — две транзакции под advisory-блокировками (пары int4). Общая часть (роли, членство установщика, pgcrypto, `usage` на его схему) — под `hashtext('letopis')`, `hashtext('install')`: новый оператор над объектами базы или кластера — туда (иначе `tuple concurrently updated`); гонка из другой базы — `23505`. Накат схемы — под `lockSchema` (ключ — имя схемы): ревизия `found` (по ней `created`), ядро, сиды. `ensureLogin` берёт блокировку `install`.
- Миграций, `upgrade`, `fresh` нет. `build()` до изменений: ревизия выше `DDL_REVISION` — `boot.schema_newer` («обновите пакет»: дом новее библиотеки, сносить нельзя); ниже `FIRST_REVISION` (12) или без штампа — `refuseOld` (`boot.schema_old`, подсказка `demolish()`). `open()` (`lib/src/core.ts`) зовёт `refuseOld` до входа по ключу, на новее — только предупреждает.
- Установщику с `CREATEROLE` без суперпользователя нужен ADMIN на роль владельца, иначе `boot.owner_no_admin`; он состоит в ней `inherit false, set true`: что требует прав владельца — под `set local role` (`ANALYZE`, поиск зарезервированных хабов, `concierge_pass`, `bootstrap_service`).
- Пропуск консьержа (`makePass`: DSN роли + `letopis_schema`, `letopis_key`) хранится в доме зашифрованным (AES-256-GCM, ключ — scrypt пароля мастер-ключа или `PGPASSWORD`); пароля нет — открыто и `boot.pass_unsealed`. Другой мастер-ключ без `rotate` — `boot.pass_sealed`. Выпуск пропуска — под сессионной блокировкой `hashtext(schema:pass)` на отдельном соединении: параллельные `setup()` отдают один.
- `ensureLogin`: привилегированную роль не трогает (`boot.login_privileged`), пароль уходит проверочным значением SCRAM, 42501 на grant — `boot.login_grant_denied`.
- Тексты — ключи раздела `boot` (`lib/src/messages/boot.ts`): с кодом — `lerr`, без — `Error` с префиксом `letopis.setup:`. Ошибки файлов ядра и сидов — с именем файла; `boot.unknown_marker` ядра — без него (`substitute` до `try`).
- Имя схемы в SQL — только `quoteIdent`: в нём точка, а `sql(name)` postgres.js режет по ней.
- `setup()` штамп не сверяет: дом той же ревизии от новой версии старый пакет молча вернёт к прежним функциям; предупреждает только подключение (`stampDrift`, a8a9f51).

**Что ещё менять вместе**
- Новая подстановка `@ИМЯ@` → `vars` в `install()` и таблица в `lib/sql/README.md`.
- Новый файл ядра → имя по шаблону `engineFiles` (иначе пропустит), порядок — `lib/sql/README.md`; в самом файле — `revoke … from public` на новые функции.
- Новая ревизия → `DDL_REVISION`, `ddl_revision` в `99-revision.sql` и `FIRST_REVISION` (миграций нет — `check:docs` требует равенства).
- Новая опция `setup()` → `SetupOptions`, `SETUP_OPTIONS`, проброс в `build()`; переименование опций или полей `SetupResult` → `db/apply.mjs` (поимённо, поломка не всплывёт) и `docs/atlas/F-BOOT.md`.
- Раскладка сборки: `SQL_DIR` и package.json штампа — относительно модуля, sql — в `files` пакета.

**Состояние и побочки**
- Хэш штампа меняет правка любого файла ядра (`engineFiles`, и `95-seed.system.sql`) и в разделах `sql-*` `lib/src/messages` — ключей, `code`, `ru` (`sqlCatalog`; `hint` и комментарии — нет); сиды — нет.
- Новый ключ консьержа (`bootstrap_service`) и пароль роли — на первом `setup()` и при `rotate` (не при `boot.pass_sealed`); `concierge_pass` гасит прежние ключи и сессии консьержа. Открытый пропуск следующий `setup()` шифрует.
- `timeouts` → `alter role … set` роли консьержа (60 с, 30 с, 2 мин; `false` — снять).
- `models` пишет консьерж (`connect(pass)` + `syncModels`) после закрытия своего соединения.
- `tlsRisk` (`lib/src/tls.ts`): сервер в сети и TLS без проверки сертификата — `api.connect_tls` в `warnings` `setup()` и в `connect()`.
- `setup({ pglite })` оставляет PGlite работать (без `dataDir` — в памяти): пропуск с `letopis_bypass=1` под новый порт, `boot.pglite_no_rls`, без `timeouts`; остановить — `r.pglite.close()`.

**Неимпортные связи**
- Комментарий схемы `letopis ddl_revision=N engine=<версия> sql=<хэш>` пишет `lib/sql/99-revision.sql` (`@ENGINE_VERSION@`, `@ENGINE_SQL@`); разбирают регэкспами `schemaRevision`, `stampDrift`, `open()` в `lib/src/core.ts`, `lib/scripts/check-docs.mjs`, снимки (`examples/_runner/runner.ts`, `sql=`) и `examples/install/05-engine-stamp.ts`. Меняешь формат — правь всех; без `engine=` — `boot.stamp_unknown`.
- `db/apply.mjs` грузит `lib/src/index.ts` (иначе сборку): `--fresh` — `demolish` и `setup`, `--demolish`, `--rotate`, `--default-rule`; печатает JSON с `pass` (секрет).

**Проверка**
- Примеры со снимками (`examples/README.md`): `examples/install/` 01–07; `examples/security/02-timeouts.ts`, `examples/security/04-secrets.ts` (пропуск, TLS).
- Сигналы: предупреждение `stampDrift` при подключении; `SetupResult.warnings`.

**Точки входа**
- `lib/src/up.ts:setup` — построить дом, пропуск
- `lib/src/up.ts:demolish` — снос дома и ролей
- `lib/src/up.ts:install` — накат ядра и сидов
- `lib/src/up.ts:conciergePass` — пропуск для CLI
- `lib/src/up.ts:stampDrift` — штамп против файлов пакета
- `lib/src/pglite.ts:startPglite` — PGlite
- `lib/src/tls.ts:tlsRisk` — TLS без проверки сертификата
- `lib/sql/95-seed.system.sql:bootstrap_service` — аккаунт и ключ консьержа

**Не здесь**
- Системный сид → M-SEEDS; файлы ядра — владельцы по `paths:` (M-ENGINE — 10, 15, 40, 60, 99); сигналы → M-TIME; `connect()` (ядро), `checkOptions` → M-API; консьерж → M-HOUSE; журнал → M-LOG.
