---
paths:
  - 'lib/src/{index,errors,chain,typed,internal,core}.ts'
  - 'lib/src/messages/{access,api,boot,codes,index,mcp,model,query,sql-access,sql-core,sql-time,sql-write,time,types,write}.ts'
synced: 0bb10f1
---
# M-API — вход пакета, ядро подключения (openDb, фасад db), цепочки (Proxy), батч, ошибки

`lib/src/index.ts` — только экспорты; `openDb` (`lib/src/core.ts`) зовёт консьерж `connect(pass)` (`lib/src/house.ts`).

**Инварианты и грабли**
- `openDb` сверяет ревизию схемы до входа по ключу (`login_apikey`) и других вызовов функций схемы: ниже `FIRST_REVISION` или без штампа — `invalid_data` (`boot.schema_old`, `refuseOld`, `lib/src/up.ts`); выше `DDL_REVISION` — предупреждение `api.schema_newer` и подключение; иначе — сверка штампа движка (`stampDrift`).
- Роль с обходом RLS (суперпользователь, BYPASSRLS, член владельца) — только с `allowBypassRls` (иначе `api.connect_bypass_rls`); консьерж задаёт его сам по `letopis_bypass=1` пропуска (PGlite). Роль только с `SET` — пул сразу ролью владельца (`connection.role`, #43). `Shared.allTenants` — любой обход; `Shared.admin` — обход и (суперпользователь или `SET`): только ему `load`, иначе `admin_required`. Второго пула нет.
- Фасад наружу — с `registerDb` (`lib/src/internal.ts`): корень и `begin()` — `makeDb`, корень квартиры (Proxy `wrapRoom`, `lib/src/house.ts`) — с `resident`; по `internalsOf(db)` (`allTenants`, `explicit`, `resident`, `log`) модули (`mcp.ts`, `acl.ts`, `sync.ts`) узнают свойства подключения; MCP (`checkCredentials`) отвергает чужой объект, консьержа (`isHouse`), обход, `begin()`.
- Реестр классов корня квартиры — свой на квартиру (`registryFor`); контекст ушёл из квартиры — `null`, прежний реестр не пустеет. Реестров не больше `limits.asRegistries` (`keep` вытесняет давний); фасад берёт реестр через `registryOf` на каждом шаге — вытесненный возвращается в карту (иначе не обновит `refresh()`).
- Корень консьержа: после простоя дольше минуты `ctx.before` (`runTx`, `ExplicitTx.open`) до операции зовёт `session_refresh()`: истёкшая — `no_session`. По `apiKey` `ctx.renew` обменивает ключ заново и повторяет операцию раз. Корень жильца (`roomOf`) `before`/`renew`/`after` не получает; его транзакции сверяют сессию (`txc.session`, `session_required`).
- После `close()` корня вызов фасадов — `api.closed` (`openOnly`), кроме `PASSIVE_MEMBERS` (`close`, `schema`, `token`, `tenant`, `registry`, `cache`).
- Модификатор выборки после глагола перед `rows`, `first`, `ids`, `count`, `paths` и в слоте — `invalid_query` до записи (`checkAfterVerb`; в батче — отметка `BatchEntry.loose` и отказ `run()`). `after()` перед `count()` и агрегатами — `invalid_query` (`afterNotPaged`).
- Метки `case '…':` и сравнения `prop === '…'` в `lib/src/chain.ts`, `lib/src/core.ts`, `lib/src/house.ts` (и члены `RoomExtra`, `HIDDEN`) — только имена из `RESERVED_CLASS_NAMES`: их собирает `check:docs` (`reserved`); прочие ветвления — `if`.
- Тексты ошибок, предупреждений и сообщений — только ключи каталога `lib/src/messages` (шапка `lib/src/messages/index.ts`): `lerr`, `lmsg`, `lwarn` (`lib/src/errors.ts`). `Section<'раздел'>` не пускает чужой префикс, `MsgKey` — опечатку; «— похожие: …» по `params.similar` `lerr` дописывает сам.
- Неизвестная опция (`connect`, `setup`, `load`, `watch` и др.) — `checkOptions` до прочих проверок: `invalid_data` с похожими; ключи — `*_OPTIONS` с `satisfies Record<keyof Опции, true>`.

**Что ещё менять вместе**
- Новое имя Proxy (метод цепочки, свойство корня или батча) — `CHAIN_METHODS`, `DB_METHODS` или `BATCH_METHODS` (`lib/src/types.ts`) и раздел «Зарезервированные имена» README; при накате список уходит в `reserved_names()` базы.
- Новый метод цепочки — `ChainCore`; отдаёт цепочку или строки класса — перегрузка в `TypedChain` и ключ `Retyped` (`lib/src/typed.ts`); терминал или агрегат — `checkAfterVerb`, считающий по всем объектам — `afterNotPaged`; глагол — `PlanOp` и исполнение (`lib/src/write.ts`, M-WRITE).
- Новый код ошибки — `ErrorCode` (`lib/src/messages/types.ts`), запись `codes.ts`, строка таблицы «Ошибки» README с якорем `<a id="код"></a>`, страница сайта (`cd guide && npx tsx scripts/gen-errors.ts`); код базы (`LTnnn`) — ещё `LT_NAMES` (`lib/src/errors.ts`) и `error_catalog()` (`lib/sql/15-errors.sql`).
- Изменились экспорты, методы или тексты ошибок — `cd lib && npm run api:contract` (`lib/api-contract.json`); удаление — без заглушки, `check:semver` потребует мажор.

**Неимпортные связи**
- Комментарий схемы `ddl_revision=N engine=… sql=…` пишет накат (`lib/sql/99-revision.sql`); `openDb` берёт ревизию регэкспом, штамп сверяет `stampDrift` (M-BOOTSTRAP). Формат менять вместе.
- Канал LISTEN — имя схемы (`sql.listen(opts.schema, …)`); туда же шлют база (`pg_notify('@SCHEMA_NAME@', …)`, `lib/sql/60-write.sql`) и `Notifier` (`lib/src/tx.ts`); разбирает `Signals.parse` (`lib/src/signals.ts`, M-TIME).

**Проверка**
- Примеры со снимками (`cd examples && npm run check -- <путь>`): `examples/install/05-engine-stamp.ts`, `examples/read/03-sort-pages-aggregates.ts`, `examples/write/05-batch-tags-reason.ts`, `examples/errors/01-api-errors.ts`; всё — `cd lib && npm run prerelease`.
- `cd lib && npm run typecheck`; `npm run check:docs` — `messages`, `literals`, `reserved`, `semver`.

**Точки входа**
- `lib/src/core.ts:openDb` — подключение, реестры, слушатель
- `lib/src/core.ts:makeDb` — фасад db: `begin`, `batch`, `load`, `sql`
- `lib/src/core.ts:roomOf` — корень квартиры на пуле консьержа
- `lib/src/chain.ts:makeChain` — Proxy цепочки, глаголы (`withOp`)
- `lib/src/chain.ts:makeBatch` — батч
- `lib/src/errors.ts:fromDbError` — ошибка базы → `LetopisError`
- `lib/src/errors.ts:lerr` — ошибка по ключу каталога
- `lib/src/internal.ts:registerDb` — канал фасада для модулей пакета

**Не здесь**
- Консьерж, квартиры, ключи (`house.ts`) → M-HOUSE; журнал (`log.ts`) → M-LOG; запись → M-WRITE; чтение → M-QUERY; сигналы, кэш, подписка, `maintain` → M-TIME; `auth`, `acl` → M-ACCESS; `setup()` и штамп → M-BOOTSTRAP; MCP → M-MCP.
