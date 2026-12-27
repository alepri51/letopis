---
paths:
  - 'lib/scripts/{check-docs,check-package,check-semver,contract,gen-api-contract,gen-ops-tables,prerelease,release-notes,check-backup,run-cheatsheet}.mjs'
  - '.github/workflows/*.yml'
  - 'lib/api-contract.json'
  - '.nvmrc'
synced: 0bb10f1
---
# M-RELEASE — CI, тег, релиз, сверка документов, проверка пакета, контракт API

Путь от коммита до npm — трасса `docs/atlas/F-RELEASE.md`.

**Инварианты и грабли**
- Версия одна в трёх местах: `lib/package.json`, верхняя `## [x.y.z]` в `lib/CHANGELOG.md`, обе строки version в `lib/package-lock.json`; там же — две копии LICENSE совпадают (`check-docs.mjs:checkVersion`). `tag.yml` берёт тег из package.json; такой тег уже есть — шаг молча пропускается: забытый бамп = нет релиза.
- `check-semver.mjs` строит контракт (`contract.mjs:buildContract`) и `DDL_REVISION` из текущего дерева и из тега прошлого выпуска одним кодом. Смену сигнатуры при том же имени и коды, собранные из переменных, он не видит — такой шаг решает человек по README, «Версии и совместимость». Тег текущей версии уже есть — контракт обязан совпасть с ним (`--release` всегда берёт прошлый выпуск). Мажор — и пропажа метода консьержа (члены `House`, `lib/src/house.ts`), и рост `FIRST_REVISION` (`lib/src/up.ts`). Неполная история git — выход 2, поэтому в workflows `fetch-depth: 0`.
- На событии release workflow берётся из коммита тега: правка `release.yml` действует только с новым тегом.
- Настоящий `NPM_TOKEN` — только в env шага `release.yml#«Publish to npm»`; у Install `NODE_AUTH_TOKEN` — заглушка (на неё ссылается .npmrc): скрипты установки токен не видят, а `prepublishOnly` шага публикации — видит.
- `ci.yml`: push в dev, PR в dev и main; задания `test`, `guide`, `live` (`prerelease.mjs --skip=soak` на postgres:18, клиент PG 18 — `PG_BIN`). Шапка `tag.yml` и комментарии `guide` отстали («на main не гоняются», «примеры — локально»). Node — из `.nvmrc`. Тело релиза — секция CHANGELOG версии (`release-notes.mjs:section`): на release-событии `GITHUB_TOKEN` не видит PR-API; `prepublishOnly` — typecheck, check:docs и build.
- `check-docs.mjs` ничего не правит, БД не нужна. 14 сверок, имена как в выводе: version, links, text, revision, bench, api-contract, ops, semver, reserved, structure, messages, literals, removed-api, arg-forms; суть — шапка и JSDoc `check*`. Разделы README ищутся по заголовку, не по номеру. `ops` и `messages` грузят TypeScript дочерним `node --import tsx`. `links` читает и карточки, и трассы атласа: упоминание несуществующего файла ИМЯ.md в них — красный CI.
- Шаги `prerelease.mjs` — по очереди на одной базе (`ENTITY_DSN`), unit-тестов нет. `cheatsheet` (`run-cheatsheet.mjs --dist`) и `backup` (`check-backup.mjs`) грузят сборку — только после `lib build`; дом `<сервис>_scenario` перед сценарием сносится (`scenarioHouse`).
- Имя шага `prerelease.mjs` — ключ `--only` и `--skip` (сравнение целиком) и строки таблицы итогов: таблица копится по имени (`report`, `parseReport`), строки шагов вне прогона остаются с меткой своего прогона — минута UTC и коммит; два прогона одной минуты и коммита неразличимы.

**Что ещё менять вместе**
- Изменился контракт (`cd lib && npm run api:contract`) → новая запись CHANGELOG и версия с нужным шагом: после выпуска любое изменение контракта без новой версии — красный `check:semver` (предрелиз `x.y.z-alpha.0` годится); справочник сайта — `cd guide && npx tsx scripts/gen-api.ts` (читает контракт; `--check` идёт в ci, задание `guide`).
- Новый код ошибки → и в тип `ErrorCode` (`lib/src/messages/types.ts`): `codesOf` отбрасывает коды вне него. Новый способ создавать ошибки → шаблоны `contract.mjs:codesOf`, иначе коды «исчезнут» и `check:semver` потребует мажор.
- Новый метод цепочки, корня или батча → массив в `types.ts` и раздел «Зарезервированные имена» README (`checkReserved`: имена массивов — в разделе, case-метки и `prop === '…'` в `lib/src/chain.ts`, `lib/src/core.ts`, `lib/src/house.ts`, члены `RoomExtra` и `HIDDEN` — в массивах).
- Новая сверка, шаг prerelease или шаг workflow → шапка скрипта или workflow.

**Неимпортные связи**
- `lib/api-contract.json` читают `check-package.mjs` (что импортировать), `check-docs.mjs:checkMessages` (у кода — запись каталога и якорь в README), `:checkRemovedApi`, `guide/scripts/gen-api.ts` и `coverage.ts` (`--strict` в CI `guide`).
- Итог шага `prerelease.mjs` (поле `sum` в `defaultSteps`) — регэксп по выводу: `ok  semver — …` (check-docs), `прогон N: ok за` (памятка), `ok: … — N проверок` (backup), `| да |` (soak), `ok: N экспортов` (check-package), `✓` (сценарии). Меняешь вывод — правь `sum`.

**Состояние и побочки**
- `prerelease.mjs` пишет таблицу итогов в `checkpoint.md` каталога логов (временный) или в `--report=<файл>` (там строки копятся; `--no-report` — не пишет). `check-package.mjs` ставит пакет во временный каталог; живой прогон — дом `v2.pkg_check` (`LETOPIS_PKG_HOUSE`), до и после — `demolish`. `check-backup.mjs` — дом `bkp_check` и база `<база>_bkp_restore`, в конце убирает.

**Проверка**
- `cd lib && npm run check:docs` (с `check:semver`) · `cd lib && npm run check:package` · `cd lib && node scripts/release-notes.mjs` — тело будущего релиза · всё перед выпуском — `cd lib && npm run prerelease` (CI — `--skip=soak`). Workflows не проверяются.

**Точки входа**
- `lib/scripts/check-docs.mjs:docFiles` — какие документы сверяются; `lib/scripts/gen-ops-tables.mjs` — таблицы операторов из `lib/src/ops.ts:operatorTable` (`--check` зовёт `checkOpsTables`)
- `lib/scripts/contract.mjs:buildContract` — контракт дерева (файлы или тег)
- `lib/scripts/check-semver.mjs:classify` — какой шаг версии требуют изменения
- `lib/scripts/prerelease.mjs:defaultSteps` — шаги, имена и итоги; `:scenarioHouse` — дом сценария сервиса
- `lib/scripts/check-package.mjs:live` — живой прогон из установленного пакета
- `.github/workflows/release.yml#«Publish to npm»` — dist-tag `next` для версий с дефисом

**Не здесь**
- долгий прогон `lib/bench/soak.mjs` → M-BENCH; штамп и ревизия движка в схеме → M-BOOTSTRAP.
