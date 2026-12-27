---
paths:
  - 'lib/sql/90-time.sql'
  - 'lib/src/{watch,admin,cache,signals}.ts'
synced: 0bb10f1
---
# M-TIME — история, подписка, кэш, сигналы, обслуживание

**Инварианты и грабли**
- `maintain()` удаляет коды `OTP` (вход) и `OTP_CONTACT` (смена контакта) по общему шаблону вида `^OTP(_[A-Z0-9]{1,27})?$` и лишь истёкшие `INVITE` (погашенное хранит статус для `invite_view`). Новый вид кода (`lib/sql/80-auth.sql`) — под шаблон.
- У id с записью в журнале номер 1 всегда занят: версии не стираются, воскрешение продолжает номер от последней записи — на `log_id_rev` держится `existing: 'error'` загрузчика. Служебных записей в журнале нет: каждая строка — версия объекта. Журнал теряет версии только при удалении квартиры (`tenant_delete`, `lib/sql/80-auth.sql`); `account_remove` журнал не трогает.
- Последнюю запись журнала id берут `for update` все, кто продолжает историю: `last_version_visible` (restore) и `trg_entity_bi` (`lib/sql/60-write.sql`). Новая операция над историей id — под той же блокировкой; `restore` после ожидания перечитывает запись. `restore(id, p_rev)`: p_rev — увиденное надгробие, иное — `restore_stale`; объект жив — `restore_already` / `restore_id_taken`; без p_rev — `restore_not_deleted`.
- «Администратор» (`admin_role`) и роль под RLS (`targets_bad`) в функциях владельца определяются только по `session_role()` — роли SET ROLE, иначе входа. Там `current_user` — владелец, `session_user` — роль входа: привилегированный вход с `SET ROLE` на служебную роль дома (`letopis_a_<имя>`) сошёл бы за администратора.
- Сигнал — подсказка: NOTIFY в канал схемы шлёт любая роль, данных нет. По нему лишь будят подписку (`wakes`), сбрасывают кэш (`ResultCache.apply`) и пропуска прав, перечитывают ключ и реестр не чаще порога (`throttle`, `bucket` в `lib/src/core.ts`); карты счётчиков кэша ограничены (`bump`). Счётчик сессии заводит только снимок запроса (`ResultCache.watchSession`), сигнал `session:<тег>` меняет лишь заведённые и не удаляет их: иначе гашения чужих сессий копили бы запись на тег в каждом подключении.
- `maintain()` — порциями: `maintain(p_batch)` базы удаляет не больше p_batch строк одного вида (сессии → коды и приглашения → строки-замки семейств → счётчики входа `auth_throttle`), после полной порции — `more: true`; `more`, `deleted` — по удалённым, не найденным. `lib/src/admin.ts:maintain` зовёт снова (по 5000), каждая порция — своя транзакция с пределом `timeout` (по умолчанию нет; пределы роли консьержа не действуют); круг без удалений — конец. Один исполнитель — строка-замок `lock_try('@SCHEMA_NAME@:maintain')` (`lib/sql/60-write.sql`) в транзакции порции, не advisory (её ключ займёт посторонняя роль); работает за PgBouncer. Замок занят на первой порции — `skipped: true`, позже — отчёт. Очередь сигналов > 0,5 — `time.signal_queue` в логгер или `console.warn`. Журнал `maintain()` не трогает.

**Что ещё менять вместе**
- Новая функция владельца: перечень `alter function … owner` в конце `lib/sql/90-time.sql` (и `grant execute`, если её зовёт приложение); функции SECURITY DEFINER, доступные консьержу, — в снимке `examples/security/06-owner-functions-masks.ts` (в теле — проверка актора). Смена параметров — `drop function if exists` старой (`maintain(int)`).
- Формат нагрузки сигнала: `signal()`, `signal_raw()`, `signal_token()` (`lib/sql/60-write.sql`), `Signals.parse` и токены, `wakes`, `ResultCache.apply`, `onSignal` в `lib/src/core.ts`. `lib/src/signals.ts:NAME` = шаблон имени метасхемы Class (`lib/sql/40-class.sql`): на нём держится однозначный разбор `класс@токен`. `sessionTag` = 16 hex `storedHashHex` (`lib/src/token-hash.ts`) = `left(encode(material,'hex'),16)` в `lib/sql/80-auth.sql`.
- Запись журнала не-версия → исключение во всех запросах к журналу (M-QUERY).
- Строки-замки семейств без корня: корень жив — `Class` с этим именем у квартиры (`family_name`) или её класс с ним в `resolved.ancestors`; `skip locked`, строка — только со шлюзом или без шлюза (исключительная берёт шлюз первым).
- Подписка: короткие повторы (до 40) — только после сигнала (`Subscription.burst`); тик таймера `pollMs` — один запрос. Курсор — строка `tx:seq[~снимок]`, не устаревает (не строка — `time.watch_cursor`). Живые подписки — `Shared.subs` (`track`, `WatchCtx.onClose`): их закрывает `close()` подключения. `take()` перед ожиданием будильника проверяет `closed`, иначе закрытая во время запроса подписка ждала бы вечно (SSE после выхода — `examples/watch/03-live-screen.ts`). Журнал (`WatchCtx.log`): watch.start/fetch/stop, error.
- Подписка читает журнал одной функцией `watch_read` (окно, горизонт, снимок; `Subscription.fetch`). Событий ухода строки из классов подписки нет: класс строки неизменен (M-ENGINE).
- `shortIntervalMs` (admin) — интервал '30s'/'1h' для `ttlOf` (`lib/src/auth.ts`).

**Состояние и побочки**
- Строка KEY (`secret`, id = System) — общая: `material` — секрет пропусков (`acl_token`) и ключа сигналов (`signal_key`); `meta`: `v` (`acl_bump`), `signals` (сид), пишут слиянием (`||`).

**Неимпортные связи**
- `lib/src/core.ts` зовёт по имени `signal_mode()`, `signal_key()` (`fetchKey`) и `class_stamp()` (режим none, раз в 5 с); после переподключения слушателя — ключ и реестр заново, кэш пуст. `maintain` зовут консьерж (`lib/src/house.ts`) и CLI (`lib/src/cli.ts`).

**Проверка**
- `cd examples && npx tsx run.ts --check <фильтр>`, фильтры: ops/01-maintain, ops/02-sql-cache, install/02-setup, watch/, delete/02-restore, security/06-owner; всё — `npm run prerelease`.
- Цена сигналов: `cd lib && npx tsx bench/signals.bench.mjs`.

**Точки входа**
- `lib/sql/90-time.sql:maintain` — обслуживание порциями
- `lib/sql/90-time.sql:watch_read` — события журнала
- `lib/sql/90-time.sql:restore` — восстановление удалённого объекта
- `lib/sql/90-time.sql:account_remove` — удаление аккаунта жильца
- `lib/src/watch.ts:Subscription` — подписка
- `lib/src/cache.ts:ResultCache` — кэш результатов
- `lib/src/signals.ts:Signals` — разбор сигнала и токены
- `lib/src/admin.ts:maintain` — обслуживание
