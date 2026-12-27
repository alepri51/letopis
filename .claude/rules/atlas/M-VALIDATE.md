---
paths:
  - 'lib/sql/30-validate.sql'
synced: 0bb10f1
---
# M-VALIDATE — v5 и JSON Schema → jsonpath

**Инварианты и грабли**
- v5: `uuid_v5(квартира, jsonb-массив [класс, значения…]::text)`; та же формула — `v5Id` в `lib/src/uuid.ts` (расхождение дало бы `id_mismatch`). Менять сборку имени нельзя: меняются все id; правка — только вместе с `lib/src/uuid.ts`.
- Каждое правило — `strict !exists(<путь> ? (!(<условие>)))`. Режим strict обязателен (lax разворачивает массивы). Навигация — `jp_prop` (через `keyvalue()`) и `jp_items` (только для массива): обращение к отсутствующему ключу в strict — ошибка.
- В фильтре jsonpath нужно условие, а не значение: «всегда да» — `exists(@)`, «всегда нет» — `!exists(@)`. Литерал `true`/`false` внутри `? (…)` — синтаксическая ошибка (касается пустой ветки anyOf и additionalProperties без properties).
- Результат `jsonb_path_match` сравнивается через `is true`: ошибка внутри выражения даёт NULL.
- Значения правил — переменными (`vars`), шаблоны и имена — экранируются `jp_str`. Чего jsonpath не умеет (длина строки, uniqueItems, смысл даты, enum с объектами, min/maxProperties) — `extra`-правила в `validate_data`; внутри anyOf/oneOf они запрещены.
- Неизвестное ключевое слово — отказ `invalid_class` с названием; пометки `title`, `description`, `examples`, `deprecated`, `x-*` пропускаются.
- NUL (`\u0000`) в строке `jsonb` не хранит — ограничение PostgreSQL.
- Нарушение `validate_data` — `{ path, keyword, message, key, params }`: `message` — русский текст `lt_text(key, params)` по ключу `sql-core.issue_*`, рядом `key` и `params`. Библиотека убирает `key` и `params` (`issuesFromDb` в `lib/src/errors.ts`: `fromDbError`; загрузчик `checkInDb` в `lib/src/load.ts`; строки отказа ужесточения — `findingsFromDb`): публичная форма `Issue` — `{ path, keyword, message }`, сырой SQL видит все пять полей. Новое нарушение — тоже с `key` и `params`.
- Текст нарушения называет подробность, как валидатор на TypeScript (`lib/src/validate.ts`, ключи `model.issue_*`): длина — `issue_string_too_short` / `issue_string_too_long` с `{limit}`; `enum`/`const` (и скалярные правила, и `extra` с объектами) — `issue_enum` с `{values}`; `additionalProperties` — `issue_additional` с `{keys}` (лишние ключи — те, что условие правила не принимает и в одиночку, по алфавиту, до 20); `uniqueItems` — `issue_unique_items`, смысл даты — `issue_date`, `min/maxProperties` — `issue_property_count`; прочие правила — `issue_rule` с `{keyword}`; нарушения не нашлось ни у одного правила — `sql-core.issue_schema`.
- `issue_values(jsonb)` — допустимые значения для `{values}`: JSON через запятую, первые 20, дальше «, …» (как `enumValues` в `lib/src/validate.ts`). Значения скалярного enum берутся из `vars` правила `v<N>` по номеру.
- Новая функция файла — в список `alter function … owner to @OWNER@` / `revoke … from public` в конце файла.

**Что ещё менять вместе**
- Новое ключевое слово: `allowed` в `jp_compile`, ветка компиляции, проверка в примере `examples/models/04-validation.ts` (или новом примере со снимком).
- Любая правка правил, в том числе перевода шаблона (`jp_pattern`), формы даты (`re` у правила `format`) и текстов нарушений, — то же в валидаторе на TypeScript: `SUPPORTED` и `translatePattern` в `lib/src/jsonschema.ts`, `lib/src/validate.ts`; ключи текстов — `lib/src/messages/sql-core.ts` и `lib/src/messages/model.ts`. Он обязан давать те же пути, ключевые слова и тексты нарушений, что база. Автопроверки совпадения и официального набора JSON Schema 2020-12 в проекте больше нет — сверяй вручную.

**Проверка**
- `examples/models/04-validation.ts` — отказ `invalid_data` с нарушением из базы, ужесточение, `invalid_class`; `examples/models/02-keys-and-ids.ts` — `v5Id` совпадает с id из базы. Запуск — через `npm run prerelease` (живой PostgreSQL 18).

**Точки входа**
- `lib/sql/30-validate.sql:jp_compile` — компиляция узла
- `lib/sql/30-validate.sql:compile_validator` — правила и общее выражение класса
- `lib/sql/30-validate.sql:validate_data` — проверка и список нарушений
- `lib/sql/30-validate.sql:issue_values` — список значений для текста нарушения
