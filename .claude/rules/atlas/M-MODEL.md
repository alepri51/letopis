---
paths:
  - 'lib/src/{model,jsonschema,validate,registry,sync,cli,uuid}.ts'
synced: 0bb10f1
---
# M-MODEL — модели на Zod, нормализатор, валидатор, реестр, CLI

**Инварианты и грабли**
- CLI — служебные команды дома: мастер-ключ (`--dsn` или `LETOPIS_ADMIN_DSN`) и имя дома (`--schema shop` → `v2.shop`, `SCHEMA_VERSION`). `sync` пишет модели как общие классы дома (System) консьержем: пропуск читает из базы `conciergePass`, запись — `house.in(SYSTEM_ID)`; `types`, `load`, `maintain` — `openDb` с `allowBypassRls`; `load` требует `--tenant` (имя или id квартиры). `mcp` — только жилец: `--pass` и `--api-key` (`LETOPIS_PASS`, `LETOPIS_KEY`). Ошибка разбора флагов — `model.cli_*` (`parseError`), код 1; секреты во флагах прячет `hideSecretArgs`.
- `compileValidator`: шаблон `pattern`, неверный для JavaScript, — `invalid_class` с путём (текст V8 в сообщение не идёт). На данных шаблон не исполняется (ReDoS): правило `pattern` и `anyOf`/`oneOf` с ним в ветке помечены `db` и выпадают из проверки — их проверяет только база; `leavesToDb(v)` (не в API пакета) говорит загрузчику, что строки класса надо сверить запросом к базе (`lib/src/load.ts:checkInDb`, M-WRITE). Тексты нарушений — как у `validate_data` базы: `enum` называет значения, длина строки — границу, `additionalProperties` — лишние ключи (`explain`).
- `describe()` отдаёт только собственное описание класса; наследование разворачивает база (`class_resolve()` → `resolved`). С предками библиотека сама считает лишь `schema`, `ends`, `key`; прочее (`history`, `ownerDefault`, `cache`, `meta`) — только реестр (`ClassInfo` из `resolved`).
- `translatePattern` (TypeScript) и `jp_pattern` (база) — один алгоритм разбора по символам; менять только вместе. Так же `v5Name` (`lib/src/uuid.ts`) и `v5_name` (база): расхождение — разные id (`id_mismatch`). `UUID_RE` (канонический) и `PG_UUID_RE` (всё, что примет `::uuid`) — общие для построителя, загрузчика, MCP.
- `generateTypes`: имя класса — идентификатор TypeScript с буквами Unicode; объектный литерал — `export interface`, остальное (класс без полей, union, открытая схема) — `export type`; ветки `anyOf`/`oneOf` из одних `required` у класса с полями — условие, а не форма. Без `includeSystem` выпадают только классы движка (`ENGINE_CLASSES`: Class, Account, member, Resource, rule), классы сидов дома (booking) остаются. CLI: `--help` — код 0, неизвестная команда — USAGE с кодом 2 до подключения (`COMMANDS`).
- `syncModels` — одна транзакция `db.transaction` с пределом `timeout` (`txLimits`; по умолчанию без предела: ужесточение проверяет все строки класса). До записи: преобразования Zod (`overwrite` — `.trim()` и т. п., `transform`) — отказ `model.transform_unsupported`, `refine` — только в `lost`; `checkEndRoles` — имя роли конца одно на квартиру (`model.end_role_system`, `model.end_role_taken`). Событие журнала `sync` (`traced`).
- CLI: справка — `USAGE`, отчёт `sync` — ключи `model.cli_sync_*`. `USAGE` остаётся литералом: его строки команд читают `guide/scripts/gen-api.ts` (параметры справочника) и `guide/scripts/coverage.ts` (команды) — новый флаг команды пишется в справку, README и `guide/coverage/api-docs.ts`. `--log[=уровень]` у любой команды вынимает `logFlag` до `parseArgs`.
- Лишние ключи: верхний уровень `model.schema` — `z.strictObject`, вложенные `z.object` их пропускают — так же, как база.
- `Model<N, D, L, A, E, P>`: `A` — литерал алиаса, `E` — концы класса с классами целей, `P` — имя класса и предков; всё — для строгих типов цепочек (`TypedDb`). Список моделей объявлять `as const satisfies readonly AnyModel[]` (как `BOOKING`), иначе типы цепочек схлопываются до `string`.
- Статические импорты `lib/src/cli.ts` и всего, что он тянет (`import type` не в счёт), не доходят до `lib/src/mcp.ts` и `@modelcontextprotocol/*`: SDK — необязательная peer-зависимость, без него работают все команды, кроме `mcp`.
- `letopis sync --check` — код 1, если сухой прогон нашёл `created` или `updated`; вместе с `--apply` — USAGE с кодом 2 до подключения.

**Что ещё менять вместе**
- Новое свойство описания класса: `ClassDef`, `DEF_KEYS` (ключи полной формы), `ClassDescription`, `describe()`; `ClassInfo` и `Registry.load`; `class_metaschema()` и `class_resolve()` в `lib/sql/40-class.sql` (M-ENGINE). Образец — `92be5d2`.
- Свойство ссылается на класс, который база ждёт раньше (как `parent`), → добавить его в обход `visit` в `syncModels`: иначе sync пишет классы в порядке списка и база отклоняет ссылку вперёд; круг — отказ `invalid_class` до транзакции (образцы `5290be1`, `dbd1973`).
- Вид `__types` модели (`EndSpecOf`, `Lineage`), `<Класс>Model` и `Models` из `generateTypes` и `ModelLike` в `lib/src/typed.ts` (M-API) — одна структура, менять вместе.
- Новое ключевое слово JSON Schema: `SUPPORTED` и `normalizeSchema`, `compileValidator`, `jp_compile` и `compile_validator` в `lib/sql/30-validate.sql` (M-VALIDATE).
- Меняется вывод `describe()` или `normalizeSchema` для существующих моделей → `npm run seed:booking` (M-SEEDS): `lib/sql/seed.booking.sql` генерируется из моделей, автоматической сверки нет.

**Проверка**
- Примеры на живом PostgreSQL 18 (`cd examples && npm run snapshots -- <путь>`, сверка — `npm run check`): `examples/models/` (ключи и id, наследование, валидация и ужесточение; экспорты: валидатор, неверный `pattern`, `generateTypes`), `examples/ops/03-cli.ts` (sync, types, load, maintain, mcp), `examples/mcp/`. Всё вместе — `cd lib && npm run prerelease`. Команда из node_modules/.bin — `npm run check:package` (`npm exec --no -- letopis --help`).

**Точки входа**
- `lib/src/model.ts:makeModel` — описание класса и ранние проверки
- `lib/src/jsonschema.ts:normalizeSchema` — нормализация JSON Schema
- `lib/src/validate.ts:compileValidator` — проверка данных
- `lib/src/registry.ts:Registry` — классы из `resolved`
- `lib/src/sync.ts:syncModels` — `letopis sync`, порядок записи классов
- `lib/src/cli.ts:main` — команды CLI

**Не здесь**
- инструменты MCP (`createMcpServer`) → M-MCP; модели демо-домена → M-SEEDS.
