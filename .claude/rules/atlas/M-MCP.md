---
paths:
  - 'lib/src/{mcp,describe}.ts'
synced: 0bb10f1
---
# M-MCP — инструменты MCP: `letopis/mcp` и `letopis mcp`, описание модели `letopis_model`

**Инварианты и грабли**
- Описание модели — только у `letopis_model` (`describe.ts` нет в `exports`). `schema` классов реестра — `resolved` из строки `Class`: наследование уже развернула база, предков не сливать.
- `examples` — цепочки `me.Класс(…)`; «найти» берёт те же образцы (`sample`), что «создать». Строки и ключи — только через `lit`: поля, `enum` и `examples` пишут жильцы. Модель больше `maxBytes` — сначала без `examples`, затем `brief`.
- Тексты: описания инструментов и `instructions` — строки `mcp.ts` у схем; отказы, пояснения к данным базы и окно подтверждения удаления — ключи `lib/src/messages/mcp.ts`.
- Права — только базы: инструменты зовут цепочки фасада, слой их лишь сужает (шапка файла). Сервер — только корню квартиры жильца (`open`/`resume`/`accept`, `DbInternals.resident`): консьерж (`isHouse`), `db.in`, `db.as` — `mcp.resident_required`, нет сессии — `mcp.no_user_session` (оба кодом `user_session_required`); `begin()` — `mcp.explicit_tx` (`invalid_query`). Классы прав (и `update`, и `delete`) — только с `allowAclWrite`. `upsert` без `rev` — сознательно.
- Обход RLS (`DbInternals.allTenants`, флаг подключения) — `bypass_rls`, опции «разрешить» нет.
- `createMcpServer` зовут на каждое соединение stdio и запрос HTTP (`cli.ts` — ещё до протокола): он дешёвый (`ctx()`), общее — только на уровне модуля (`STATE_KEY`, `sdkLoad`).
- Обработчик — только через `guard(tool, fn)`: он ставит пределы времени (`txLimits`) и пишет журнал; мимо него — в SDK без обёртки. В `failure` вне обёртки — только `code`; `message` без префикса `letopis: <код>: `; ошибка не из letopis — `code: internal` и `sqlstate`. Ошибки входной схемы отклоняет SDK — без `structuredContent`.
- Пределы: `maxRows` 100 (1–10 000), `maxBytes` 50 000 (1 000–50 000 000), `timeoutMs` 10 000 (100–300 000; `lock_timeout` — половина, ≥ 50 мс; отмена — `timeout`). `fit` пропускает хотя бы один элемент. В запросе ограничены `rows`/`ids` (`limit + 1` → `more`), `countBy` и `versions` (`maxRows + 1`). Шагов ≤ 16, `$or` ≤ 64.
- Курсор: base64url `{ f, d, v, id }` без подписи (подделка сдвигает начало); другая сортировка — `invalid_query`.
- Удаление подтверждает хэш `operationOf` (схема, квартира, класс, цели, строки превью с `$action`, `$depth`, `$count`), а не `operation` агента. Скрытые правами строки (`$hidden: 'restrict'`) — тоже `delete_restricted`. В `db.begin()` превью повторяется, сверяется и уходит в `delete({ confirm, expect })`. HTTP в ревизии 2025 — всегда отказ; в 2026-07-28 `requestState` подписан `STATE_KEY` с аккаунтом, квартирой и сроком (10 мин), иначе — `confirmation_required`.
- letopis грузится без SDK: `index.ts`, `core.ts` и `cli.ts` не импортируют `mcp.ts` и `@modelcontextprotocol/*` статически (`check-package`).

**Что ещё менять вместе**
- Новое свойство класса (M-MODEL) → `ModelDescription`, `describeModel`; влияет на запись — ещё `createExample`, `findExample`; новый системный класс — `SYSTEM_CLASSES`.
- Новый инструмент: `registerTool` через `guard`; имя `[A-Za-z0-9_]`; корень схемы `type: object` без `anyOf`/`oneOf`; аннотации; `checkKeys` = свойства схемы; `instructions`; `mcptool.*` в `guide/coverage/api-docs.ts`; README «Агенты и MCP», шпаргалка §11.
- Оператор фильтра — запись `OPERATORS` (`lib/src/ops.ts`): из неё строятся `OPS`, `OP_NAMES` и описание `letopis_query`; новый `OpArg` — ветка `OP_ARGS`; README — `npm run ops:tables`. Терминал (`TERMINALS`, `PAGED`): текст `describeQuery` руками.
- Новая опция `McpOptions`: `MCP_OPTIONS`, `limitsOf`, `mcpopt.*`, README «Экспорты пакета». В `letopis mcp` (`cli.ts`, M-MODEL) — только `--write`.
- Код отказа — README «Ошибки» и `examples/errors/03-strict-mcp-errors.ts`.
- Контракт API (`npm run api:contract`, `lib/api-contract.json`) — экспорты `letopis/mcp` и коды `lib/src/messages/mcp.ts`.
- Обновление SDK — весь `mcp`: подтверждение — на API ревизии 2026-07-28.

**Состояние и побочки**
- Модуль: `STATE_KEY` (случайный на процесс), `sdkLoad` (кэш SDK).
- База: `ctx()` на каждый `createMcpServer`; запись — версии с причиной `mcp: letopis_write`; удаление — превью, затем транзакция.
- Журнал фасада (`DbInternals.log`): `mcp.call` (инструмент, время, исход), отказ — и `error`.
- Файлов, env и транспорта нет: транспорт — у приложения, `LETOPIS_*` читает `cli.ts`.

**Неимпортные связи**
- `lib/src/core.ts:makeDb` и корень квартиры в `lib/src/house.ts` → `registerDb`/`registerHouse` (`lib/src/internal.ts`) ↔ `checkCredentials`: признак не со слов вызывающего, поэтому `internal.ts` нет в `exports`.
- `ctx()` (`lib/sql/20-context.sql`): колонки `account`, `tenant` читаются сырым SQL по именам.
- Превью удаления (`$action`, `$depth`, `$hidden`, `$count`) ↔ окно и хэш: новое действие каскада — правка `write`.

**Проверка**
- Примеры со снимками: `examples/mcp/01-agent-tools.ts`, `examples/mcp/02-options.ts`, `examples/errors/03-strict-mcp-errors.ts`, `examples/security/02-timeouts.ts`; по HTTP — `services/helpdesk/scenario.mjs`; всё — `npm run prerelease`; ещё `npm run typecheck`.
- Сигналы: отказ — `isError` и `structuredContent.error.code`; запись агента — `reason: 'mcp: letopis_write'` в `versions`; `letopis mcp` — stderr и код 1 (код 2 — нет `--pass` или `--api-key`).

**Точки входа**
- `lib/src/mcp.ts:createMcpServer` — опции, допуск, инструменты
- `lib/src/describe.ts:describeModel` — описание модели и примеры цепочек
- `lib/src/mcp.ts:checkCredentials` — отказы подключению
- `lib/src/mcp.ts:failure` — форма отказа
- `lib/src/mcp.ts:query` — JSON-цепочка, пределы, курсор
- `lib/src/mcp.ts:write` — запись, превью, удаление
- `lib/src/mcp.ts:confirmDelete` — elicitation в двух ревизиях

**Не здесь**
- `letopis mcp` (флаги, env, коды выхода) → M-MODEL; фасад и `internal.ts` → M-API; `ctx()`, сессии, ACL → M-ACCESS; цепочки, `after`, `versions` → M-QUERY; превью и каскад удаления → M-WRITE, M-ENGINE.
