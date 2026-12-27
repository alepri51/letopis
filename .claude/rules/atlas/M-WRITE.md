---
paths:
  - 'lib/src/{write,tx,load}.ts'
synced: 0bb10f1
---
# M-WRITE — планы записи, транзакции, батч, загрузчик

**Инварианты и грабли**
- Строгий режим: `update()` и `delete({ confirm: true, expect })` без сужения целей (`narrowed`: фильтр, id, непустой `tags()`, `owner()`, `limit()` у шага глагола или раньше, `create`/`upsert` раньше; у `update` — ещё `data.id` при шаге без фильтра) — `write.no_filter` в `precheckPlan`, до первого оператора: батч проверяет все планы до первого (`makeBatch`), `me.begin()` цел; все строки — `{ all: true }`.
- Удаление и восстановление сверяются с тем, что видел пользователь: `delete({ confirm: true })` без `expect` и `all` — `write.confirm_without_expect`, `restore()` без них — `write.restore_without_expect`. `deleteOp` строит предпросмотр (`previewOf`) заново, блокирует замыкание каскада `for update` (`lockIds`) и сверяет ещё раз: расхождение — `write.preview_changed`. `restore` с `expect` передаёт базе номер версии (`restore(id, rev)`), отказ — по смыслу (`RestoreWhy`); `partial` — строки-пропуски.
- `updateOp` с целями, суженными не только по id (`idsOnly`), блокирует цели и перечитывает их: правятся строки, подходящие и после ожидания блокировки.
- После обрыва (`isConnectionError`) в соединение не шлют `rollback`, а при обрыве сокета (без `severity`; FATAL/PANIC — возвращают) не возвращают его в пул (`release`): postgres.js 3.4 роняет процесс `TypeError`. Поэтому `runTx` берёт `reserve()`, а не `sql.begin`; так же — `ExplicitTx.open` и загрузчик (`rollbackAfter`). `sql.begin` не применять. Транзакция `ExplicitTx`, простоявшая дольше `idle_in_transaction_session_timeout` роли, сама отвечает `write.tx_idle_closed` и соединение не трогает (`dead`).
- Причина (`letopis.reason`) — состояние транзакции: `useReason` ставит её, только если она меняется (`WriteCtx.cur`), в конце `execPlan` возвращает `w.reason`, `execBatch` — причину транзакции `w.txReason`. Одна причина — один оператор: другая режет группу вставок батча.
- Загрузчик пишет COPY от владельца схемы и сам повторяет проверки триггеров и RLS: `Account` только в System, конец `Tenant` у `member`, цели вне загрузки (каждый набор допустимых классов), владельцы, квартира, класс строки (`existing: 'update'` — только тот же класс, иначе `exists`). Шаблоны `pattern` код на TypeScript не исполняет (ReDoS; `leavesToDb`, M-MODEL): строки таких классов `checkInDb` сверяет запросом (`validate_data`) до COPY; не дошедшие до проверки — `Issues.unchecked` (текст «не меньше K», `complete: false`). У обычной записи полный список нарушений таких классов даёт `completeIssues`.
- Проверки пачек — по реестру, перечитанному после разделяемых `family_lock` корней классов порции; класс, удалённый до блокировки, — `invalid_class`. Реестр до блокировок (`reg0`) — для прохода 1.
- `existing: 'error'` (по умолчанию) — без запросов на пачку (кроме `checkInDb` и условий прав `acl_row_ok` при `{ as }`): занятый id ловят первичный ключ и `log_id_rev`, коды `exists`/`deleted` называет `explainTaken`.
- COPY — только через `copyLines`: postgres.js 3.4 теряет ошибку после конца потока.
- Первая заливка (`initialSession`) — одна транзакция под ACCESS EXCLUSIVE на `entity` и `log`: все запросы — через `InitialState.conn` (запрос из пула повис бы). Ключа, индексов и триггеров на время сессии нет: повтор id ловит `InitialState.ids`, остальное — ограничения в конце. Конвейер (`pipeline`) — только здесь: нарушение останавливает его; нашла база нарушение в прошлой пачке, а в готовой следующей есть строки для базы — причина `write.load_db_rules_unchecked` в `Issues.unchecked`. Обычный — по очереди (`writeBatch`).

**Что ещё менять вместе**
- Новый глагол → `PlanOp`, `precheckPlan`, `opCall` (порядок целей — `inTargetOrder`), `ChainCore` и `case` в `lib/src/chain.ts`, `CHAIN_METHODS`, `TypedChain`.
- Новый сужающий модификатор → `narrowed`, `write.no_filter`, перечни в `lib/README.md` (grep `all: true`).
- Новое правило в триггере или политике → копия в `check` и в конце `loadPortion`, для первой заливки — в `initialSession`.
- Новая колонка `entity`/`log` (`lib/sql/10-core.sql`) → `ENTITY_COLS`, `LOG_COLS`, COPY в `prepareBatch` и `historyWrite`, журнал в `flushBatch`, `rowJson`.
- Новый системный класс → `SYSTEM_CLASSES` и `write.load_not_empty`.
- Фиксация → и `runTx`, и `ExplicitTx.commit`: `letopis.changed` тем же конвейером, что `COMMIT` (обрыв — `commit_unknown`), затем `notifier?.add` и `onChanged`.

**Состояние и побочки**
- `setupSql` ставит токен хэшем (`secretParam`), а при `txLimits` — `statement_timeout` и `lock_timeout` транзакции; `TxContext.session` — проверка `session_required()` (иначе `no_session`).
- Журнал (`TxContext.log`): `tx.retry`, `tx.begin`, `tx.commit`, `tx.rollback`; `Notifier` — `signal.send`.
- Первая заливка: схема закрыта до фиксации; TRUNCATE и DDL в той же транзакции; `ANALYZE` всегда.
- Загрузчик: сигнал — `signal()` в своей транзакции, мимо `Notifier`; строки прав — `acl_bump()`; `ANALYZE` от 10 000 строк.

**Неимпортные связи**
- Причину ставит `setupSql` из `TxContext.reason`, а `WriteCtx.txReason` задают `lib/src/chain.ts` и `lib/src/core.ts`: разойдутся — `useReason` пропустит `set_config`.

**Проверка**
- `npm run prerelease` (живой PostgreSQL 18): `examples/write/`, `examples/delete/01-delete-cascade.ts`, `examples/delete/02-restore.ts`, `examples/errors/03-strict-mcp-errors.ts`, `examples/load/`, `examples/money/03-commit-unknown.ts` (обрыв на COMMIT), `examples/security/02-timeouts.ts`; сценарий `services/wallet/scenario.mjs`.

**Точки входа**
- `lib/src/write.ts:execPlan` — план одной транзакцией
- `lib/src/write.ts:execBatch` — батч
- `lib/src/tx.ts:runTx` — операция из пула с повторами
- `lib/src/tx.ts:ExplicitTx` — `me.begin()`
- `lib/src/load.ts:load` — загрузчик
- `lib/src/load.ts:initialSession` — первая заливка

**Не здесь**
- `merge`, `inc`, `family_lock`, `signal`, `delete_preview` → M-ENGINE; цепочки, коды ошибок, продление сессии (`TxContext.before`, `renew`) → M-API.
