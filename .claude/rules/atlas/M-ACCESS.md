---
paths:
  - 'lib/sql/{20-context,50-acl,80-auth}.sql'
  - 'lib/src/acl.ts'
synced: 0bb10f1
---
# M-ACCESS — контекст, сессии, матрица прав и RLS, ключи, вход, квартиры (сторона базы)

Node-сторона входа и дома — M-HOUSE.

**Инварианты и грабли**
- `ctx()` только читает: сессия по `token_hash(letopis.token)`, аккаунт включён и лежит в System. Консьерж (категория Service, сессия с tenant = System) работает в квартире `letopis.tenant` (`db.in`; включённая — `tenant_ok`, или System) и от имени жильца `letopis.account` (`db.as`): только `kind = 'person'`, прописанного там (`member_row`). Жилец — только в квартире ключа (`secret.tenant`), пока прописан; иная квартира — `tenant_locked`, подмена — `impersonation_denied`. Нет токена, сессии или аккаунт выключен — пустой контекст; консьерж без `letopis.tenant` — контекст без квартиры; прочее — ошибка.
- Аккаунты — только в System: квартира — `Account` с `kind = 'tenant'`, жилец — `kind = 'person'`.
- Секреты входа: база хранит H2 = sha256(H1), библиотека подаёт `sha256:<H1>`; хранимое H2 входа не даёт. Через `token_hash` — токены, ключи и коды из писем; пароль — scrypt, секрет TOTP — как есть, пропуск консьержа — запечатан или открыт.
- Счёт правила (`acl_cands_for`, `acl_api_for`, `acl_role_for`): ключи маски группы + 1 за маску класса, действия или роли + листья условия (≤1000) + 1 у запрета + вес; больший побеждает. Ничья «можно» против «нельзя» — строка скрыта, роль не выдаётся, `acl_check`, `acl_check_data`, `acl_check_role` — `acl_ambiguous`. Нет кандидатов — правило по умолчанию (deny на свежем доме, ролей не даёт).
- Вес правила квартиры ≤999 (`acl_rules` обрезает, запись выше — `rule_weight`); правила `concierge` от `tenant_create` (консьерж 1 000 000, owner 100 000) и System — с весом как есть. Метки прописки — только в правилах той же квартиры (`acl_group_ok(…, p_same)`). `letopis.*` — только правила System: `letopis_allowed` (`lib/sql/90-time.sql`; админ-подключение — без правил); `acl_require` никто не зовёт.
- Классы плана — по одному на имя, как в `class_row` (M-ENGINE): свой класс квартиры, иначе System.
- Маски `Resource` — только строки; не строка — «неизвестно»: разрешение не действует, запрет — на всех; у `endpoint` — и запрет не действует (`acl_endpoint_ok`). Длина ≤256, скобок ≤8 уровней (`mask_too_complex`).
- `trg_entity_acl`: правило меняет его владелец или консьерж (`rule_foreign`), по умолчанию — никто (`rule_default_protected`); обратное решение той же пары — `rule_flip`, спор при равном счёте — `rule_tie`. Прописка — только приглашением (`member_invite_only`); каждую добавленную и снятую роль разрешает ресурс ROLE (`acl_role_for`), консьержу — всегда. Без owner квартира не остаётся (`trg_member_owner`, `last_owner`). Каскад удаления — `acl_delete_guard`.
- Политики: `acl_ok(acl_all, acl_plan, …)` встраиваемая; в функциях владельца — `acl_row_ok` и `row_visible` (условие `entity_select`/`log_select`, по нему отбирают `find_*`).
- Пропуск прав `acl_token`: HMAC ключом строки KEY (id = System), актор, квартира и счётчик `acl_bump` (сливает `meta`); неверный пропуск — план заново.
- Вход — только консьерж (`auth_service_required`; кроме `login_apikey`). Пароль сверяет Node (scrypt), база отдаёт хэши: `auth_password_get` — 5 попыток за 15 мин на контакт (`auth_throttle`). Пароль, ключ API, пара и внешний вход открывают одну квартиру; код доказывает контакт, квартиру выбирает `login_code`. TOTP квартиры: без кода — `{ totp: true }`; `auth_totp_check` — окно ±1 шаг, 5 неудач закрывают на 5 мин.
- Ключи жильца (`key_*`) — сам, в квартире сессии, после недавнего входа (`auth_self(true)`: 10 мин, не APIKEY/KEYSECRET/INVITE, при TOTP — с TOTP; `key_list`, `key_verify_totp` — `auth_self(false)`); служебные виды `secret` `auth_kind_ok` не принимает. `key_revoke` ключа API или пары гасит только его сессии (`auth_kill_cred` по `meta.cred`), прочих — сессии жильца в квартире (`auth_kill`); сигнал `session:<16 hex H2>`. Вход и отзыв упорядочены блокировкой строки ключа.
- Сессия при входе — `now + ttl` (7 дней по умолчанию, ≤30, `new_session`), продление — `session_refresh` (не дольше `session_end`); выписка гасит ключи и сессии квартиры (`trg_member_ad`). `invite_open` заново сверяет право звавшего; `invite_strike`: 5 неудач гасят приглашение.
- `me.acl` (`makeAcl`) пишет цепочками фасада, проверяет база. Alias: `role:<роль>:ACCOUNT`, `class:<класс>[условие]:<ОП>`, `api:<маска>:API`, `assign:<роль>:ROLE`; ресурс — `upsert` целиком, правило — `upsert` по `[Group, Object]`; `deny` после `grant` той же пары — `rule_flip` (сначала `revoke`). `everyone: true` — `grant`/`deny` пишут группу `everyone:ACCOUNT`, `revoke` и `list()` учитывают и `authenticated:ACCOUNT` System; `revoke` цели `'*'` снимает и `all:<ОП>` System (`v5Id(System, 'Resource', [alias])`). `list()` — правила квартиры сессии; `people()` — `member_people`; новую прописку `roles()` заводит только консьерж. В явной транзакции фасада — запись в ней, иначе своя `begin()`.

**Что ещё менять вместе**
- Новая функция владельца, открытая консьержу: проверка актора в теле и снимок `examples/security/06-owner-functions-masks.ts`.
- Смена видимости: `row_visible()`, политики `entity_*`/`log_select`, `find_*` (`lib/sql/70-read.sql`).
- Новый класс прав: `acl_bump` в триггерах, `ACL_CLASS_NAMES` (`lib/src/types.ts`).

**Проверка**
- `cd examples && npm run check -- access/`; так же разделы auth, invites, security.
- Цена прав: `cd lib && npx tsx bench/acl-cost.mjs`.

**Точки входа**
- `lib/sql/20-context.sql:ctx` — контекст запроса
- `lib/sql/50-acl.sql:acl_cands_for` — счёт и кандидаты
- `lib/sql/50-acl.sql:acl_plan_cached` — пропуск прав
- `lib/sql/50-acl.sql:trg_entity_acl` — защита матрицы и прописок
- `lib/sql/50-acl.sql:entity_select` — политики RLS
- `lib/sql/80-auth.sql:login_code` — вход
- `lib/sql/80-auth.sql:key_revoke` — ключи жильца
- `lib/sql/80-auth.sql:invite_accept` — приглашения
- `lib/src/acl.ts:makeAcl` — me.acl: check, checkData, checkRole, people и обёртка
