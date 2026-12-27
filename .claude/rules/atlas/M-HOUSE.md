---
paths:
  - 'lib/src/{house,auth,token-hash}.ts'
synced: 0bb10f1
---
# M-HOUSE — консьерж `connect(pass)`, квартиры (Room), вход по ключам, приглашения, почтальон; Node-сторона входа

**Инварианты и грабли**
- Секрет (токен сессии и приглашения, код из письма, секрет пары, ключ API) уходит в базу как `secretParam` — `sha256:<hex H1>` с меткой `letopis:secret:`; база хранит H2 и сверяет `token_hash` (`lib/sql/20-context.sql`): журнал сервера с параметрами значений не видит, а хранимое H2 на вход не подать. Ключ API — `apiKeyParam` (хэш + 12 знаков префикса). Как есть уходят код TOTP (`login_*`, `key_verify_totp`) и ключ консьержа в `setup()` (`bootstrap_service`, `concierge_pass` — M-BOOTSTRAP).
- Пароль хэширует и сверяет только Node (scrypt, `scrypt$N$r$p$соль$хэш`); база хранит готовый хэш. `verifyHash` берёт N, r, p из строки (подходят импортированные хэши), память ≤ 64 МБ; негодные параметры — `access.bad_scrypt_params`, а не `false`. Нет контакта — `dummyVerify` (один холостой scrypt, а неверный пароль сверяется с каждым паролем контакта); пароль длиннее 1024 знаков — отказ без scrypt, но `auth_password_get` уже засчитал попытку (5 за 15 минут закрывают вход). `tenant` у входа паролем проверяется после пароля, отказ тот же — `api.auth_failed`.
- Пароль у каждой квартиры свой: пароль другой квартиры того же аккаунта — `api.password_reused`. В `keys.setPassword` сверка и запись — одна транзакция под замком `key_password_own`; в `accept` — хэши из `invite_open`, промах засчитывает `invite_strike` и может сжечь приглашение (`api.invite_attempts`). До транзакции — только scrypt нового пароля; сверка с паролями других квартир (тоже scrypt) идёт внутри, под замком контакта.
- Токены приглашений и коды не возвращаются никому: их получает почтальон внутри транзакции записи (`once`, `rootOnce` — без повторов, иначе второе письмо). Ошибка почтальона — `api.postman_failed` и откат; через тот же дом почтальон в базу не ходит (соединение занято, у PGlite — навсегда). Без почтальона — `api.no_postman` до базы. Контакта нет или код запрошен сверх частоты — ответ тот же (письма нет или `resent`): по ответу не узнать, есть ли жилец.
- Неверный код из письма — везде `api.code_failed` (`open`, `tenantsOf`, `changeContact`); неверный TOTP: при входе паролем — `api.auth_failed`, кодом — `api.code_failed`, `keys.verifyTotp` — `false`; вход кодом в аккаунт с несколькими квартирами без `tenant` — `api.tenant_required` (`detail.tenants`); TOTP включён, а кода нет — `api.totp_required`. Код смены контакта — поле контакта, лишний аргумент — отказ (`noExtraArgs`).
- Корень жильца (`open`, `resume`, `accept`) и корень консьержа (`in`, `as`) различает `resident` в `registerDb`. Только жильцу (`api.resident_only`): ключи, `leave`, `deleteAccount`, `closeAll`, `changeContact`; `changeName` — жильцу и `as`, не `in`. `close()` жильца гасит его сессию, консьержа — ничего; `load` и `maintain` Proxy прячет (`HIDDEN`).
- Необратимые `me.deleteTenant()`, `me.deleteAccount()` — без аргументов (аргумент — отказ); чужой аккаунт удаляет консьерж `db.deleteAccount(uuid)`, последнего owner не даёт база (`last_owner`).
- Имя квартиры → id через `tenantCache`: устаревшее имя при `tenant_denied` — один повтор по свежему списку (`inTenant`); имена уникальны без учёта регистра.
- `connect`: пропуск — `parsePass` (`boot.pass_invalid`); `letopis_bypass=1` (PGlite) — `max: 1`, без LISTEN, `allowBypassRls`; 28P01/28000 — `boot.pass_stale` (rotate, demolish). `registerHouse` — MCP отвечает консьержу `mcp.resident_required`.
- В логе нет значений ключей: вид входа — `methodOf`, неудача — `auth.fail`.

**Что ещё менять вместе**
- Новая опция `ConnectOptions` (`lib/src/core.ts`) → `HOUSE_OPTIONS` (там `satisfies`) или `Omit` в `HouseOptions`.
- Новый вид ключа → `Key`, `loginToken`, `methodOf`, `KEY_EXTRA`.
- Новое свойство квартиры → `RoomExtra`, `DB_METHODS` (`lib/src/types.ts`), `ROOM_ONLY` (`lib/src/core.ts`), пример в `covers`.
- Новый метод, отказ или текст → ключ `api.*` в `lib/src/messages/api.ts`, `cd lib && npm run api:contract`, `lib/README.md`, `lib/AGENT-CHEATSHEET.md`, `lib/llms.txt`; событие лога → `lib/src/messages/log.ts`.
- Формат хэша секрета → `token_hash` и разбор `sha256:<hex>:<префикс>` в `login_apikey` (`lib/sql/20-context.sql`; иначе не войдёт ни один ключ, и `connect(pass)`) и `sessionTag` (`lib/src/cache.ts`, сигнал `session:<16 hex>`).

**Состояние и побочки**
- Диска и сети, кроме базы, нет; срок сессии по умолчанию 7 дней (`open`, `accept`, `refreshSession`). Каждая сверка пароля — scrypt до 64 МБ памяти.

**Неимпортные связи**
- Функции базы зовутся строкой `${S}.<имя>` (`login_cred`, `login_code`, `invite_*`, `code_issue`, `contact_*`, `key_*`, `account_delete` — `lib/sql/80-auth.sql`); форму их JSON (`code`, `to`, `resent`, `tenants`, `totp`) разбирают здесь — меняешь форму, правь обе стороны.
- `connect` грузят динамическим `import('./house.js')` `lib/src/cli.ts` и `lib/src/up.ts`.

**Проверка**
- Примеры со снимками (`cd examples && npm run check -- <фильтр>`, фильтр один — `auth/`, остальные по одному): `examples/auth/` 01–06 (ключи, сессии, выписка, веб-вход, код, смена контакта), `examples/invites/01-invite-path.ts`, `examples/invites/02-edges.ts`, `examples/access/01-residents.ts`, `examples/access/03-roles.ts`, `examples/security/03-login-limits.ts`, `examples/security/04-secrets.ts`.
- Сценарии `services/*/scenario.mjs` (helpdesk — код и TOTP, остальные — пароль); всё — `cd lib && npm run prerelease`.

**Точки входа**
- `lib/src/house.ts:connect` — консьерж, методы House
- `lib/src/house.ts:loginToken` — вход по виду ключа
- `lib/src/house.ts:wrapRoom` — корень квартиры, ключи жильца
- `lib/src/auth.ts:verifyHash` — сверка scrypt
- `lib/src/token-hash.ts:secretParam` — секрет для параметра запроса

**Не здесь**
- Сторона базы: контекст, сессии, права, функции входа → M-ACCESS; ядро подключения `openDb`, `roomOf` → M-API; `setup()` и пропуск консьержа → M-BOOTSTRAP; журнал → M-LOG; MCP → M-MCP.
