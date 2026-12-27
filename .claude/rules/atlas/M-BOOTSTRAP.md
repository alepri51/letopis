---
paths:
  - 'lib/src/up.ts'
  - 'lib/src/{pglite,tls}.ts'
  - 'db/apply.mjs'
synced: 0bb10f1
---
# M-BOOTSTRAP — дом: setup(), demolish(), install(), штамп движка, пропуск консьержа, PGlite, TLS

**Инварианты и грабли**
- Имя дома → схема `v2.<имя>`, роль консьержа `letopis_c_<имя>`, служебная роль дома `letopis_a_<имя>` (`@APP@`; >63 байт — хэш; `houseNames`). Роли — объекты кластера: дом с тем же именем в другой базе сервера — отказ `boot.house_elsewhere` до изменений; `demolish()` их не удаляет.
- `install()` — две транзакции под advisory-блокировками (пары int4). Общая часть (роли, членство установщика, pgcrypto, `usage` на его схему) — под `hashtext('letopis')`, `hashtext('install')`: новый оператор над объектами базы или кластера — туда (иначе `tuple concurrently updated`); гонка из другой базы — `23505`. Накат схемы — под `lockSchema` (ключ — имя схемы): ревизия `found` (по ней `created`), ядро, сиды. `ensureLogin` берёт блокировку `install`.
- Миграций, `upgrade`, `fresh` нет: дом другой ревизии не обновляется. `build()` до изменений: ревизия выше `DDL_REVISION` — `boot.schema_newer`; ниже `FIRST_REVISION` (12) или без штампа — `refuseOld` (`boot.schema_old`, подсказка `demolish()`). `connect()` (`lib/src/core.ts`) зовёт `refuseOld` до входа по ключу, на новее — только предупреждает.
- Установщику с `CREATEROLE` без суперпользователя нужен ADMIN на роль владельца, иначе `boot.owner_no_admin`; он состоит в ней `inherit false, set true`: что требует прав владельца — под `set local role` (`ANALYZE`, поиск зарезервированных хабов, `concierge_pass`, `bootstrap_service`).
- Пропуск консьержа (`makePass`: DSN роли + `letopis_schema`, `letopis_key`) хранится в доме зашифрованным (AES-256-GCM, ключ scrypt из пароля мастер-ключа или `PGPASSWORD`); пароля нет — открыто и `boot.pass_unsealed`. Другой мастер-ключ без `rotate` — `boot.pass_sealed`. Выпуск пропуска — под сессионной блокировкой `hashtext(schema:pass)` на отдельном соединении: параллельные `setup()` отдают один.
- `ensureLogin`: привилегированную роль не трогает (`boot.login_privileged`), пароль уходит проверочным значением SCRAM, 42501 на grant — `boot.login_grant_denied`.
- Тексты — ключи раздела `boot` (`lib/src/messages/boot.ts`): с кодом — `lerr`, без — `Error` с префиксом `letopis.setup:`. Ошибки файлов ядра и сидов — с именем файла.
- Имя схемы в SQL — только `quoteIdent`: в нём точка, а `sql(name)` postgres.js режет по ней.
- `setup()` штамп не сверяет: дом той же ревизии от новой версии старый пакет молча вернёт к прежним функциям; предупреждает только `connect()` (`stampDrift`, решение a8a9f51).

**Что ещё менять вместе**
- Новая подстановка `@ИМЯ@` → `vars` в `install()` и таблица в `lib/sql/README.md`.
- Новый файл ядра → имя по шаблону `engineFiles` (иначе пропустит, в хэш не войдёт), порядок — `lib/sql/README.md`; `revoke … from public` там же.
- Новая ревизия → `DDL_REVISION` и `ddl_revision` в `99-revision.sql`; несовместимая — `FIRST_REVISION` (только в мажоре, `lib/README.md`, «Версии и совместимость»).
- Новая опция `setup()` → `SetupOptions`, `SETUP_OPTIONS`, проброс в `build()`; переименование опций или полей `SetupResult` → `db/apply.mjs` (поимённо; никто не зовёт — поломка не всплывёт) и `docs/atlas/F-BOOT.md`.
- Раскладка сборки: `SQL_DIR` и package.json штампа — относительно модуля (`lib/tsconfig.build.json`), sql — в `files` пакета.

**Состояние и побочки**
- Хэш штампа меняет правка любого файла ядра (`engineFiles`, и `95-seed.system.sql`) и разделов `sql-*` `lib/src/messages`; сиды не входят.
- Новый ключ консьержа (`bootstrap_service`) и пароль роли — на первом `setup()`, при `rotate` или неоткрываемом пропуске; `concierge_pass` гасит прежние ключи и сессии консьержа. Открытый пропуск следующий `setup()` шифрует.
- `timeouts` → `alter role … set` роли консьержа (60 с, 30 с, 2 мин; `false` — снять); проверка до наката.
- `models` пишет консьерж (`connect(pass)` + `syncModels`) после закрытия своего соединения.
- `tlsRisk` (`lib/src/tls.ts`): сервер в сети и TLS без проверки сертификата — `api.connect_tls` в `warnings` `setup()` и в `connect()`.
- `setup({ pglite })` оставляет PGlite работать (сокет `127.0.0.1`, без `dataDir` — в памяти): пропуск с `letopis_bypass=1` под новый порт, предупреждение `boot.pglite_no_rls`, без `timeouts`; остановить — `r.pglite.close()` (при ошибке — сам).

**Неимпортные связи**
- Комментарий схемы `letopis ddl_revision=N engine=<версия> sql=<хэш>` пишет `lib/sql/99-revision.sql` (`@ENGINE_VERSION@`, `@ENGINE_SQL@`); разбирают регэкспами `schemaRevision`, `stampDrift`, `connect()` в `lib/src/core.ts` и `lib/scripts/check-docs.mjs` (ревизия = `DDL_REVISION`). Меняешь формат — правь всех; без `engine=` — `boot.stamp_unknown`.
- `db/apply.mjs` грузит `lib/src/index.ts` (иначе сборку): `--fresh` — `demolish` и `setup`, `--demolish`, `--rotate`, `--default-rule`; печатает JSON с `pass` (секрет).

**Проверка**
- Примеры со снимками (`examples/README.md`): `examples/install/` 01–07 (дом, опции, PGlite, штамп, `boot.schema_old`, `rotate`, `demolish`, мастер-ключ без суперюзера); `examples/security/02-timeouts.ts`, `examples/security/04-secrets.ts` (шифрование пропуска, `boot.pass_sealed`, TLS).
- Сигналы: предупреждение `connect()` (`stampDrift`); `SetupResult.warnings` (PostgreSQL ниже 18.2, без статистики, зарезервированные хабы, TLS, открытый пропуск)

**Точки входа**
- `lib/src/up.ts:setup` — построить или достроить дом, пропуск
- `lib/src/up.ts:demolish` — снос дома и ролей
- `lib/src/up.ts:install` — накат ядра и сидов
- `lib/src/up.ts:conciergePass` — пропуск по мастер-ключу (CLI)
- `lib/src/up.ts:stampDrift` — штамп против файлов пакета
- `lib/src/pglite.ts:startPglite` — PGlite
- `lib/src/tls.ts:tlsRisk` — TLS без проверки сертификата
- `lib/sql/95-seed.system.sql:bootstrap_service` — аккаунт и ключ консьержа

**Не здесь**
- Системный сид → M-SEEDS; файлы ядра → M-ENGINE; сигналы → M-TIME; `connect()` (ядро), `checkOptions` → M-API; консьерж → M-HOUSE; журнал → M-LOG.
