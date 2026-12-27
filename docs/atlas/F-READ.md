# F-READ — Чтение цепочки
Процессы: [N] Node-процесс приложения · [P] PostgreSQL
Триггер: `const db = await connect(pass); const me = await db.open(key)` (или `db.in(tenant)`, F-ACCESS)`; await me.Org(org).Staff().skill().Service().rows()` (имя класса, алиас `Организация` или роль конца — одинаково)

## Построение (синхронно, без SQL)
1. [N] `lib/src/core.ts:makeDb#«new Proxy(core»` — свойства фасада `core`; `then` → undefined; свойство корня квартиры в `begin()` — `api.room_only`; после `close()` — `api.closed`; иначе `startStep`.
2. [N] `lib/src/chain.ts:lookupStep` — класс или алиас из реестра; иначе роль — шаг её класса целей с `role`; неизвестное имя — `invalid_class`.
3. [N] `lib/src/chain.ts:classProp#«ранняя проверка пути»` — повтор связи — возврат к её узлу (pivot); иначе `resolveHop` проверяет переход сразу (`no_path`).
4. [N] `lib/src/chain.ts:makeChain` — модификатор = новая цепочка (шаговые — `withDeleted`, `deep`, `exact`, `alias`, `tags`, `owner` — правят последний шаг, `limit/offset/sort/asOf/after/cache/forUpdate` — mods); `then` → undefined; глагол записи — звено плана (F-WRITE).

## SQL — `buildRead`: пара CTE на шаг
5. [N] `lib/src/sql.ts:stepClasses` — класс (роль — её цели) и потомки, если не `exact()`.
6. [N] `lib/src/sql.ts:compileFilter` — id → первичный ключ (не uuid — `invalid_query` до запроса); скаляры → вложение `data @> $` (поиск по GIN и перепроверка); роли → `ends @> $` и `role_has`; операторы и `or` — только перепроверка под RLS; поле с разным типом в семействе — приведение через `pg_input_is_valid` (неприводимое — null); поле `undefined` — условие снято с предупреждением; поле вне описаний классов шага — `invalid_query` (`checkField`).
7. [N] `lib/src/sql.ts:buildRead#«if (i === 0)»` — старт: класс — индекс (class, tenant) под RLS; вложение или концы — `find_ids()`, строки по первичному ключу; asOf — `find_ids(…, момент)`, строки журнала по (id, rev); `withDeleted()` шага (и `versions()` по id) — ещё надгробия.
8. [N] `lib/src/sql.ts:resolveHop` — роль своим концом; иначе концами обоих семейств: предпочтительно: своё семейство — назад к детям, хаб → связь — назад, иначе вперёд; переходов нет — другое направление.
9. [N] `lib/src/sql.ts:buildRead#«hop.dir === 'forward'»` — вперёд: пары из `role_ids(links, роли)` строк предыдущего узла (asOf — версии этих id через `find_ids`); назад: `find_hop()` по развёрнутому списку id; `deep()` — `find_deep()` (по узлам уровень за уровнем, найденные пары — набор jsonb, глубина ≤ 1000). Момент asOf уходит в find_* параметром.
10. [P] `lib/sql/70-read.sql:find_hop` — функция владельца без RLS: текущее состояние — проба `entity_ends` на каждый id (`lateral … offset 0`), затем класс, `row_visible()` (то же, что политики), data, роли.
11. [P] `lib/sql/70-read.sql:log_refs_at` — срез журнала: версии, ссылавшиеся на id, по GIN `log_ends` (`lib/sql/10-core.sql`, `link_ids(links)`), затем последняя версия каждого кандидата не позже момента по `log_id_rev`; класс и ссылку проверяет она. Ею пользуются `find_hop` (asOf, withDeleted), `find_deep` (asOf, уровень за уровнем) и `find_ids` с концами — без перебора всех версий класса.
12. [N] `lib/src/sql.ts:buildRead#«entityByIds»` — строки узла по первичному ключу под RLS + условия шага; журнал — `logPart` по (id, rev).
13. [N] `lib/src/sql.ts:buildRead#«const single»` — без pivot rows/ids/count/агрегаты/versions читают последний узел; paths и pivot — соединение `n0 ⋈ p1 ⋈ n1 …` с дофильтрами возвратов.

## Исполнение
14. [N] `lib/src/chain.ts:exec` — с кэшем (`cacheTtl`) — F-WATCH «Кэш результатов»; иначе `ctx.exec.run(…, { read: true })`.
15. [P] `lib/src/tx.ts:runTx` — транзакция `read committed`: `begin`, `set_config` (токен, пропуск прав, UTC; у корня жильца — ещё `session_required()`) и запрос (`prepare: true`) одним конвейером; чтение фиксируется без опроса `letopis.changed`; 40P01/40001 — до 3 повторов. В `me.begin()` — `ExplicitTx.run`, без повторов. После запроса `report` цепочки (`lib/src/chain.ts`) зовёт `onQuery {mode, classes, ms, rows, slow}`.
16. [N] `lib/src/sql.ts:toRow` — `op = 'delete'` → `$deleted`, глубина → `$depth`, пустые `agent/reason` без ключа.

Состояние: БД не меняется.
Сбои: `invalid_class` (имя, с похожими — `api.unknown_step`), `no_path` (переход) — при построении; `invalid_query` до запроса — поле фильтра (и в `or()`), `sort('data.…')` или агрегата вне описаний классов шага (`query.unknown_field` с похожими, `lib/src/sql.ts:checkField`), id в фильтре не uuid (`query.bad_uuid`), `after()` перед `count()` и агрегатами (`lib/src/chain.ts:afterNotPaged`), `deep()` на первом шаге или не к тому же классу, `deep()` с `withDeleted()`, `deep(max)` больше 1000, `after()` без `sort()`, поле `sort()` не `at`/`rev`/`id`/`data.…`, курсор `after()` со значением не того типа, что поле `sort`, без `v`, с `id` не uuid, `rev` не целым ≥ 1 или `path` без uuid узла (`lib/src/sql.ts:cursorParams`, `cursorRev`, `cursorPath`); `forUpdate()` вне `me.begin()` — `tx_required`, не с `rows/first/ids`, с asOf/withDeleted/deep или глаголом — `lock_unsupported`; без сессии — пустой ответ (политики и find_* видят только с сессией), у корня жильца погашенная сессия — `no_session`.
Логи: событие `read` (уровень debug, `lib/src/chain.ts:termEvent`); `letopis: медленный запрос {ms} мс — {mode} A→B` (`api.slow_query`, `lib/src/chain.ts:report`; slowMs без onQuery); `.versions()/.asOf() у класса … без журнала` (`api.no_history`, `lib/src/chain.ts:warnNoHistory`); предупреждения — в логгер событием warning, без него `console.warn`.
Варианты режима:
- `asOf(t)` — все шаги из журнала: последняя версия ≤ t, не надгробие;
- `withDeleted()` — модификатор своего шага: его узел ещё и из надгробий журнала (`X(id).withDeleted().Y().withDeleted()`);
- `forUpdate()` — `lockedRead`: id, `for no key update`, повторное чтение (F-WRITE);
- `count({ paths: true })` — число путей, `count()` — сущностей.
Проверка: примеры `examples/read/01-steps.ts` … `examples/read/04-deep-paths.ts`, `examples/history/01-versions-asof.ts`, `examples/security/01-deep-graph.ts` (`npm run prerelease` в `lib`).
