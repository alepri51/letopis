---
paths:
  - 'lib/sql/70-read.sql'
  - 'lib/src/{sql,ops}.ts'
synced: 0bb10f1
---
# M-QUERY — поиск id под RLS (find_*), построитель чтения

**Инварианты и грабли**
- Узел обратного перехода в срезе `asOf()` и с надгробиями `withDeleted()` строится из пар переходов `(источник, цель)` через `logPart` — пары берутся `distinct` по `(id, rev)`, иначе `rows()`, `count()` и итоги удвоятся. `min`/`max` по листу `boolean` — `bool_and`/`bool_or`: у `boolean` в PostgreSQL нет `min` и `max`.
- Функции владельца (`find_*`) идут без RLS и фильтруют сами: `row_visible(…)` с планом `acl_actor('READ')` — копия условия политик `entity_select` и `log_select` (`lib/sql/50-acl.sql`). Меняешь видимость — политики и `row_visible` вместе, здесь — колонки для `row_visible`. Режим `direct` (под RLS) — для сверки, вызовов нет.
- `find_ids` по классу, данным и концам берёт строки только квартиры сессии (колонка `tenant`) и System (`v_tenants`), свои прописки в других квартирах — ветками `member` (аккаунт в концах; в срезе журнала — любая `member`, отбирает `row_visible`): это повтор правила квартир из `row_visible`. Расширишь межквартирную видимость там — поправь эти ветки, иначе строки пропадут молча (37bc6c4; индекс `log_class_tenant_at`).
- Поле фильтра (и внутри `or()`), `sort('data.…')` и агрегата `checkField` ищет в описаниях всех классов шага (`typingOf`: потомки без `exact()`, у роли — цели; в фильтре — и роль конца; первый ключ пути); нет ни в одном — `invalid_query` (`query.unknown_field`) с похожими. Поля строк `Class` — `CLASS_ROW_FIELDS` (их `data` проверяет метасхема). `{ поле: undefined }` снимает условие с предупреждением `query.filter_undefined`; `sort('code')` без `data.` — `query.sort_field_data`.
- Тип поля в семействе шага разный (`leafMixed`) — `castLeaf` через `pg_input_is_valid`: неприводимое в фильтре, `sort`, курсоре, агрегате — null, а не ошибка запроса.
- id проверяются до запроса (код `invalid_query`): строка не uuid или фильтр `null`/число — `query.bad_uuid` (`idCheck`, `PG_UUID_RE`); `{ id: 5 }`, `{ id: null }` — `query.filter_id`; число в конце — `query.end_value`, в списке — `query.id_list`; `{ роль: null }` — условие «конец пуст».
- Курсор `after()` — keyset в порядке `order by`: `sort`, id и разделители равных — `rev` в `versions()` и id прочих узлов пути в `paths()` (`buildRead`: `after(a, ties)`, `orderBy(a, more)`). Порядок и условие курсора меняют вместе, иначе страницы теряют или повторяют строки. `after(null)` — отказ, не первая страница. Ключи пути — `BuiltQuery.keys`: шаги по порядку, узел последнего шага последним; `paths()` собирает объект в этом порядке, `cursorOf(путь, поле)` берёт последний узел. Повтор имени шага — первый свободный суффикс (`x`, `x_2`, `x` → `x_3`).
- Условие по id фильтра (`asFrags`): один id — `x.id = $n::uuid`, несколько — `= any ($n::uuid[])`. Общий план для `= any` считается на ~10 элементов (+0,5–0,8 мс к чтению по ключу, 02.11.2026). Параметры функций (`find_ids(…, ids uuid[], …)`) — массивом.
- Надгробие — всегда `op = 'delete'`: по нему срезы и withDeleted узнают удалённый id. `withDeleted()` — флаг шага (`Step.withDeleted`); `versions()` по явным id последнего шага берёт и надгробия.
- `find_deep` — цикл по уровням: найденные пары — набор jsonb `src:id`, найденная раньше дальше не идёт (цена — по узлам, не по путям); глубина 1–1000, иначе `sql-time.deep_max`. Она `stable`: без временных таблиц.

**Что ещё менять вместе**
- Новая функция для приложения: права — `do $$` (владелец, `revoke … from public`) и `grant … to @APP@` в конце файла; у функции владельца (`security definer`) — «без сессии — пусто», у `find_*` — ещё режим `direct` в `buildRead`.
- Новый оператор: фабрика и запись `OPERATORS` в `lib/src/ops.ts` (ключ MCP, `OpArg`, `ru`), экспорт в `lib/src/index.ts` и `npm run api:contract`, `compileOp`, пример `examples/read/02-filters.ts` («все 18 операторов»); затем `cd lib && npm run ops:tables` — таблицы README, шпаргалки и главы «Чтение» сайта, и `cd guide && npx tsx scripts/gen-api.ts`. Руками таблицы не правят: сверяет `check:docs` (`ops`).
- Отказ построителя по шагу, которому не нужны база и путь, — в `compileFilter`/`checkField` или ещё и в `precheckStep`: его зовёт `lib/src/write.ts:precheckPlan`, чтобы план записи отказал до первого оператора и ошибка не сломала `me.begin()`.
- Новый режим чтения: `ReadMode` и ветка в `buildRead` → терминал в `lib/src/chain.ts:makeChain`; в `lib/src/types.ts` — `CHAIN_METHODS` (из него же зарезервированные имена), `ChainMods`, `QueryEvent.mode`; чтение после глагола — `lib/src/write.ts:execPlan`. Образец — c199d09.
- Колонка журнала: `grant select (…) on log` в `lib/sql/10-core.sql` (приложению — все колонки) и `lib/src/sql.ts:LOG_COLS` — один список.
- Служебных записей журнала нет: срезы, `withDeleted` и `versions()` считают версией каждую строку. Новая служебная запись → исключение во всех запросах к журналу: `lib/sql/70-read.sql`, `lib/sql/90-time.sql` (`restore`, `class_has_history` в `60-write.sql`), `lib/src/sql.ts`.

**Неимпортные связи**
- Время в ответах — UTC: пояс ставит `lib/src/tx.ts:setupSql`, построитель отдаёт `at` как есть.

**Проверка**
- Примеры на PostgreSQL 18: `cd examples && npx tsx run.ts --check <фильтр>` (`ENTITY_DSN`) — `examples/read` (операторы, курсоры, итоги, deep, paths), `examples/history/01-versions-asof.ts` (`asof-reverse-once`), `examples/security/01-deep-graph.ts`, `examples/errors/01-api-errors.ts` (`bad_uuid`), `examples/errors/03-strict-mcp-errors.ts` (`unknown-field`). Всё — `cd lib && npm run prerelease`.
- Скорость: `cd lib && BENCH_SCALE=0.1 npx tsx bench/chain-read.mjs` (широкий — не медленнее владельца вдвое).

**Точки входа**
- `lib/sql/70-read.sql:find_ids` — поиск id шага
- `lib/sql/70-read.sql:find_hop` — обратный переход
- `lib/src/sql.ts:buildRead` — запрос цепочки во всех режимах
- `lib/src/sql.ts:resolveHop` — направление перехода

**Не здесь**
- политики и `row_visible` → M-ACCESS; запись журнала → M-ENGINE; терминалы цепочки → M-API
