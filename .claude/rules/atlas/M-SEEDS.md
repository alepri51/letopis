---
paths:
  - 'lib/sql/95-seed.system.sql'
  - 'lib/sql/seed.*.sql'
  - 'lib/src/demo/*.ts'
  - 'lib/scripts/gen-seed-booking.mjs'
synced: 0bb10f1
---
# M-SEEDS — системный сид и демо-домен booking (этапы 1, 2, 5)

**Инварианты и грабли**
- `lib/sql/95-seed.system.sql` — файл ядра: `install()` накатывает его в общем порядке (`engineFiles`, после `90-time`) от роли владельца при каждом `setup()`; триггеры записи для владельца не срабатывают, поэтому `sys_create` сам пишет `log` и `entity` (`op create`, автор — System, владелец — `p_owner` или квартира строки), для `Class` прогоняет `class_prepare` (строк-замков не заводит), для `rule`/`Resource`/`member`/`Account`/`Class` зовёт `acl_bump()`. Rev — следующий за последним в `log` этого id. Строка с таким id есть — возврат без записи: сид повторяем, но правка строки сида попадает только в свежую установку.
- `sys_set(id, data)` — новая версия строки от владельца слиянием `data || p_data` (`op update`, журнал, `acl_bump`); без изменений — ничего.
- System — постоянный id `@SYSTEM@` = `lib/src/up.ts:SYSTEM_ID`. Id системных строк — v5 в пространстве квартиры: класс — `v5_id(System, 'Class', [имя])`, ресурс — `[alias]`, правило — `[группа, объект]`.
- Описание `Resource`: категории `ACCOUNT`, `API`, `READ`, `WRITE`, `DELETE`, `ROLE`; `pattern` — объект, его маски `categories`, `roles`, `endpoint`, `class`, `role` — `{"type": "string"}`; маску не строкой отклоняет `invalid_data` при любой записи; записанную в обход разбирает `acl_set_ok`/`acl_class_ok` — M-ACCESS.
- `seed_system()` — аккаунт System (первым: служебные `secret` — `KEY`, `LOCK`, `CONCIERGE` — его), секрет `KEY` (ключ подписи пропуска прав; `meta.v` — счётчик прав, `meta.signals` — режим сигналов `@SIGNALS@`, у существующей строки обновляется), системные классы `Class`, `Account` (поле `kind`: `system|service|tenant|person`), `member`, `Resource`, `rule` (флаги `default`, `concierge`), 10 ресурсов и 9 правил: правила по умолчанию (`default: true`, `deny`) — `any:ACCOUNT` → `any:API` (403) и → `all:READ|WRITE|DELETE`; консьержу (`service:ACCOUNT`) — `signals:API`, `maintain:API` (вес 100) и `all:READ|WRITE|DELETE` в System (вес 1 000 000, `concierge: true`: пишет общие классы дома). `authenticated:ACCOUNT` — категория `User` (её ставит принятие приглашения), `all:ROLE` — объект для правил квартир. Ресурсов API продукта здесь нет; тот же список alias — `SYSTEM_RESOURCES` (`lib/src/acl.ts`). В конце — строки-замки семейств всех строк `Class` (`lib/sql/60-write.sql:family_rows`) и обслуживания (`<схема>:maintain`): так их получают системные классы, а классы из `lib/sql/seed.*.sql` — при следующем `setup()` или первой записью в семейство.
- `acl_set_default(allow|deny)` — `setup({ defaultRule })`: правила System с `default: true` — новой версией через `sys_set`; иное значение — `sql-access.acl_bad_op`.
- `bootstrap_service(ключ)` — находит или создаёт аккаунт консьержа (`concierge`, категория `Service`, `kind: service`) в System и добавляет ему `APIKEY` (`ident` — первые 12 знаков, `material` — `token_hash`). Зовёт `setup()`, когда пропуска нет или `rotate`: новый ключ `lts_…`.
- `concierge_pass(пропуск, ключ)` — пропуск консьержа в строке `secret` вида `CONCIERGE`: повторный `setup()` отдаёт тот же; без аргументов — читает; с ключом — гасит прежние `APIKEY` и `SESSION` консьержа.
- `sys_resource`/`sys_rule` (`p_owner` — владелец правила) зовут и вне сида: `tenant_create` в `lib/sql/80-auth.sql` (правила консьержа и `owner` в квартире), бенч `lib/bench/acl-cost.mjs`; `sys_create` — ещё аккаунты квартир и людей и прописку при принятии приглашения (`80-auth.sql`).
- Функции сида — владельцу, `revoke ... from public`.
- Демо-домен: `lib/src/demo/booking.ts` — 18 моделей Zod, предок раньше потомка. Полиморфные концы: `Item: one(Element)`, `Part: one(Service, Product)`, самоссылка `Folder.Parent`; `booking` наследует `slot`, `Customer` при удалении — `unset`.
- `lib/sql/seed.booking.sql` генерируется (`bookingSeedSql`: строки `Class` System через `sys_create`, JSON — `m.describe()`), руками не править. Подключается только явно: `setup({ seeds: ['booking'] })` → `lib/sql/seed.<имя>.sql` (или путь к своему `.sql`); в `engineFiles` не входит (нет номера).

**Что ещё менять вместе**
- Изменил модель в `lib/src/demo/booking.ts` — `cd lib && npm run seed:booking`: автоматической сверки с `lib/sql/seed.booking.sql` нет. Смена состава классов — `services/salon/scenario.mjs`, `lib/bench/salon-data.mjs`, снимок `examples/install/02-setup-options.ts`.
- Изменил набор ресурсов/правил `seed_system` — `SYSTEM_RESOURCES` (`lib/src/acl.ts`), `tenant_create`, трасса `docs/atlas/F-BOOT.md`, снимки `examples/access/02-score.ts`, `examples/access/03-roles.ts`; влияние на права — карточка M-ACCESS.
- Изменил функции сида — их зовут `lib/src/up.ts` (`install`, `setup`), `lib/sql/80-auth.sql`, бенчи (grep по `lib/`).
- Новый побочный эффект записи строки `Class` или прав в триггерах (`lib/sql/60-write.sql:trg_entity_ai`, `class_admit`) — повторить в `sys_create`/`sys_set`, если он нужен и строкам сида (как `acl_bump`): владелец триггеры записи не вызывает.

**Проверка**
- `examples/install/02-setup-options.ts` (`seeds: ['booking']`, `defaultRule`), `examples/access/02-score.ts` (правило по умолчанию), `examples/install/06-rotate-demolish.ts` (`rotate`), сценарий `services/salon/scenario.mjs` (дом с сидом booking). Запуск — через `npm run prerelease` (живой PostgreSQL 18).
- `cd lib && npm run check:docs`.

**Точки входа**
- `lib/sql/95-seed.system.sql:seed_system` — системный сид установки
- `lib/sql/95-seed.system.sql:sys_create` — первая версия строки от владельца
- `lib/sql/95-seed.system.sql:bootstrap_service` — аккаунт консьержа и ключ
- `lib/sql/95-seed.system.sql:concierge_pass` — пропуск консьержа
- `lib/src/demo/booking.ts:BOOKING` — модели демо-домена
- `lib/src/demo/booking.ts:bookingSeedSql` — текст `lib/sql/seed.booking.sql`
- `lib/src/up.ts:install` — накат ядра и сидов `opts.seeds`
