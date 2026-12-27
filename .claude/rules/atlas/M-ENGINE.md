---
paths:
  - 'lib/sql/{10-core,15-errors,40-class,60-write,99-revision}.sql'
  - 'lib/sql/README.md'
synced: 0bb10f1
---
# M-ENGINE — таблицы, триггеры записи, классы, журнал

**Инварианты и грабли**
- Триггеры движка — `when (current_user <> владелец)`; без условия — только `entity_bd_account` (гасит сессии при любой роли). Суперпользователь без `set role letopis_owner` — не владелец.
- Пустая правка (`trg_entity_bu`) возвращает OLD: строка затронута, а версии и сигнала нет.
- Блокировки семейства (`family_lock`): писатель — разделяемые всех `family_names` (у класса квартиры с корнем из System — ещё семейство System) и перечитывает `class_row`; ужесточение и удаление класса — исключительная своего `family_name`. `Class` с `parent` — разделяемая семейства родителя. Пройденный шлюз — отметка `family_mark` (HMAC ключом дома `house_key`) в `letopis.family_locks`: справку клиента шлюз не принимает.
- Класс по имени — как `class_row`: свой класс квартиры, иначе System. Строки, потомки и история класса System — все квартиры, кроме тех, у кого одноимённый свой класс (`class_has_history`, `class_orphan_history`, `class_admit`, `trg_entity_ad`).
- Правка строки `Class` требует прав без условий на все строки класса и потомков (`class_rows_admit`): `parent`, `alias` — READ, WRITE, DELETE (правила находят строки по именам предков и алиасам — `acl_plan_for`); `history` — READ и DELETE; ужесточение — READ (иначе оракул).
- Класс с историей строк не удаляется, а заново создаётся только с `parent`, `alias`, `history` из надгробия своей строки `Class`; алиас предка не меняется, пока удалённые потомки хранят историю.
- Отказ называет класс, роль или id неадресованной строки, только если актор её видит: `visible_class`, `visible_detail`, `row_visible`. `delete_preview` отдаёт невидимые строки замыкания сводкой `hidden:<действие>`.
- Удаление: правило по умолчанию, чужое правило и чужой ресурс в каскаде охраняет `acl_delete_guard` (`50-acl.sql`) — в `trg_entity_ad` и в `delete_preview` одинаково.
- `targets_bad` с `p_acl` проверяет видимость целей только у роли под RLS (`session_role()`); существование, квартира и класс цели — всегда.
- Ошибки — по ключам каталога: `lt_fail(ключ, параметры, detail)` (`15-errors.sql`) — имя и шаблон из `message_catalog()`, SQLSTATE — `error_catalog()`, текст — `lt_text()`; в `DETAIL` — `detail`, `key`, `params` (`fromDbError`); `p_detail => 'null'` — `nodetail`. Свой SQLSTATE — `lt_raise`. Функции служебной роли дома (`inc`, `links_patch`) бросают `raise` сами с `lt_text()`. Перегрузки с готовым текстом вне `15-errors.sql` не зовут. Литералы в `raise`, `problem` ловит `check:docs` (`literals`); исключение — `raise 'шлюз пройден'` в `family_lock`.
- Внутренняя ошибка (`lock_row`, `family_lock`, `house_key`): `lt_raise('XX000', ключ, …, 'null')`, код `internal` → `LetopisError('internal')`.
- `family_conflicts` несёт `key`, `params` своего `problem`; библиотека их убирает (`findingsFromDb`).
- Класс строки неизменен: `trg_entity_bu` — `sql-write.class_immutable` (`immutable_key`), функций смены класса нет; `trg_entity_au` сигналит пары «класс, квартира» новых строк.
- Сигнал — только `signal()` / `signal_raw()`; `pg_notify` напрямую не зовут.
- `secret.tenant` — квартира креда, сессии, приглашения; имя квартиры уникально без регистра (`entity_tenant_name`).

**Что ещё менять вместе**
- Колонка или ограничение таблицы → новая ревизия: `ddl_revision` в `99-revision.sql`, `DDL_REVISION` (`lib/src/types.ts`), `FIRST_REVISION` (`lib/src/up.ts`). Миграций нет: дом другой ревизии `setup()` не обновляет — только `demolish()`.
- `drop … if exists` — лишь там, где без него не пройдёт повторный накат (политики RLS); смена сигнатуры функции → `drop function if exists` прежней в том же файле.
- Колонка версии → обе таблицы и все вставки версий: `log_version`, `90-time.sql`, `95-seed.system.sql`, `lib/src/load.ts` (`ENTITY_COLS`, `LOG_COLS`), бенч `core-load`. Колонка журнала → грант на `log` по колонкам.
- Уровни каскада — `trg_entity_ad` и `delete_preview` (`ref_action`).
- Новый код ошибки → `error_catalog()`, таблица в `lib/sql/README.md`, остальное — M-API, `cd lib && npm run api:contract`.
- Новый текст ошибки → ключ раздела `sql-*` в `lib/src/messages` (по номеру файла); разделы входят в хэш штампа.
- Новая функция → `owner`/`revoke` в конце файла; `security definer`, выданная служебной роли, меняет снимок `examples/security/06-owner-functions-masks.ts`.
- Сигнатура `trg_entity_ai`, `targets_bad`, `signal_raw`, `family_lock` → бенчи, которые их подменяют (M-BENCH).
- Новый служебный вид `secret` (как `LOCK`, `CONCIERGE`) → исключить в функциях кредов `80-auth.sql`.

**Неимпортные связи**
- RLS (`50-acl.sql`) отсекает чужие строки до триггеров правки и удаления; вставку — триггер (`tenant_denied`).
- `99-revision.sql`: `@ENGINE_VERSION@`, `@ENGINE_SQL@` — `lib/src/up.ts:engineStamp`; штамп разбирают `lib/src/up.ts` (`schemaRevision`, `stampDrift`) и `connect()`. `@RESERVED_NAMES@` — `RESERVED_CLASS_NAMES`. `@MESSAGES@` — `lib/src/messages/index.ts:sqlCatalog`.
- `validate_row` (`40-class.sql`) — нарушения данных без записи; зовёт `lib/src/write.ts` (классы с `pattern`).
- Строки-замки семейств заводят `class_admit` (`family_rows`) и `seed_system`; осиротевшие убирает `maintain()` по формату `family_name` (схема, квартира, корень) — менять вместе.

**Проверка**
- `cd examples && npx tsx run.ts --check <фильтр>` (фильтры: security/05, security/06, write/04, errors/02, delete/01, models/03, models/05); всё — `cd lib && npm run prerelease`.

**Точки входа**
- `lib/sql/60-write.sql:trg_entity_bi` — вставка, надгробие класса
- `lib/sql/60-write.sql:trg_entity_bu` — правка, ужесточение
- `lib/sql/60-write.sql:trg_entity_ad` — каскад, удаление класса
- `lib/sql/60-write.sql:class_admit` — проверки строки `Class`
- `lib/sql/60-write.sql:family_lock` — блокировки семейства

**Не здесь**
- `restore`, удаление аккаунта, `maintain` → M-TIME; `setup()`, накат → M-BOOTSTRAP.
