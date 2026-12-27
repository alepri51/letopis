---
paths:
  - 'lib/bench/*.mjs'
  - 'lib/bench/results/**'
synced: 0bb10f1
---
# M-BENCH — бенчи и замеры

**Инварианты и грабли**
- Запуск — только через tsx (`cd lib && npx tsx bench/<скрипт>`): скрипты импортируют исходники `lib/src/*.ts`, а не сборку. Масштаб — `BENCH_SCALE` (0.1 — в десять раз меньше).
- Один замер на одном коде расходится между прогонами на десятки процентов: разницу сравнивать с разбросом, а не с одним прогоном. Круги `BENCH_ROUNDS` и медиана — у `family-lock` (порядок вариантов сдвигается), `gencols`, `initial-load` (порядок постоянный); `CHECKPOINT` перед замером делает `_core.mjs:counters`: сравниваешь варианты — зови его перед каждым, иначе контрольная точка достаётся одному варианту.
- Не гонять параллельно с prerelease и другими бенчами: та же база (`ENTITY_DSN`, порт 15433; базу бенчи не поднимают). Бенч в начале пересоздаёт свой дом (`demolish` + `setup`; `gencols` — drop схемы; `platform` с `PLATFORM_REUSE=1` — нет): второй экземпляр сносит данные первому.
- Быстрый прогон перезаписывает закоммиченный итог полного масштаба, на котором стоят цифры README и сводок, — такой итог не коммитить (масштаб — поле `scale` итога) или писать в другой каталог `BENCH_OUT`.
- Долгий прогон `soak.mjs` (план 2.0, этап 2; `npm run soak`): нагрузка и замеры — одним процессом, в конце сверка журнала запросом и критерии §7.7, код 1 — критерий нарушен. Heap — после принудительной сборки (`--expose-gc`), иначе наклон — шум сборщика. Вход консьержа за жильца (пароль, код, `resume`) кончается выходом `closeAll()`: без него SESSION росли бы до срока. Быстрый режим (`SOAK_HOURS=0.25`) — шаг `soak` локального prerelease с `SOAK_OUT` в каталоге логов: закоммиченный суточный итог не перезаписывается; CI идёт с `--skip=soak`.
- p99 `read:latest` долгого прогона (`Order().sort('at', 'desc').limit(20)`) растёт с числом строк и в суточном прогоне может нарушить критерий 4: индекса по `at` у `entity` нет — нужна правка движка и построителя.
- `platform.mjs` (замер #29, данные — `platform-data.mjs`) ставит на всю базу (`alter database … set`) `jit` и `auto_explain.*` на время шагов `jit` и `explain` и снимает их; оставшиеся от оборванного прогона снимает в начале (`resetLeftovers`). Настройки сервера задаются до запуска, пишутся в итог. Дом `m_platform` переиспользуется `PLATFORM_REUSE=1` после прогона с `BENCH_KEEP=1`.
- Память: строки полигона не держать между замерами (только число и время), грузить порциями (`lib/bench/polygons.mjs:loadChunks`).

**Что ещё менять вместе**
- Бенчи правят объекты базы по тексту и имени: `core-write` — `create or replace` функций `validate_data`, `targets_bad`, `trg_entity_ai`, `signal_raw` (`noLog` — упрощённая копия `trg_entity_ai`: без журнала и `acl_bump`); `core-concurrency` — фрагменты `perform pg_notify` в `signal_raw` и `order by t.id for key share;` в `targets_bad` (`patchFunction`), `core-notify` — `pg_notify` своим выражением; `family-lock` — свои варианты `family_lock` на `family_name`, `lock_id`, `lock_row`; `gencols` — сверка кандидата с `link_ids`. Сменилось это в `lib/sql/` → поправить бенч. Пропажу фрагмента или имени видно только прогоном («нет фрагмента», «нет pg_notify в signal_raw»), а `create or replace` с новой сигнатурой в `core-write` молча заводит перегрузку — вариант ничего не отключает.
- `soak` держит копию SQL: `ORPHAN_LOCKS` — разбор имени строки-замка, как в `lib/sql/90-time.sql:maintain` (формат — `family_name`). Правишь оригинал → правь копию. Сверка журнала `JOURNAL_ISSUES` — свой запрос бенча.
- `_postman.mjs` (почтальон-заглушка, `inviteAndAccept`, `loginCode`) — без импортов, его берут и `lib/scripts/check-package.mjs`, `lib/scripts/check-backup.mjs` (первый — на установленном пакете, второй — на сборке `dist`): не копировать, правка — проверить и их.
- Новый или изменённый скрипт: типы и импорты проверяет `npm run typecheck:all` (`checkJs` в `lib/tsconfig.json`; CI `test` и prerelease), `check-docs` — синтаксис и ссылки в шапке; поведение и фрагменты SQL — только прогоном: хотя бы раз с `BENCH_SCALE=0.1`.
- Изменились цифры серий `core-*` и `chain-read` — раздел 19 «Производительность» `lib/README.md`; `platform` — разбор `lib/bench/results/platform.md` и строка «Нагрузка» `reports/ASSESSMENT.md`.

**Состояние и побочки**
- Итог — `lib/bench/results/` (JSON с масштабом, версией сервера и `shared_buffers`). `BENCH_RUNS` у `initial-load` пишет итог частичного прогона в отдельный файл, полный не трогает; `BENCH_ONLY` у `core-write` сливает снятые части с прежним итогом. `platform` пишет `<PLATFORM_NAME>.json` и `.md` (по умолчанию platform-run); разбор вручную `platform.md` скрипт не трогает.
- Дома: серии — `m_<имя>` (схема `v2.m_<имя>`, `setup` в `_core.mjs`); свои ставят `gencols` (`v2.m_gencols`, только движок), `initial-load` (`m_initial`), `soak` (`m_soak`), `platform` (`m_platform`); полигоны — `m_polygon_salon` и `m_polygon_tenants`.
- Дом серии сносится в конце; `BENCH_KEEP=1` — оставить (где поддержано); `m_soak` долгого прогона и дома полигонов остаются для разбора (полигоны сносит `BENCH_DROP=1`) и пересоздаются следующим прогоном.

**Проверка**
- `cd lib && BENCH_SCALE=0.1 npx tsx bench/<скрипт>` доходит до итога; правильность, а не скорость, — `mismatches` в итоге `gencols` (нули). `cd lib && npm run typecheck:all && npm run check:docs` — типы, синтаксис и ссылки шапок.

**Точки входа**
- `lib/bench/_core.mjs:setup` — дом серии: `demolish` + `setup`, консьерж по пропуску, квартира с жильцом-owner, классы от жильца
- `lib/bench/_core.mjs:save` — запись итога (`OUT_DIR`)
- `lib/bench/_postman.mjs:inviteAndAccept` — позвать и принять приглашение
- `lib/bench/polygons.mjs:seedSalon10` — полигон salon
- `lib/bench/salon-data.mjs:toLoad10` — строки генератора полигона → строки загрузчика
- `lib/bench/core-concurrency.mjs:patchFunction` — подмена функции базы по фрагменту
- `lib/bench/soak.mjs` — долгий прогон: нагрузка, замер, критерии §7.7
- `lib/bench/platform.mjs` — замер #29: пороги, шаги и `PLATFORM_*` в шапке
