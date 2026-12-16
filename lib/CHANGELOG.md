# Changelog

Формат: [Keep a Changelog](https://keepachangelog.com/), версии — semver. Что обещают патч, минор и мажор, — раздел
«Версии и совместимость» в README; шаг версии сверяет `npm run check:semver`. С 1.4.2 у правки ядра (библиотеки и SQL)
в конце пункта указан источник находки: «Источник: тест», «пример», «сервис», «ревью», «soak» или «внедрение».

## [4.1.0] — не выпущена

Минор: новые методы, опции и код ошибки, ревизия движка (12) прежняя; обновление 4.0.x → 4.1.0 — заменой пакета и
обычным `setup()` дома (файлы SQL изменились: до него `connect()` предупреждает о штампе), дом не перестраивается.

### Добавлено
- Журнал для приложения-потребителя (задача #37, запрос платформы данных):
  - `me.with(ctx)` — тот же корень квартиры или транзакция с контекстом приложения (`requestId` и т. п.) в каждом
    событии журнала, поле `ctx` (и в событиях `sql`); `begin()` и `transaction()` внутри наследуют контекст, повторный
    `with` дополняет; контекст копируется целиком, секреты в нём маскируются; не простой объект или функция в нём —
    `invalid_data` (`api.with_ctx`);
  - опция `logDbDetail` у `connect()` и `setup()`: DETAIL и HINT ошибки PostgreSQL полем `db` события `error` — только
    с опцией и порогом `debug`; по умолчанию выключена, значения данных из DETAIL в журнал не идут;
  - `slowMs` теперь и для операций корня (`sql`, `transaction`, `begin`, `load`, `maintain`, `ping` и др.):
    предупреждение `api.slow_op` с `op` и `ms`;
  - `db.ping({ timeoutMs })` и `me.ping()` — проверка здоровья базы для `/health`: `{ ok: true, ms }`, `timeout` или
    новый код `unavailable` (исходная ошибка — в `cause`); событие `ping`.
  Имена `with` и `ping` заняты методами корня: класс с таким именем не создать. Пример `logging/02-consumer`.
  Источник: внедрение.
- Обновление дома между ревизиями движка без потери данных (задача #28): обычный `setup()` на доме прошлой ревизии той
  же мажорной линии накатывает миграции `sql/migrate/NNNN-*.sql` от ревизии дома до ревизии пакета и затем функции —
  одной транзакцией под блокировкой дома; ошибка любого шага откатывает всё и называет файл
  (`letopis.setup: migrate/<файл>: …`). Ответ `setup()` — с полем `upgraded: { from, to, migrations }`, журнал —
  `boot.log_upgrading` и `boot.log_upgraded`. `connect()` к дому прошлой ревизии предупреждает `api.schema_older`.
  Порядок обновления и обязательная резервная копия — README, «Обновление пакета и дома». Проверка механизма — шаг
  `migrate` в `npm run prerelease` (перенос данных, пропуск чужих номеров, откат при ошибке посреди цепочки).
  Источник: план прод-уровня.
- Мастер-ключ, которому выдали `ADMIN OPTION` на роль владельца, но не право ею стать (`set false`): служебные
  команды (`letopis load`, `maintain`, `types`) отказывают `admin_required` (`api.owner_no_set`) с командой `grant`,
  а не сырой ошибкой базы «permission denied for schema» (задача #49). Пример `install/08-master-key-no-set`.
  Источник: внедрение.

### Изменено
- `maintain()` на больших объёмах (задача #51): индекс уборки `secret_sweep` (вид и срок) и момент уборки значением, а не
  `clock_timestamp()` в условии. 10⁶ живых сессий и 10⁶ живых кодов — порция 25 мс вместо 5,6 с. Индекс строит
  повторный `setup()` (на 2,1 млн строк таблицы секретов — около 6 с под блокировкой дома). Источник: замер.
- Комментарии схемы (задача #50): у колонки `secret.kind` — все виды строк (служебные `KEY`, `CONCIERGE`, `LOCK`,
  коды `OTP_<вид>`); у `concierge_pass` — пропуск хранится зашифрованным (AES-256-GCM, ключ из пароля мастер-ключа),
  открытым текстом — только у мастер-ключа без пароля. Меняется хэш файлов SQL: после обновления пакета `connect()`
  предупреждает о штампе, пока не накатят `setup()`. Источник: ревью.

## [4.0.1] — 2026-12-16

Патч: API и ревизия движка (12) прежние, обновление 4.0.0 → 4.0.1 — заменой пакета, дом не перестраивается.

### Исправления
- Мастер-ключ без суперпользователя — роль с `CREATEROLE` и `CREATEDB`, как в облачных PostgreSQL (например,
  Render): `letopis load`, `letopis maintain`, `letopis types` и `db.load` подключением мастер-ключом отказывали
  «permission denied for schema v2.<дом>». `setup()` выдаёт такой роли роль владельца дома с `inherit false`, а эти
  пути работали от самой роли. Теперь подключение мастер-ключом без суперпользователя открывается ролью владельца
  (параметр соединения `role`); наследование прав по-прежнему выключено, путь суперпользователя не изменился. Такие
  подключения идут напрямую к серверу, не через пулер. Пример `install/07-master-key-no-superuser`. Задача #43.
  Источник: внедрение.

## [4.0.0] — 2026-12-15

Мажор: дом, консьерж, квартиры и ключи вместо `up()` + `connect()` + `createTenant()`; приглашения по ссылке через
почтальона приложения; матрица прав со счётом, в которой роль — такой же ресурс, как класс. Ревизия движка 12; схемы
прежних ревизий пакет не обновляет — дом сносит `demolish()` и заново строит `setup()`, данные не переносятся.
Обратной совместимости нет: прежние вызовы удалены без псевдонимов. Дом, построенный предвыпусковой сборкой 4.0,
после обновления: `setup()`, затем `setup(…, { rotate: true })` и новый выпуск ключей API и пар жильцов (прежние
ключи, сессии, приглашения и коды не открываются — хранение ключей входа в выпуске другое), или снос и новое построение
дома (README, «Версии и совместимость»).

### Безопасность
- `createTenant(admin, schema, { name, user })` искал арендатора по имени. Повторный вызов с чужим логином прописывал
  вызывающего в чужого арендатора с ролью `owner` и выдавал ему токен сессии жертвы без проверки пароля: пароль
  записывался только для нового логина, а `new_session` вызывался всегда. На этом держались «Добавить сотрудника» на
  сайте и в README и все четыре демо-сервиса. Функция удалена; квартиры заводит консьерж (`db.createTenant(имя)`,
  занятое имя — `exists`), людей прописывает только приглашение (`me.invite` → `db.accept(token)`). Источник: ревью.
- Прописку нельзя завести или перенести на другой аккаунт записью `member` — только приглашением
  (`sql-access.member_invite_only`). Источник: ревью.
- Токен приглашения, код входа и код смены контакта не возвращаются ни жильцу, ни консьержу: их получает только
  почтальон приложения (`connect(pass, { postman })`), которого библиотека зовёт в той же транзакции, что и запись. В
  базе — только хэш. Источник: ревью.
- Аккаунт при `db.accept` определяется контактом приглашения: у аккаунта один контакт на весь дом, он же имя для входа.
  Owner одной квартиры не может позвать чужое имя для входа, сам принять приглашение и получить ключ к чужому аккаунту.
  Источник: ревью.
- Роль — ресурс матрицы: выдать и снять роль (в приглашении, правкой и удалением прописки) можно, только если правило
  разрешает это звавшему (`me.acl.grant({ role, assign })`); иначе `sql-access.role_denied`. Право писать `member` само
  ролей не даёт: раньше оно равнялось праву позвать человека с ролью `owner` и поставить `owner` себе, а запрет с
  условием на `member` открывал приглашения. Источник: ревью.
- `db.accept` заново проверяет по матрице право звавшего: он выписан или потерял право на роли приглашения — отказ
  `api.invite_lost`, приглашение гаснет. Источник: ревью.
- Правило «owner → всё можно» квартиры заводит `createTenant` с весом 100 000 и владельцем-консьержем; вес правил
  жильцов — не больше 999 (`sql-access.rule_weight`), условие даёт счёту не больше 1000: запрет жильца против owner
  не действует, снять правило owner жилец не может. Источник: ревью.
- Ключ открывает ровно одну квартиру; пароль аккаунта в другой квартире — отказ (`api.password_reused`): сверка и запись
  ключа идут одной транзакцией под замком контакта, два одновременных `accept` с одним паролем не проходят оба. Пять
  таких отказов по одному приглашению гасят его (`api.invite_attempts`): по пересланной ссылке пароль не перебрать.
  Источник: ревью.
- Сессия из `accept` аккаунта, который уже был, не считается недавним входом: правка ключей, смена контакта и удаление
  аккаунта — после входа паролем или кодом. Источник: ревью.
- Строка, на которой правила с равным счётом спорят, не видна и не правится, а остальные строки класса читаются:
  жилец с правом писать правила не может спорным правилом уронить чтение класса у других. Источник: ревью.
- Агент MCP работает только как жилец: `createMcpServer(me)` принимает корень квартиры, открытый ключом жильца;
  консьержу (`db.in`, `db.as`) — отказ `mcp.resident_required`. Источник: ревью.
- Чужое правило или ресурс матрицы не удаляются и каскадом: предпросмотр `delete()` и само удаление отвечают
  `rule_foreign` / `resource_foreign`; правило по умолчанию каскадом тоже не удаляется (`rule_default_protected`).
  Источник: ревью.
- У каждого дома своя служебная роль `letopis_a_<имя>` (длинное имя — хэш), в неё входит только роль консьержа этого
  дома: ключ консьержа одного дома не работает из роли другого. `demolish()` сносит и её. Ключ консьержа
  (`letopis_key`, `letopis_bypass`) и ключи `lts_…` маскируются в событиях лога и в тексте сбоя логгера. Источник:
  ревью.
- Имя квартиры уникально без учёта регистра: «Мир» и «мир» — одна квартира (`exists` с именем занявшей). Источник:
  ревью.
- Корень квартиры с погашенной сессией (выписка, выход, смена пароля) на любой вызов отвечает `no_session`, а не пустым
  ответом. Источник: внедрение.
- Глубокий обход `deep(max)` идёт по узлам, уровень за уровнем: каждый узел — один раз, сколько бы путей к нему ни
  вело; проверка «узел уже найден» — поиск по набору найденных, а не просмотр их списка (40 000 узлов — за секунды);
  `max` — не больше 1000 (`api.arg_expect_depth_max`, в SQL — `sql-time.deep_max`). Источник: ревью.
- `setup()` ставит роли консьержа пределы времени: оператор — 60 с, ожидание блокировки — 30 с, транзакция без
  запросов — 2 мин; опция `timeouts` — свои значения или `false`. Транзакцию `me.begin()`, закрытую сервером за простой,
  фиксация отказывает `tx_rolled_back` (`write.tx_idle_closed`). У сервера MCP — `timeoutMs` (10 с): предел оператора и
  ожидания блокировки каждого вызова инструмента. Превышение предела — новые коды `timeout` (`api.db_timeout`,
  SQLSTATE 57014) и `lock_timeout` (`api.db_lock_timeout`, 55P03) вместо сырой ошибки PostgreSQL. Служебные операции
  ставят своей транзакции свой предел, по умолчанию — без предела: `setup({ models, syncTimeout })`,
  `syncModels(…, { timeout })`, `letopis sync --timeout`, `maintain({ timeout })`, `letopis maintain --timeout`
  (неверное значение — `api.limit_value`). `maintain()` удаляет порциями по 5000 строк одного вида, каждая — своей
  транзакцией: большая очередь не упирается в предел оператора и уменьшается от запуска к запуску. Источник: ревью.
- Пределы попыток входа в базе: пять попыток паролем за 15 минут без удачного входа закрывают вход паролем на контакт
  на 15 минут; вход кодом он не закрывает. Новых кодов на контакт — не больше пяти за 15 минут (вход и смена
  контакта; у смены — на пару «аккаунт, новый контакт»): запрос сверх предела не отказывает, а отправляет почтальону
  ещё раз действующий код (`resent: true` в письме), ответ запрашивающему тот же. Неверные коды гасят сам код после
  `maxAttempts` попыток, контакт не запирается. Код выводится из id своей строки ключом дома (HMAC), в базе — только
  его хэш. Решение и счёт — под блокировкой строки счётчика: одновременные
  попытки идут по очереди и сверх предела не проходят. У пары ключ + секрет запирания нет (секрет — 192 случайных
  бита). Отказ — `auth_failed` (`sql-access.auth_throttled`, время снятия — в `detail.until`). Решение владельца
  15.12.2026 о раздельных счётчиках. Источник: ревью.
- Новый пароль — от 8 до 1024 знаков (`access.password_policy`); вход паролем длиннее 1024 знаков отказывает без
  вычисления хэша. Источник: ревью.
- Сессия живёт не дольше 30 дней от входа: `ttl` больше 30 дней — `sql-access.session_ttl_max`, продление за этот срок
  не выходит, сессия ключа — не дольше срока ключа. Ключ API и пара ключ + секрет без `ttl` живут 365 дней;
  `issueKeySecret` принимает `ttl`, истёкшая пара не входит. Источник: ревью.
- Пропуск консьержа хранится в доме зашифрованным ключом из пароля мастер-ключа (`letopis-sealed:v1:`); прежняя
  открытая запись шифруется при следующем `setup()`. Другой мастер-ключ — `boot.pass_sealed`, `rotate: true` выпускает
  новый пропуск; мастер-ключ без пароля — предупреждение `boot.pass_unsealed`. Пароль роли консьержа уходит на сервер
  проверочным значением SCRAM-SHA-256. Источник: ревью.
- Токен сессии уходит в настройку транзакции `letopis.token` хэшем `sha256:…`; ключ API, секрет пары, коды и токен
  приглашения уходят в параметры запросов тоже хэшем `sha256:…` — sha256 значения с меткой домена. База хранит и
  сверяет sha256 от этого хэша (функция `token_hash`, через неё идут запись и сверка всех секретов входа): значение из
  копии базы на вход не подать. Исходная ошибка PostgreSQL в `err.cause` — без значений параметров запроса; ошибка
  базы без своего кода letopis — копия ошибки postgres.js без них. Подключение к серверу не на этой машине (в том числе параметр `host` строки) без проверки
  сертификата — предупреждение `api.connect_tls`: совет — `sslmode=verify-full` или `sslrootcert=system`, свой
  удостоверяющий центр — `NODE_EXTRA_CA_CERTS`. CLI с флагами `--pass`, `--api-key`, `--dsn` заменяет строку
  процесса на `letopis <команда>`. Источник: ревью.
- Блокировки семейства: класс квартиры, унаследованный от общей модели дома, — в семействе своей квартиры, его
  ужесточение не ждёт писателей других квартир; справка о пройденном шлюзе семейства в транзакции — отметки,
  подписанные ключом дома. Источник: ревью.
- Маска ресурса прав — не длиннее 256 знаков и не глубже 8 вложенных скобок (`sql-access.mask_too_complex`).
  Функции владельца схемы, открытые роли приложения, проверяют, кто их зовёт. Источник: ревью.

### Добавлено
- Кто за что отвечает: библиотека придумывает, хранит (только хэш, срок, счёт попыток) и проверяет секреты — ссылку
  приглашения и коды; почтальон приложения только доставляет. Приложение просит выдать секрет (`me.invite`,
  `db.requestCode`, `me.changeContact`), а не отправить его.
- `setup(ADMIN_DSN, 'shop', { models, seeds, pglite, signals, defaultRule, rotate, waitTimeoutMs, quiet })` — строит
  или достраивает дом и отдаёт пропуск консьержа; повторный вызов отдаёт тот же пропуск, `rotate` — новый (прежний
  гаснет сразу). `demolish(ADMIN_DSN, 'shop')` — сносит дом и его роли.
- `connect(pass, { postman })` → консьерж (`House`): `open(ключ)`, `resume(токен)`, `invitation(token)`,
  `accept(token, { password?, name? })`, `requestCode(контакт)`, `tenantsOf({ …контакт, code })`, `createTenant(имя)`,
  `in(квартира)`, `as(аккаунт, квартира)`, `tenants()`, `deleteAccount(аккаунт)`, `maintain()`, `close()`. Методов
  вещей у консьержа нет.
- Корень квартиры (`Room`, в текстах — `me`): цепочки `me.Класс(…)` и `invite`, `invites`, `revokeInvite`,
  `changeContact`, `deleteTenant`, `keys.*` (`list`, `setPassword`, `enrollTotp`, `verifyTotp`, `issueApiKey`,
  `issueKeySecret`, `link`, `revoke`), `leave`, `deleteAccount`, `closeAll`, `refreshSession`; свойства `tenant`,
  `tenantName`, `account`, `concierge`.
- Почтальон: `connect(pass, { postman })`, вызов `postman({ to, message })`: `to` — контакт `{ kind, address }`,
  `message` — `{ kind: 'invite', token, tenant, tenantName, roles, from?, expiresAt }`, `{ kind: 'code', code,
  expiresAt }` или `{ kind: 'contact', code, expiresAt }`. Ошибка почтальона — откат записи и код `postman_failed`
  (исходная ошибка — `err.cause`); почтальона нет — код `no_postman` до обращения к базе. Типы `Letter`,
  `LetterMessage`, `Postman`, `Contact`, `ContactAddress`, `InviteFrom`.
- Приглашение по ссылке: `me.invite({ email } | { phone } | { telegram } | { kind, address }, роли, { ttl })` →
  `{ id, expiresAt }`; контакт уже прописан — `sql-access.already_member`; новое приглашение на тот же контакт гасит
  прежнее. `db.invitation(token)` — посмотреть, ничего не меняя: `{ tenant, tenantName, to (адрес под маской), roles,
  from?, expiresAt, status, hasAccount }`, `status` — `active | expired | revoked | used`. `db.accept(token,
  { password?, name? })` — один вызов и для нового человека, и для существующего аккаунта; пароль по желанию.
  `me.invites()` → `{ id, to, roles, from?, expiresAt }`, `me.revokeInvite(id)`: свои приглашения — звавшему, все —
  консьержу и тому, кому матрица разрешает их роли. Типы `Invite`, `Invitation`.
- Вход: `db.open({ …контакт, password, tenant? })` — пароль сам выбирает квартиру; `tenant` — проверка: пароль открывает
  другую квартиру или такой нет — `api.auth_failed`, как у неверного пароля. Кодом — `db.requestCode(контакт)` →
  `{ expiresAt }` (ответ одинаков, есть такой жилец или нет), `db.tenantsOf({ …контакт, code })` → квартиры аккаунта
  (код не гаснет), `db.open({ …контакт, code, tenant? })`; квартир несколько, а `tenant` не задан — код
  `tenant_required` со списком в `detail.tenants`. Неверный код — `api.code_failed` и в `tenantsOf`, и в `open`; пять
  неверных вводов гасят код.
- `db.resume(токен)` с погашенной или истёкшей сессией — `api.session_closed` («сессия закрыта или истекла», код
  `auth_failed`).
- `db.contactOf(аккаунт)` — контакт аккаунта жильца (`{ kind, address }`); только у консьержа.
- Отказ записи цепочкой без права называет глагол и класс: `write.row_check_denied` («create() у Order: правила доступа
  не разрешают записать строку с такими значениями», `detail` — `{ class, action }`) и `write.rows_denied` с глаголом и
  классом; `api.row_check_denied` остаётся у записи сырым SQL.
- `restore({ expect, partial: true })`: у восстановленной строки `$action: 'restore'`, у пропущенной — `'skip'`.
- `demolish(ADMIN_DSN, имя, { quiet })`: дома с таким именем нет — без ошибки, `{ schema, dropped: false }`; неизвестная
  опция — отказ `api.unknown_option`.
- `createMcpServer` с консьержем (`connect(pass)`, `db.in`, `db.as`) — отказ `mcp.resident_required`, код
  `user_session_required`.
- `db.tenants()` и `db.tenantsOf(…)` отдают квартиры по имени, по возрастанию.
- `me.changeName(имя)` — человек меняет имя своего аккаунта (после недавнего входа, как `changeContact`); приложение
  от лица человека — на корне `db.as(аккаунт, квартира)`, без недавнего входа; на корне `db.in` — `api.resident_only`.
  Имя — от 1 до 200 знаков, пробелы по краям отбрасываются, иначе `sql-access.name_args`; ответ `{ name }`. Новое имя
  сразу видно во всех квартирах человека; правка — новая версия строки `Account` в журнале. Прямая правка строки
  `Account` цепочкой остаётся закрытой.
- `setup()` дома с именем, которое уже занято домом в другой базе того же сервера PostgreSQL, — отказ
  `boot.house_elsewhere`: роли дома общие на сервер, и второй дом с тем же именем менял пароль роли консьержа — пропуск
  первого дома переставал работать. `demolish()` не трогает роли, которые держит дом с этим именем в другой базе.
- `me.acl.people()` — люди квартиры: `[{ account, name, roles }]` по имени, затем по id аккаунта; в ответе те, чью
  прописку (`member`) вызывающий видит по матрице (хозяин и консьерж в квартире — все, жилец без правила на чтение
  `member` — только он сам); контактов нет, людей других квартир так не узнать. Тип `AclPerson`. Имя нового аккаунта
  (`db.accept(token, { name })`) по умолчанию — пустая строка: адрес контакта именем не становится.
- Опечатка в имени метода (`me.invitee()`, `.rowz()`): отказ `api.unknown_step` называет среди похожих и методы —
  `me.invite()`, `.rows()`, — а подсказка говорит, что это может быть опечатка в имени метода, а не класс.
- Глагол записи без терминала, к которому обратились как к ответу (`res.json(цепочка)`, `.length`), — отказ
  `api.verb_not_run` с подсказкой про `.rows()`, `.first()`, `.ids()`, `.count()` (раньше — «цепочка — не массив»).
- Неизвестная опция глагола записи (`create`, `update`, `upsert`, `delete`, `restore`) — отказ `api.unknown_option`, а
  не молчаливый пропуск: `create(data, { owner })` больше не проходит (владелец новой строки — шаг `.owner(аккаунт)`).
- Смена контакта: `me.changeContact(новый)` → код почтальоном на новый контакт → `me.changeContact(новый + code)`: имя
  для входа меняется во всех квартирах; занят — `sql-access.identifier_taken`.
- Матрица со счётом: для каждой строки, каждого действия API и каждой роли побеждает правило с наибольшим счётом (+1 за
  ключ маски группы, +1 за класс, действие или роль, +1 за поле условия, +1 у запрета, плюс вес). Правило по умолчанию
  «все → *» (deny; `setup({ defaultRule: 'allow' })` переключает) нельзя изменить или удалить; ролей оно не выдаёт.
  Правило меняет и удаляет только тот, кто его завёл, или консьерж: правка чужого правила (вес, `enabled`,
  `permission`), в том числе правил owner и консьержа, — `rule_foreign`; `rule_reserved` — только за попытку поставить
  признаки `default` и `concierge`.
- Роль в матрице: категория ресурса `ROLE`, `me.acl.grant({ role: 'manager', assign: 'staff' })` («manager может
  выдавать и снимать роль staff»; `assign: '*'` — все роли), `me.acl.checkRole(роль)`; у правила в `acl.list()` —
  `op: 'ROLE'`.
- Ничья «можно» против «нельзя»: строка скрыта, роль не выдаётся; ошибку `acl_ambiguous` отдают `acl.check`,
  `acl.checkData`, `acl.checkRole`. Запись правила, которое при тех же масках и равном счёте спорит с действующим, —
  отказ `sql-access.rule_tie` с обоими правилами в тексте; обратное решение поверх правила той же пары (`deny` после
  `grant` и наоборот) — отказ `sql-access.rule_flip`: сначала `revoke`.
- `acl.check` → `{ allow, rule, score }`, `rule.default` у правила по умолчанию; `acl.checkData` →
  `{ allow, all, candidates }`; тип `AclCandidate`.
- `db.deleteAccount(аккаунт)` — консьерж удаляет аккаунт жильца целиком: прописки, ключи, контакт, сессии; строки жильца
  переходят квартирам. Ответ `{ account, memberships, owned }`; последний owner какой-то квартиры — `last_owner`.
  Источник: внедрение.
- `db.maintain()` — обслуживание у консьержа: истёкшие и погашенные сессии, использованные и истёкшие коды, истёкшие
  приглашения. Тип `MaintainReport`.
- Коды ошибок `acl_ambiguous`, `last_owner`, `exists`, `auth_failed`, `postman_failed`, `no_postman`,
  `tenant_required`; события лога `setup`, `setup.step`, `tenant.delete`, `auth.invite`, `member.leave`,
  `account.delete`.
- Подсказки (`err.hint`) у `api.password_reused`, `api.key_form`, `api.resident_only`, `api.tenant_unknown`,
  `sql-access.tenant_exists`, `sql-access.resident_only`, `sql-access.bind_denied`, `sql-access.acl_ambiguous`, у
  отказов приглашения (`api.invite_unknown`, `api.invite_inactive`, `api.invite_lost`, `api.invite_attempts`) и у
  `sql-access.role_denied`, `sql-access.invite_denied`.
- CLI: `letopis load … --tenant <квартира>`; `letopis mcp --pass <пропуск> --api-key <ключ жильца>`
  (`LETOPIS_PASS`, `LETOPIS_KEY`). PGlite: предупреждение «права не проверяются» (`boot.pglite_no_rls`).

### Изменено
- `letopis sync` пишет модели консьержем как общие классы дома (System); `letopis types` выводит классы дома,
  `--system` — и системные классы движка.
- Имена `tenantName`, `account`, `concierge`, `invite`, `invites`, `revokeInvite`, `changeContact`, `changeName`, `deleteTenant`,
  `keys`, `leave`, `deleteAccount`, `closeAll`, `refreshSession` зарезервированы (`DB_METHODS`); `as` и `auth` — нет.
- Ревизия движка 12 (`FIRST_REVISION` = `DDL_REVISION` = 12): `connect` и `setup` на схеме прежней ревизии отказывают
  `boot.schema_old` с подсказкой `demolish`.
- `last_owner` — на любом пути, где квартира теряет последнего owner включённого аккаунта: `leave()`,
  `acl.roles(аккаунт, null)` и роли без `owner`, правка и удаление прописки цепочкой, удаление аккаунта — жильцом и
  консьержем; удаление квартиры не проверяется. Текст называет квартиру по имени — «квартира «Ромашка» осталась бы без
  owner» (`params.name`; `detail` — `{ tenant, name }`). Источник: внедрение.
- `create()` и `upsert()` сразу после шага, чья строка сама ссылается на новую (переход вперёд,
  `Customer(c).Contact()`), ставят конец к этому шагу, если он есть у нового класса, а если нет — отказ
  `write.create_forward`, а не строка без привязки. Создать и привязать одной транзакцией:
  `me.Customer(c).update({}).Contact.set(me.Contact().create(…))`. Источник: внедрение.
- `db.in`, `db.as`, `db.open({ …, tenant })` и `letopis load --tenant` находят квартиру по имени без учёта регистра
  (сначала точное совпадение).
- Времена в ответах — поля `expiresAt`, `createdAt`, строки ISO 8601 (`invite`, `invites`, `invitation`, `requestCode`,
  `keys.list`, `refreshSession`).
- В текстах ошибок корень квартиры называется `me` (`me.acl.grant`, `me.begin()`, `me.Класс(…)`), консьерж — `db`.
- Неверный аргумент метода цепочки или корня квартиры — отказ `invalid_query` при вызове, а не `TypeError`, ошибка
  PostgreSQL или молчаливый пропуск: `sort(['a', 'b'])`, `sort()` — `query.sort_field`; `sort('data.a', 'asc', 'data.b')`,
  `sort('data.a', 'DESC')` — `api.sort_args` (поле сортировки одно); аргумент не того типа — `api.bad_arg` (`limit(null)`,
  `limit(-1)`, `asOf(5)`, `alias(5)`, `cache(5)`, `create(данные, 'причина')`, `delete({ confirm: 'yes' })`, `me.lock()`,
  `me.commit('x')`, `` me.sql('select …') ``); лишний аргумент — `api.extra_arg` (`withDeleted(false)`, `rows(5)`,
  `me.deleteAccount(аккаунт)`); `Класс(5)`, `owner({})`, `me.revokeInvite()` — `query.bad_uuid`; `after(null)` —
  `query.cursor_shape`; неизвестная опция `count()`, `cache()`, `me.batch()`, `me.refreshSession()` — `api.unknown_option`.
  Источник: агенты.

### Удалено
| Удалено | Чем заменяется |
|---|---|
| `up()`, `up({ login, tenant, fresh, upgrade, serviceKey })`, `UpOptions`, `UpResult`, `LoginOptions` | `setup`, `demolish` |
| `createTenant(admin, …)`, `TenantOptions`, `TenantResult`, `sys_grant_all` | `db.createTenant(имя)`; правило «owner → *» у квартиры |
| `connect({ dsn, schema, token, apiKey, service, admin, owner, allowBypassRls, refreshSession, maintain, sql })`, `ConnectOptions` | `connect(pass, опции)`, `db.open`, `db.resume`, `db.maintain()` |
| `db.auth` (`verifyPassword`, `verifyOtp`, `verifyApiKey`, `verifyKeySecret`, `lookup`, `issueOtp`, `session`, `sessionFor`, `tenants`, `switch`, `purgeAccount` …), `AuthApi`, `LoginResult`, `Credential`, `SessionInfo`, `hashPassword`, `verifyHash` | `db.open(ключ)`, `db.requestCode`, `me.keys.*`, `me.deleteAccount()` |
| `db.as(аккаунт, { tenant, owner })` | `db.as(аккаунт, квартира)` у консьержа |
| роль `admin` в System и её правила, право `auth.*`, категории аккаунтов `Anonymous` и `Shadow` | — |
| `createMcpServer({ allowSystemAdmin })` | — |
| миграции `sql/migrate/`, `refuse1x` | `demolish()` + `setup()` |
| `APP_DSN`, `SERVICE_KEY`, CLI `--token` | пропуск |
| общая служебная роль `letopis_app` у домов | своя роль дома `letopis_a_<имя>` |

## [3.0.1] — 2026-11-04

Патч по полному ревью сайта и пакета: API и ревизия движка (11) прежние. Новое тело функции `delete_preview` схема
3.0.0 получает обычным `up()` той же ревизии (файлы ядра накатываются заново; до этого `connect()` предупреждает о
расхождении штампа).

### Исправления
- `db.close()`: после закрытия любой вызов подключения — цепочки (и созданные до закрытия), `begin`, `transaction`,
  `sql`, `auth.*`, `acl.*`, `as()`, `batch`, `maintain`, `load`, `watch` — отказ `invalid_query`, ключ `api.closed`.
  Раньше вызовы молча выполнялись и заново открывали пул, процесс не завершался. Повторный `close()` — без ошибки.
  Источник: ревью.
- Предпросмотр удаления (`delete()` без `confirm`) сообщает о строках каскада, которые пользователь не видит по
  правам: в конце ответа — по строке-сводке на действие (`$action: 'hidden'`, `$hidden` — `delete` | `unset` |
  `restrict`, `$count` — число; класс, id и данные скрытых строк не раскрываются). `delete({ confirm: true, expect })`
  сверяет и сводки (`preview_changed`, если число скрытых строк изменилось) и при строках `restrict` — видимых или
  скрытых — отказывает `delete_restricted` до удаления, `detail: { rows, others }`. Раньше предпросмотр выглядел
  чистым, а подтверждение падало `delete_restricted`. Источник: ревью.
- `issueOtp({ maxAttempts })`: не целое или вне 1–10 — `invalid_data` (`access.bad_max_attempts`); раньше значение
  принималось. Источник: ревью.
- `ttl` (`sessionFor`, `issueOtp`, `issueApiKey`, `verifyPassword`, `lookup`, `refresh`, `createTenant({ user })`):
  число секунд, интервал PostgreSQL (`'15 minutes'`) или короткая форма, как у `connect({ maintain })` (`'15m'`, `'2h'`,
  `'30s'`, `'1d'`); иное, ноль и отрицательные — `invalid_data` (`access.bad_ttl`) с подсказкой вместо сырой ошибки
  PostgreSQL 22007. Источник: ревью.
- `up({ login })`, когда установщик не может выдать роль приложения (PostgreSQL 16+, нет ADMIN OPTION), — `invalid_data`
  (`boot.login_grant_denied`) с подсказкой вместо сырого «permission denied to grant role». Источник: ревью.
- `invalid_class`: подсказка «сессия в личном арендаторе» — только для личного арендатора; в арендаторе без классов —
  «вызовите syncModels в нём» (`api.unknown_step_empty_tenant`). Источник: ревью.
- Журнал: маскируются поля, имя которых состоит из слов-секретов (`password`, `pass`, `pwd`, `token`, `secret`,
  `apiKey`, `authorization`, `cookie`, `credentials`, `otp`, …, и составные `newPassword`, `accessToken`); `bypass`,
  `passport`, `isPassive` и подобные больше не скрываются. Источник: ревью.
- CLI: ошибки разбора аргументов (неизвестный флаг, флаг без значения, лишний аргумент) — по-русски, с подсказкой
  `letopis --help`. Источник: ревью.
- Тексты ошибок: «предпросмотр» вместо «превью», «шаг роли» и «конец» вместо «слот», «объект» вместо «сущность»;
  подсказки `api.begin_arg`, `api.db_bad_value`, `model.transform_unsupported` — законченные фразы. Источник: ревью.

### Документация
- JSDoc (справочник сайта): тип `LOG_EVENTS` (объект «имя → { level, ru }»), поля `LoginOptions`, единицы `ttl`,
  `db.sql` с таблицами со схемой, поведение `db.close()`, методы `Registry`, параметры типа `End`; убраны внутренние
  подробности (пути файлов, ключи каталога, «фасад»). Источник: ревью.

## [3.0.0] — 2026-11-03

Мажор: безопасность по умолчанию и журнал событий. Удаление и восстановление без сверки с тем, что видел пользователь,
теперь отказ, а не молчаливое действие; `createTenant` проверяет свой первый аргумент; вместо голых `TypeError` и
вводящих в заблуждение отказов — ошибки letopis с подсказкой. Ревизия движка 9 → 11: схему 2.x обновляет
`up({ schema, upgrade: true })` (миграции `sql/migrate/0010-impersonation-no-account.sql` — новое тело `ctx()`, и
`sql/migrate/0011-key-lock.otp-enabled.sql` — новые тела функций входа по ключу, отзыва креда, OTP и TOTP; раздел
«Исправления»).

### Переход на 3.0
Что ломается и как переписать:

- **`delete({ confirm: true })` без `expect`** — отказ `invalid_query`, ключ `write.confirm_without_expect`, ничего не
  удалено. Удаляйте ровно показанное превью:

  ```ts
  const preview = await db.Item(id).delete().rows();          // показать пользователю
  await db.Item(id).delete({ confirm: true, expect: preview }).rows();
  ```

  Где удаление без превью — осознанный замысел (служебная чистка, удаление, подтверждённое в окне без показа
  каскада), — `delete({ confirm: true, all: true })`: удалить текущий состав целей без сверки (без фильтра — все
  строки класса, как прежде `all: true`). Правило одно для цепочек, `db.begin()`, `db.batch()` и `db.as()`.
- **`restore()` без `expect`** — отказ `invalid_query`, ключ `write.restore_without_expect`, ничего не восстановлено, и
  для явных id тоже (`db.Item(id).restore()`): между удалением и восстановлением объект могли вернуть, изменить и удалить
  снова — `restore()` вернул бы надгробие, которого пользователь не видел. Передавайте надгробия:

  ```ts
  const gone = await db.Item(id).delete({ confirm: true, expect: preview }).rows();
  await db.Item(id).restore({ expect: gone }).rows();
  // или по корзине: const tomb = await db.Item(id).withDeleted().rows(); restore({ expect: tomb })
  ```

  Вернуть то, что можно, — `restore({ expect, partial: true })`; осознанно вернуть все удалённые цели шага без сверки —
  `restore({ all: true })`. Предупреждение `write.restore_no_filter` снято: без `expect` и `all` теперь отказ.
- **`createTenant(admin, …)`** — `admin` обязан быть пулом `postgres()` (функция с `begin` и `unsafe`); строка DSN,
  подключение `connect()` letopis, `undefined` или другой объект — отказ `invalid_query`, ключ
  `api.create_tenant_admin` (раньше — `TypeError: sql.begin is not a function`). Имя схемы нормализуется как в
  `connect()` и `up()`: `createTenant(admin, 'salon', …)` работает со схемой `v2.salon` (раньше — сырая ошибка
  PostgreSQL `42P01`).
- Типы опций: `delete(opts?: DeleteOptions)` и `restore(opts: RestoreOptions)` (новые экспортируемые типы) —
  `delete({ confirm: true })` без `expect` и `all`, а также `restore()` без аргумента TypeScript отклоняет при
  компиляции. `confirm` — литерал `true`, а не `boolean`.
- `svc.as(id)` с id аккаунта, которого нет (не заводили или удалён), — `target_not_found`, ключ
  `sql-core.impersonation_no_account` «аккаунт … не найден» (раньше — `acl_denied` «действовать от имени этого аккаунта
  нельзя», как запрет прав). Запрет (System, сервис, системный администратор, выключенный аккаунт) — как прежде
  `acl_denied`.
- Связь, переданная полем данных (`create({ …, Member: id })`), — `invalid_data` с новым ключом `write.link_in_data`
  вместо `api.validation_failed_end`: текст сам называет ключи и синтаксис `.Роль.set(id)`. Ключ находит и имя класса
  на конце, если роль называется иначе. Код ошибки прежний.
- `connect({ apiKey | service | token })` со значением `null`, `''` (или не строкой) — отказ `invalid_data`, ключ
  `api.connect_empty_credential`, до подключения (раньше — подключение без сессии и `no_session` на первой записи;
  частый случай — повторный `up()` вернул `serviceKey: null`). Опция со значением `undefined` — как прежде, опции нет.
  Источник: ревью.

### Логирование
- Журнал событий: `connect({ log, logLevel, redact })` и `up({ log, logLevel, redact })`. `log` — функция
  `(event) => void` или объект с методами `debug`/`info`/`warn`/`error` (pino, `console`): вызов
  `logger[level](event, event.event)`. `logLevel` — `'debug' | 'info' | 'warn' | 'error' | 'off'`, по умолчанию
  `'info'`; ниже порога событие не собирается. `LETOPIS_LOG=<уровень>` — если `log` не передан, события пишутся
  JSON-строками в stderr. CLI: `letopis <команда> --log[=уровень]`.
- Событие: `{ ts, level, event, op, ms, tenant, account, tx, chain, rows, code, key, detail }`, у ошибок ещё `cause`.
  Секреты (пароли, токены, ключ сервиса, пароль в DSN, значения секретов) маскируются всегда; `redact: string[]` —
  дополнительные имена полей. `onQuery` остаётся; каждый SQL — ещё и событие `sql` уровня `debug`.
- События: `connect`, `close`, `up`, `migrate`, `sync`, `read`, `cache.hit`, `cache.miss`, `write`, `delete.preview`,
  `delete`, `restore`, `tx.begin`, `tx.commit`, `tx.rollback`, `tx.retry`, `auth.login`, `auth.logout`, `auth.revoke`,
  `auth.switch`, `watch.start`, `watch.stop`, `signal`, `maintain`, `warning`, `error`, `sql`. Уровни: `write`,
  `delete`, `restore`, `auth.*`, `up`, `migrate`, `sync`, `maintain` — `info`; `warning`, `tx.retry` — `warn`;
  `error` — `error`, а у штатного отказа — `warn` (ниже); `read`, `cache.*`, `tx.begin`, `tx.commit`, `sql`,
  `delete.preview` — `debug` (`tx.commit` транзакции с записью — `info`, ниже). Каталог событий —
  `lib/src/messages/log.ts`, слой — `lib/src/log.ts`.
- Ошибка PostgreSQL в событии `error` (сама или причиной ошибки letopis, поле `cause`) — только SQLSTATE и имена объектов
  схемы (`constraint`, `table`, `column`, `schema`, `datatype`, `routine`); её текст, `DETAIL`, `WHERE`, `HINT` и
  внутренний запрос в журнал не пишутся: в них бывают значения параметров и данных («Key (email)=(…)»,
  «invalid input syntax for type uuid: "…"»). У ошибки letopis параметры шаблона `value` и `text` в `msg` — `***`
  (`query.bad_uuid`, `api.db_bad_value`, курсоры), у строк в `detail` (превью удаления `write.preview_changed`, снимки
  `restore`) поле `data` — `***`. Сама ошибка, которую получает приложение, не меняется. Те же правила — у предупреждений
  `time.maintain_failed` и `log.notify_failed`. Источник: ревью.
- Штатный отказ — событие `error` уровня `warn`: коды `exists`, `conflict`, `target_not_found`, `not_deleted`,
  `delete_restricted`, `acl_denied`, `tenant_denied`, `no_session`, `duplicate`, `deleted`, `confirmation_required` и
  `invalid_data` с нарушениями данных (`err.issues`); прочие — уровня `error`. Источник: ревью.
- Фиксация в журнале: в `db.begin()` события записи (`write`, `delete`, `restore`, `raw`, `acl.change`, `auth.*` с
  записью) несут поле `tx`; `tx.commit` такой транзакции — уровня `info` с `detail.writes` (число операций записи),
  без записи — `debug`; `tx.rollback` — `info` с `detail.writes`. Событие записи с `tx` фиксацию не доказывает —
  доказывает `tx.commit` с тем же `tx`; вне `db.begin()` событие записи пишется после `COMMIT`. `tx.commit` у
  `db.transaction(fn)` (сырой SQL) — всегда `info`. Источник: ревью.
- Событие `up` — `detail.schema` (фактическое имя схемы) и `detail.requested`, если имя передано без префикса версии
  (`'salon'` → `'v2.salon'`); ответ `up()` — поле `schema`, как прежде. Источник: ревью.

### Добавлено
- `delete({ confirm: true, all: true })` и `restore({ all: true })` — осознанное действие без сверки (см. «Переход на
  3.0»). Экспорт типов `DeleteOptions`, `RestoreOptions`.
- `syncModels` до записи проверяет имена ролей концов: имя роли одно на арендатора, и роль, занятая системным классом
  (`User`, `Tenant` — класс `member`, ведут на `Account`; `Group`, `Object` — класс `rule`, ведут на `Resource`), может
  вести только туда же. Иначе `invalid_class`, ключ `model.end_role_system` «имя роли Group в классе Item занято
  системным классом rule (там Group ведёт на Resource) — выберите другое имя роли, например Team»; роль, которая в другом
  классе арендатора ведёт на другой класс, — `model.end_role_taken` (раньше — только отказ базы
  `sql-write.end_other_class` «конец Group в классе rule ведёт на другой класс»). Источник: ревью.
- `sort('code')` — имя поля данных без префикса — отказ с подсказкой «— может быть, data.code?» (ключ
  `query.sort_field_data`); имя без `data.` не принимается: колонки `at`, `rev`, `id` и поле данных с тем же именем
  разошлись бы. Источник: ревью.
- `api-contract.json` (машинный контракт API и ошибок) входит в пакет. Источник: ревью.

### Изменено
- `versions()` — по-прежнему терминал (промис строк), но метод цепочки на его результате (`versions().rows()`,
  `versions().sort(…)`) — `invalid_query`, ключ `api.versions_terminal`, с подсказкой «модификаторы — до
  `versions()`» вместо `TypeError: … rows is not a function`. Источник: внедрение.
- Инструмент MCP `letopis_write` (op `delete`) удаляет с `expect` — превью, которое подтвердил человек; расхождение под
  блокировкой — `conflict` (`write.preview_changed`), ничего не удалено. Параметры инструмента прежние.
- `db.acl.revoke()` и `db.acl.roles(account, null)` удаляют правила и членство как осознанное действие
  (`{ confirm: true, all: true }`); поведение прежнее.
- Подсказки об удалённом арендаторе, пользователе и членстве в `createTenant` (`boot.tenant_deleted` и соседние) и кода
  `not_deleted` называют `restore({ expect })` с надгробием из `withDeleted().rows()`.
- Текст кода `conflict` в каталоге перечисляет все случаи: `update` с `{ rev }` (`write.rev_conflict`),
  `delete({ confirm: true, expect })` с изменившимся превью или исчезнувшими целями (`write.preview_changed`,
  `detail.preview: []`), `restore({ expect })` объекта, который меняли после удаления (`write.restore_stale`).
  Подсказка `acl_denied` называет `db.acl.grant` (класс `rule`). Источник: ревью.
- Описание пакета в `package.json` — по-русски; агенту — `AGENT-CHEATSHEET.md` и `llms.txt` в пакете, исходный код
  доступен (PolyForm Noncommercial 1.0.0).

### Удалено
- Ключ каталога `api.validation_failed_end` (заменён `write.link_in_data`) и предупреждение `write.restore_no_filter`.

### Исправления
- Типы `hub(имя, поля)` и `link(имя, поля)` без третьего аргумента: короткая форма с полями и без опций проходит
  проверку типов (раньше TypeScript выбирал перегрузку полного описания и отклонял поле как лишнее ключевое слово;
  при выполнении форма работала). Источник: пример.
- Вход по ключу (`connect({ apiKey })`, `db.auth.verifyApiKey`, `db.auth.verifyKeySecret`) и отзыв ключа
  (`db.auth.revokeCredential`) синхронизированы по строке ключа: вход берёт её `for share`, отзыв — `for update`. Раньше
  сессия, открытая входом параллельно с отзывом, переживала отзыв: её токен оставался действующим. Теперь отзыв ждёт
  фиксации такого входа и гасит его сессию, а вход после отзыва ключа не находит. Источник: ревью.
- Код OTP и фактор TOTP, отключённые `setFlags(id, { enabled: false })`, не принимаются: `verifyOtp` — `null`,
  `verifyTotp` и вход с `totp` — отказ, `totpEnabled` — `false`, и для смены своих кредов отключённый TOTP не требуется.
  Раньше проверка кодов флаг не учитывала, и верный код отключённого OTP выдавал сессию. Источник: ревью.
- `setFlags(id, { enabled: false })` гасит сессии отключённого креда (ключ — открытые им, прочие виды — сессии
  аккаунта, как при отзыве) и берёт строку креда `for update`: вход по ключу, начатый параллельно, отключение дожидается
  и гасит его сессию. Последний действующий ключ сервиса не отключается (`acl_denied`, как при отзыве). Раньше
  сессии, выданные кредом до отключения, оставались действующими. Источник: ревью.
- Загрузчик сверяет цель вне загрузки со всеми ролями, где встречается её id: id объекта `Org` в ролях `OrgRef → Org`
  и `StaffRef → Staff` — `target_not_found` по второй роли. Раньше проверялась только первая ссылка на id, неверная
  вторая записывалась (триггеры загрузку не страхуют). Источник: ревью.
- Загрузчик: класс строки, удалённый между первым чтением реестра и блокировкой семейства, — отказ `invalid_class`
  (`write.load_class_not_found`), ничего не записано. Раньше строки писались по прежнему описанию удалённого класса.
  Источник: ревью.
- Слот со вложенной цепочкой с глаголом и читающим хвостом (`.OrgRef.set(db.Org(id).Ref().create(…).Org())`) получал
  у непустого результата id `undefined` — конец не ставился. Теперь — id строк хвоста. Источник: ревью.
- Чтение семейства, где потомок переопределил тип поля (`Item.price` — число, `Gift.price` — строка `'free'`):
  `sort('data.price')`, сравнения (`gt`, `between`, `inList` …) и агрегаты `min`, `max`, `sum`, `avg` больше не падают
  ошибкой приведения. Если у классов шага тип поля разный, значение, которое не приводится к типу поля класса шага, —
  `null`: при сортировке по возрастанию стоит после прочих, условию сравнения не отвечает, агрегат его пропускает;
  приводимое (`'7'`) сравнивается как число. Курсор `after()` такой строки — как курсор `null`. Источник: ревью.
- `lostRules()` и `syncModels().lost` сообщают о проверках `z.object(…).refine()`, `.superRefine()`, `.check()` на
  уровне объекта (путь — имя класса, `kind: 'refine'`); раньше они терялись молча. Источник: ревью.
- `paths()`: ключ повторного шага — первый свободный суффикс среди всех выданных ключей (алиасы `x`, `x_2`, `x` →
  `x`, `x_2`, `x_3`). Раньше третий узел получал ключ `x_2` и затирал второй. Источник: ревью.

## [2.1.0] — 2026-11-03

Правки по прогонам первых пользователей и агентов. Новые опции необязательны. Что меняется для работающего кода —
три места, каждое ниже отдельной строкой: **смысл `withDeleted()` не у последнего шага** (теперь — модификатор своего
шага), **ошибка PostgreSQL `22P02` приходит `LetopisError` с кодом `invalid_query`** (раньше — сырая ошибка
postgres.js, в том числе у `db.sql`) и **`syncModels` отклоняет преобразования Zod**. Прочие новые отказы — там, где
раньше была сырая ошибка PostgreSQL, `TypeError` или молчаливая ошибка (`db.begin(fn)` и неизвестная опция
`db.begin()`, гонка `delete({ confirm, expect })`). Ревизия движка 8 → 9: схему 2.0 обновляет
`up({ schema, upgrade: true })` (миграция `sql/migrate/0009-restore-rev.tenants-name.sql`).

### Добавлено
- `restore({ expect })` — восстановить ровно то, что ушло удалением: `expect` — надгробия `{ id, rev }` из ответа
  `delete()` или `withDeleted()`. Восстанавливаются только цели из `expect`, и только если последняя версия каждой — то
  же надгробие; иначе ничего не восстановлено, а отказ называет причину (строка ниже). Номер версии база сверяет ещё
  раз под блокировкой записи журнала: `restore(id, rev)` в SQL. Источник: внедрение.
- `restore({ expect, partial: true })` — вернуть удаление целиком, насколько можно: восстанавливаются цели, у которых
  совпал `rev`, а остальные не роняют операцию и приходят в ответе строками `{ …строка, $action: 'skip', $why }`,
  `$why` — `'restored'` (уже восстановлена), `'reissued'` (id занял новый объект с тем же ключом) или `'changed'`
  (после показанного удаления её меняли: удалили снова и т. п.); строка-пропуск — последняя версия цели (живая или
  надгробие). Проигранная гонка с другим `restore()` тоже становится пропуском. `partial` без `expect` — `invalid_query`
  (`write.partial_without_expect`). Продолжение цепочки после `restore()` идёт только от восстановленных. Источник:
  агенты.
- Отказы `restore()` — по смыслу, по записи журнала за последним надгробием цели (и в проверке до записи, и в базе под
  блокировкой — проигравший гонку видит версию победителя):
  - за надгробием `restore` — объект уже восстановлен: `not_deleted`, новый ключ `write.restore_already` (в базе
    `sql-time.restore_already`);
  - за надгробием `create` — id занял новый объект с тем же ключом (`create()` по ключу удалённого): `not_deleted`,
    `write.restore_id_taken` (в базе `sql-time.restore_id_taken`);
  - прочее (удалён снова с другим `rev`, не удалялся, гонка) — `conflict`, `write.restore_stale`.

  У всех трёх `err.detail.ids` — id этого вида; с `expect` `err.detail.stale` — все цели, которые не восстановить:
  `{ id, rev, expected, after, deleted, live, why }` (`rev` — последняя версия сейчас, `after` — вид записи журнала
  сразу за `expected`, `null` — её нет; `deleted` — последняя версия — надгробие; `live` — объект живёт; `why` — как
  `$why`). Несколько целей разного вида — `restore_stale`, если есть `changed`, иначе `restore_id_taken`, если есть
  `reissued`. Источник: внедрение, агенты.
- `delete({ confirm: true, expect: превью })` — удалить ровно показанное: превью строится заново в транзакции удаления и
  сравнивается с `expect` по `id`, `rev` и `$action`; расхождение — `conflict` (`write.preview_changed`, новое превью —
  `err.detail.preview`). Атомарно под гонкой: всё замыкание каскада (строки превью с `$action: 'delete'`) блокируется
  `for update` в порядке id, превью пересчитывается уже под блокировкой. Связь к удаляемой цели, вставленная раньше,
  попадает в новое превью (`preview_changed`); вставленная позже ждёт удаления и получает `end_target_missing` —
  непоказанное больше не уходит каскадом. Пустые цели: `expect: []` и целей нет — пустой ответ; `expect` непуст, а целей
  нет (удалены, невидимы) — `conflict` с пустым `err.detail.preview`. `expect` без `confirm` — `invalid_query`.
  Взаимоблокировку двух удалений повторяет операция из пула (`40P01`), в `db.begin()` — вызывающий. Источник:
  внедрение.
- `db.auth.revoke(token)` — выход пользователя по токену его сессии (право `auth.session`, как у `session(token)`);
  без аргумента — как прежде, выход подключения. Функция базы `auth_logout_token(text)`. Источник: внедрение.
- `db.auth.tenants()` — у арендатора ещё `name` (имя аккаунта арендатора) и `personal` (собственный арендатор).
  Источник: внедрение.
- Путь через удалённый узел одной цепочкой: `db.Member(id).withDeleted().Loan().withDeleted()` — удалённые выдачи
  удалённого участника (`withDeleted()` — модификатор своего шага, см. «Изменено»). Источник: внедрение.
- `versions()` шага с явными id отдаёт и историю удалённого объекта. Источник: внедрение.
- `connect({ schema: 'salon' })` — имя без точки дополняется до `v2.salon`, как у `up()`. Источник: агенты.
- Экспорт типа `Expected` (`{ id, rev, $action? }`) — строка `expect`.

### Изменено
- **Изменение смысла: `withDeleted()` — модификатор своего шага, а не всей выборки.** У последнего шага — как прежде:
  `db.Order(o).line().withDeleted()` — живые и удалённые строки живого заказа. Не у последнего — другой ответ:
  - было: `db.Order(o).withDeleted().line()` — живые и удалённые **строки** живого заказа (флаг относился к последнему
    шагу, где бы ни стоял);
  - стало: тот же вызов — заказ с удалёнными, а **строки только живые**; на такой вызов выводится предупреждение
    `api.with_deleted_step` (один раз на пару шагов).
  - Код, который ставил `withDeleted()` раньше последнего шага, переносят в конец: `db.Order(o).line().withDeleted()`;
    удалённые строки удалённого заказа — `db.Order(o).withDeleted().line().withDeleted()`. Опция `withDeleted`
    инструмента MCP `letopis_query` — по-прежнему последнему шагу. В цепочке записи `withDeleted()` любого шага, кроме
    шагов `restore()`, — `invalid_query`, как прежде у модификатора цепочки. Источник: внедрение.
- **Ошибка PostgreSQL `22P02` (значение не того типа) — `LetopisError` с кодом `invalid_query`.** Где бы она ни
  возникла — в цепочке, в `db.sql`, `db.transaction(fn)` или `tr.sql` в `db.begin()`:
  - было: сырая ошибка postgres.js, `err.code === '22P02'`, текст PostgreSQL (`invalid input syntax for type uuid:
    "42"`);
  - стало: `err instanceof LetopisError`, `err.code === 'invalid_query'`, `err.key === 'api.db_bad_value'`, текст —
    `letopis: invalid_query: значение не того типа: invalid input syntax for type uuid: "42"`; исходная ошибка
    PostgreSQL — в `err.cause` (`err.cause.code === '22P02'`).
  - Проверку `err.code === '22P02'` меняют на `err.code === 'invalid_query'` (SQLSTATE — из `err.cause.code`). Неверный
    id шага, фильтра `{ id }` или конца в цепочке до базы больше не доходит — строка о `query.bad_uuid` ниже. `40001` и `40P01`
    приходят как прежде. Источник: агенты.
- Фильтр `update()`, суженный не только по id (данные, концы, `tags()`, `owner()`), перепроверяется: цели
  блокируются (`for no key update`) и читаются заново, правятся только строки, которые после ожидания блокировки ещё
  подходят. Без гонки — те же цели. Источник: внедрение.
- `syncModels` (и `letopis sync`) отклоняет преобразования Zod — `.trim()`, `.toLowerCase()`, `.transform()`,
  `z.preprocess()`, `.pipe()`: база и валидатор их не исполняют, данные записались бы как есть (`invalid_class`,
  `model.transform_unsupported`). `refine` по-прежнему в отчёте `lost`. Источник: агенты.
- Неверный id шага, фильтра `{ id }` или конца — `invalid_query` (`query.bad_uuid`) до запроса вместо сырой ошибки
  PostgreSQL 22P02, `null` как id — тот же отказ вместо `TypeError`; id в любом виде, который принимает PostgreSQL,
  проходит как прежде. Источник: агенты.
- Текст `invalid_data` называет первое нарушение («путь — сообщение») и число нарушений; сообщение нарушения
  перечисления называет допустимые значения, лишнего ключа — сам ключ (`sql-core.issue_additional`,
  `model.issue_additional`); лишний ключ — имя конца класса — подсказка «конец — из пути или `.Роль.set()`»
  (`api.validation_failed_end`, в `update()` — до записи). У класса с правилами только для базы (`pattern`) ошибка до
  записи несёт полный список нарушений — его даёт база (`validate_row`). Путь и ключевое слово нарушений не менялись.
  Источник: агенты.
- Неизвестный шаг: подсказка о классах арендатора (`auth.tenants()` → `auth.switch()` / `db.as(…, { tenant })`); если в
  реестре сессии нет ни одного класса арендатора — свой ключ `api.unknown_step_no_classes`; системные классы в
  «похожие» не идут. `.length`, `.map()`, `[0]` и другие свойства массива у цепочки и её перебор — `invalid_query`
  (`api.chain_not_rows`). Источник: агенты.
- Предупреждения (не отказы, `console.warn` один раз на место): шаг с аргументом `undefined`
  (`api.step_undefined_filter`), шаг после `sort()` (`api.sort_not_last`), `restore()` без сужения и `expect`
  (`write.restore_no_filter`), `withDeleted()` не у последнего шага (`api.with_deleted_step`). Источник: агенты.
- `undefined` в данных `create()` и `upsert()` отбрасывается, как в патче `update()`. Источник: агенты.
- `close()` у фасада `db.as()` ничего не закрывает: пул общий с корнем. Источник: агенты.
- Логин без крайних пробелов в `auth.setPassword()`, `auth.verifyPassword()` и `createTenant({ user })`; кред,
  записанный раньше с пробелами, находится по логину как есть. Источник: агенты.
- Подсказка `no_session` неверного ключа сервиса: ключ перевыпускает `up({ fresh: true })`. Источник: агенты.
- `connect({ token })` с токеном, который не даёт сессии (погашен `auth.revoke`, истёк, неверен), — отклонённый промис
  `no_session` (`api.token_not_active`), а не подключение, где первый же шаг давал `invalid_class` про личный арендатор.
  Если сессия погасла после `connect()`, неизвестный шаг у фасада с токеном без арендатора сессии — тот же отказ, но
  терминалом (отклонённым промисом), а не синхронным выбросом. Источник: внедрение.
- `db.begin(аргумент)` — только опции `{ reason }`: функция, строка, число, массив — `invalid_query`
  (`api.begin_arg`, подсказка — форма `begin()` / `commit()` / `rollback()`); раньше `begin(fn)` функцию не вызывал,
  а транзакция оставалась открытой. Неизвестная опция — `invalid_data` с похожими (`api.unknown_option`). Источник:
  внедрение.
- Нарушение `minLength` / `maxLength` называет границу: «длина строки меньше {limit}» / «больше {limit}» (ключи
  `model.issue_string_too_short`, `model.issue_string_too_long`, в базе `sql-core.issue_string_too_short`,
  `sql-core.issue_string_too_long` вместо `*.issue_string_length`); путь и ключевое слово нарушения не менялись.
  Источник: внедрение, агенты.
- `forUpdate()` с тем, что блокировать нельзя (`lock_unsupported`, `api.for_update_unsupported`), называет помеху —
  терминал (`count()`, `paths()`, `versions()`, агрегат), `asOf()`, `withDeleted()`, `deep()` или глагол, — а подсказка
  перечисляет допустимое и форму «прочитать с блокировкой, затем править». Источник: агенты.

### Лицензия
- **Смена лицензии: MIT → PolyForm Noncommercial License 1.0.0** (SPDX `PolyForm-Noncommercial-1.0.0`, поле
  `license` в `package.json`): исходный код открыт, некоммерческое использование бесплатно, коммерческое — по
  разрешению владельца (`LICENSE-COMMERCIAL.md` в пакете: что считается коммерческим использованием и как получить
  лицензию — issue на https://github.com/alepri51/letopis/issues). Новая лицензия действует с 2.1.0; версии до 2.0.0
  включительно выпущены под MIT и остаются под ней. `LICENSE` в корне и в пакете — полный текст PolyForm
  Noncommercial 1.0.0 со строкой `Required Notice: Copyright 2026 alepri51 (https://github.com/alepri51)`; раздел
  «Лицензия» в README, строки в шпаргалке и `llms.txt`. `check:docs` узнаёт лицензию по заголовку текста.

### Документация
- `README.md`, `AGENT-CHEATSHEET.md`, `llms.txt` — под поведение 2.1: `restore({ expect })` и
  `delete({ confirm, expect })`, выход по токену `auth.revoke(token)` с рецептом веб-сервиса, `auth.tenants()` с
  `name` и `personal` и рецепт «арендаторы пользователя для сервиса», `withDeleted()` по шагу (таблица цепочек),
  `versions()` удалённого и форма версии (`op`, `links`, `data`, `$deleted`, порядок без `sort()`), перепроверка
  фильтра `update()`, `connect({ schema: 'имя' })`, отказ преобразований Zod, предупреждения, новые ключи ошибок,
  `22P02` — `invalid_query` (раздел «Ошибки» и «Сырой SQL»). Удалено «id не uuid — сырая ошибка 22P02».
- Удаление и восстановление (README, раздел 7): занятость держит ключ связи; `create()` по ключу удалённого занимает
  его id — перед `create()` проверка `X({ ключ }).withDeleted()`; надгробия для `expect` — из ответа `delete()` или
  `withDeleted()` (строки `asOf` — живые версии); цель и каскад — в одной `db.begin()`; причина удаления — своя у
  каждого удаления; таблица штатных ответов `restore()` (`not_deleted`, `restore_stale`, `target_not_found`, пустой)
  с сообщением пользователю «вещь уже у другого».
- Рецепты: `syncModels` в нескольких арендаторах, текст для пользователя из `err.issues`.
- Шпаргалка (`AGENT-CHEATSHEET.md`), раздел 6 — готовый рецепт «одна открытая выдача на вещь (ключ связи по вещи),
  удаление участника по превью `delete({ confirm, expect })`, возврат `restore({ expect, partial: true })` с показом
  пропусков `$why`» и вариант без `partial` с разбором `err.detail.stale`; форма превью и `err.detail.preview`, форма
  `expect`; новый раздел «Веб-сервис безопасно»: арендатор только из серверной сессии, одно подключение сервиса и
  `svc.as(account, { tenant })` на запрос вместо `connect({ token })` на каждый вход, экранирование `& < > " '` без
  обработчиков из данных, ключ сервиса — файл с правами владельца вне репозитория (то же — README, раздел 10, и
  `llms.txt`).
- `versions()` по пути — только живые объекты (шпаргалка, раздел 10), история вещи, пока участник удалён, и что видно
  через `withDeleted()`, когда id надгробия занят новой записью; `createTenant` — аргументы и ответ; `db.idOf` по концу
  связи; `syncModels` через `svc.as()` без администраторского подключения; «Грабли» — `.nullable()`: `null`, а не
  `undefined`.
- Отказы второго раунда описаны в README («Восстановить: `restore`», «Строгий режим», «Ошибки»), шпаргалке и
  `llms.txt`: `write.restore_already`, `write.restore_id_taken` и `write.restore_stale` по смыслу с `err.detail.stale`
  (`after`, `live`, `why`), `write.partial_without_expect`, `api.begin_arg`, `api.token_not_active` у `connect({ token })`,
  граница длины строки в тексте нарушения, `api.for_update_unsupported` с помехой; атомарность
  `delete({ confirm, expect })` под гонкой.

### Ревизия движка 9
- `restore(uuid, int default null)` вместо `restore(uuid)`; `auth_tenants()` — ещё `name`, `personal`; новые
  `auth_logout_token(text)`, `validate_row(text, jsonb)`, `issue_values(jsonb)`; `validate_data` — сообщения с
  допустимыми значениями и лишними ключами, граница длины строки.
- `restore()`: последняя запись журнала перечитывается после ожидания блокировки; отказы `sql-time.restore_already`
  (новый), `sql-time.restore_id_taken` (`detail` — `{ id, rev }`), `sql-time.restore_stale` (`detail` —
  `{ id, rev, expected, after, deleted, live }`).

## [2.0.0] — 2026-11-03

План 2.0, редакция 2 (`reports/PLAN-LETOPIS-2.0.md`, §2.1): 1.5.0 не выпускается — его работа (этап 3: права, один
процесс, ошибки и агент) входит в 2.0.0; 2.0.0 — вырезка редких фич и строгий режим (этап 4).

**Совместимости с 1.x нет.** 2.0 ставится только заново: схему letopis 1.x `up()` и `connect()` отклоняют до любых
изменений, `up({ schema, fresh: true })` пересоздаёт её, данные 1.x не переносятся. Код на API 1.x правят по разделам
«Снято» и «Строгий режим» ниже. Накат схемы проверяется в пределах 2.x: следующий выпуск 2.x проверит накат с 2.0.

### Снято (несовместимо)
- Английский язык: `README.en.md`, `AGENT-CHEATSHEET.en.md`, `llms-full.txt` и его генератор
  `scripts/gen-llms-full.mjs` (с `npm run llms:full`), корневые `README.en.md` и `CONTRIBUTING.en.md`; английские тексты
  ошибок и подсказок каталога `lib/src/messages` (записи — только шаблон `ru`, подсказка — строка; тип `Lang` больше не
  экспортируется); опция `lang` у `connect()`, `up()` и `createMcpServer()`, второй аргумент `describeText(model,
  { lang })` и флаг `--lang` у команд CLI; английские описания инструментов MCP, их параметров и инструкции сервера.
  Тексты ошибок, справки и описаний — только на русском; `err.docs` ведёт в раздел «Ошибки» `README.md`. Ошибку базы с
  ключом библиотека отдаёт с текстом, который собрала база, — тем же, что видит сырой SQL; ключ и параметры — в
  `err.key` и `err.params`, как прежде. Таблицы операторов в README, шпаргалке и главе «Чтение» сайта обновляет
  `npm run ops:tables` (`scripts/gen-ops-tables.mjs`), сверяет `check:docs` (сверка `ops` вместо `llms-full`);
  `check:docs` больше не сверяет английские версии (разделы «Tests», «Reserved names», «Errors», структуру) и `en` у
  записей каталога. `lib/llms.txt` — по-русски.
- Импорт из 0.21: команда `letopis import` с её флагами (`--from`, `--from-schema`, `--tenant`, `--partition`,
  `--keyless`, `--rename`, `--update`), модуль `src/import.ts`, тест `import` и фикстура 0.21
  (`test/fixtures/gen-v021.mjs`, `v021.sql`), бенч против 0.21 и импорт полигона (`bench/compare.bench.mjs`,
  `bench/seed-021.mjs`, `bench/import-salon.mjs`, `npm run test:import-salon`, итоги `compare` и `import-salon`, серия
  `021` в `bench/core-write.mjs`) и dev-зависимость `letopis-0`. Снят `MIGRATION.md`: переход с 0.21 больше не
  описывается — глава «Переход с 0.21» README (следующие главы — на номер меньше), раздел шпаргалки и ограничения импорта
  сняты, глава «Производительность» — без сравнения с 0.21. Эталоны 0.21 для тестов прав и слияния (`test/oracle/`)
  остались.
- Охранники API, снятого в 1.0.0, и код ошибки `removed` (записи каталога `api.removed`, `api.removed_option`,
  `api.removed_many`, `api.replacement_*`, `access.replacement_*`, `write.replacement_load_trust`,
  `model.cli_trust_removed`; функция `removed()` и `REMOVED_IN`): экспорты `uuidv7` и `LETOPIS_NS`; опции `connect()`
  `partition`, `enforceAccount`, `enforceAcl`, `container`, `image`, `dataDir`, `redisPort`, `version`
  (`REMOVED_OPTIONS`); методы цепочки `run`, `execute`, `account` и батча `execute`; свойства корня `reloadSchema`,
  `accounts`, `credentials`, `resources`, `rules`, `compact`; `db.auth.sessions`, `db.acl.reload`, `watch(cb)` и
  `watch(класс, cb)`; `load({ trust })` и `letopis load --trust`. Снятые имена больше не зарезервированы: `account`,
  `execute`, `compact` и другие — обычные имена классов и ролей; `run` остался — это метод батча (теперь в
  `BATCH_METHODS`). Неизвестную опцию называет `checkOptions` с похожими именами, неизвестный флаг CLI отклоняет разбор
  аргументов. Раздел `removed` контракта API и его сверка в `check:semver` («новый охранник — мажор») убраны: снятое
  имя исчезает из экспортов и списков методов, и `check:semver` требует мажор по ним.
- `letopis check` — проверки кода до запуска на TypeScript Compiler API (`src/check.ts`, флаги `--models` и `--json`,
  записи каталога `model.check_*`, тест `check`) — и необязательная peer-зависимость `typescript` (для сборки она
  осталась dev-зависимостью). `letopis sync --check` остался: тест `cli` (бывший `check` без правил `letopis check`).
- `db.describe()`, экспорт `describeText`, тип `ModelDescription` и команда `letopis describe` (флаг `--format`):
  описание модели с примерами цепочек осталось только в инструменте MCP `letopis_model` — внутренний модуль
  `src/describe.ts`, его нет в `exports`; поле `methods` описания и подписи текста `time.describe_*` сняты. Тест
  `describe-examples` стал `mcp-model`: цепочки `examples` из ответа `letopis_model`, а также метаданные классов с
  наследованием и условия `anyOf` и `oneOf` — проверки описания из `telemetry`.
- Сброс `db.reset({ level, confirm, tenant })`: опция `up({ allowReset })` (и флаг `--allow-reset` у `db/apply.mjs`),
  функции базы `reset` и `reset_mark`, коды ошибок `reset_disabled`
  (LT019) и `confirm_mismatch` (LT020), эндпоинт прав `letopis.reset`, служебная запись журнала вида `reset` (класс
  `#reset`) и служебные сигналы `*` и `session:*` — их слал только сброс (`session:<тег>` погашенной сессии остался;
  `*` и `session:*` от посторонней роли — теперь просто нагрузка не по режиму); типы `ResetOptions` и `ResetResult`.
  `maintain({ now })` пускала только установка с `allowReset`; сама опция снята вместе с прореживанием (ниже). Первая
  заливка больше не считает «пустой» схему с
  записями сброса. Тесты: `reset` снят, сброс в `cache`, `signals`, `initial-load` (схема заново — `install(…, { fresh:
  true })`), `hash`, `verify`, `roles`, `security-final` и `scenario-salon` — тоже.
- Совместимость с 1.x: 2.0 ставится только заново, ревизия движка — 8. `up()` на схеме letopis 1.x — ревизии 7 и
  ниже или без штампа ревизии в комментарии схемы — отказывает `invalid_data` (ключ каталога `boot.schema_1x`) до любых
  изменений, в том числе с `upgrade: true`; подсказка — `up({ schema, fresh: true })`: схема пересоздаётся, данные 1.x
  не переносятся. `connect()` к такой схеме теперь тоже отказывает — до входа по ключу (было предупреждение «обновите:
  up({ upgrade: true })»). Сняты миграции 0006 (колонка `log.changed`) и 0007 (внешний ключ `secret.account`) — в
  свежей установке их ставит `sql/10-core.sql`; каталог `sql/migrate/` остался для миграций 2.x, их накатывает
  `up({ upgrade: true })` в пределах 2.x, правило имени — README каталога. Сняты тест `upgrade` с dev-зависимостями —
  пакетами прежних выпусков 1.0.1, 1.1.0, 1.4.1 и 1.4.2 (`npm uninstall`) — и бенч против 1.0.1 с его итогами в
  `bench/results/`. Из файлов ядра ушло то, что служило только накату со схем 1.x: `drop … if exists` прежних сигнатур
  функций (`family_lock`, `links_shape`, `targets_bad`, `check_links`, `signal`, `move_row`, `verify`, `row_visible`,
  `acl_ok`, `version_changes`, `version_leaves`, `issue_session`, `auth_issue_otp`, `login_otp`, `derived_clear`,
  `agg_classes`, `projector_behind`, `maintain`, `watch_head`, `watch_read`), функций сброса `reset` и `reset_mark`,
  индекса `log_class_at` и строкового триггера `entity_ai` (теперь `create or replace trigger`), пометка удалёнными
  строк `LOCK` других аккаунтов при накате (их заводили креды 1.1). В библиотеке — запасные вызовы для схем 1.x: нет
  `signal_mode()` — режим `class`, у `maintain()` нет третьего аргумента — прежний вызов. Предупреждение `connect()`
  «функции схемы поставила версия до 1.4.0» (штамп без версии движка) стало «поставила неизвестная версия letopis»
  (`boot.stamp_unknown` вместо `boot.stamp_before_140`). Правило «каждый выпуск проверяет накат с предыдущего»
  действует с 2.0: следующий выпуск 2.x проверит накат с 2.0. Тест `up`: «план 2.0, 7.10 №5» (схема 1.x — отказ `up()`
  и `connect()` с подсказкой, `fresh` проходит) и механизм наката миграций 2.x; тест 7.10 №3 (хаб с зарезервированным
  именем переживает `up()` с предупреждением) перенесён из `upgrade` в `up` — хаб заводит роль владельца мимо проверки
  базы, а не пакет 1.4.2; `engine-races` №3в — без пометки строк `LOCK` накатом.
- Агрегаты в базе и проекторы (план 1.1, §2.4). Агрегаты: опция класса `aggregate` (тип `AggregateDef` в
  `letopis/model`, тип `AggregateInfo` и поле `aggregate` у `ClassInfo`), `db.rebuildAggregates()`, триггеры
  `entity_total_ai`, `entity_total_au`, `entity_total_ad` и функции `agg_*`. Проекторы: `db.projector()` с типами
  `Projector`, `ProjectorOptions`, `ProjectorChange`, `ProjectorOut`, `ProjectorRow`, `ProjectorReport`,
  `ProjectorStatus`, `ProjectorFailure`, опция класса `derivedBy` (производные классы; поле `derivedBy` у `ClassInfo`),
  чекпоинты — строки `secret` вида `PROJECTOR`, функции `projector_state`, `projector_advance`, `derived_*`,
  `projector_unread` и параметр `p_leaving` у `watch_read`. Сняты файлы `sql/88-derived.sql`, `src/project.ts` и
  раздел каталога сообщений `derived`. Коды ошибок `derived_class` (LT021), `aggregate_field` (LT022),
  `projector_pending` (LT023), `rebuild_required` и `projector_busy`. Метасхема `Class` не принимает `derivedBy` и
  `aggregate` (`invalid_data`); описание модели в `letopis_model` — без них. Вид креда `PROJECTOR` больше не служебный.
  `targets_bad` больше не отличает цель производного класса, `class_admit` не берёт блокировку семейств классов-целей
  концов (её брали только ради пометки `derivedBy`), `syncModels` упорядочивает модели только по родителям. Имена
  `projector` и `rebuildAggregates` больше не зарезервированы. Тексты отказов: «класс меняет предков или алиас» (было
  «предков, алиас или derivedBy»), пересоздание класса с историей строк — «с прежними parent, alias и history». Второй
  пул `connect({ admin })` — для `load`, `maintain` и `syncModels`. Сняты тесты `projector` и `aggregate`,
  атаки №33, №34, №38, №39, №44, №50, №52, №53, №55 и №57 (номера остальных прежние), случаи проектора и
  `rebuildAggregates` в `disconnect`, `messages`, `one-process` и `watch-contract` (7.4 №5, №6), агрегатов — в
  `initial-load` (7.4 №10) и `sync`; бенч `bench/derived.bench.mjs` с итогами `derived*`. README — без глав «Агрегаты в
  базе», «Рецепт: баланс агрегатом», «Проекторы», «Рецепт: дневная выручка», «Проектор» и ограничений проекторов и
  агрегатов, глава «Производительность» — без замеров производных данных; шпаргалка — без разделов о них и граблей
  №19–20 (раздел «Агенты и MCP» — теперь 11). Агрегаты чтения (`sum`, `avg`, `min`, `max`, `countBy`) остались. Долгий
  прогон `bench/soak.mjs` переписан без агрегата и проектора (ниже, «Обвязка и проверка»).
- `diff()` и `blame()` (план 1.1, §2.1): терминалы цепочки, типы `DiffResult`, `DiffChange`, `DiffOptions`,
  `BlameResult`, `BlameField`, `BlameOptions`, файл `sql/75-history.sql` (функции `jsonb_changes`, `row_changes`,
  `change_paths`, `row_leaves`, `version_paths`, `history_segments`, `diff_versions`, `blame`) и колонка журнала
  `log.changed`; записи каталога `api.version_or_moment`, `api.version_number`, `api.moment`. Журнал выдан приложению
  всеми колонками: `select * from log` под RLS работает. Инструмент MCP `letopis_history` отдаёт только версии:
  `kind` стал необязательным и принимает только `versions`, параметров `from`, `to`, `at`, `limit` нет (записи
  `mcp.history_param`, `mcp.blame_follow`); причину записи агента показывают версии. Тест `history` — только причина
  изменения (7.2 №5 и №8), `mcp` №9 — причина в версиях; бенч
  `bench/history.bench.mjs` с итогом снят. Имена `diff` и `blame` больше не зарезервированы.
- Политика хранения истории и прореживание журнала (§2.11): у класса `history` — только `true` или `false` (объект —
  `invalid_data` метасхемы `Class`), тип `HistoryPolicy` (`letopis`, `letopis/model`), опция `up({ history })` и
  подстановка `@HISTORY_DEFAULT@`, функции базы `history_default`, `history_policy`, `history_iv`, `history_horizon`,
  `history_keep`, `thin_batch`, метки `thin`, `thin_now` и `default_policy` строки ключа, тексты отказов про ярусы
  (`sql-core.history_*`, `sql-core.system_history_policy`). `maintain()` журнал больше не трогает: одной транзакцией
  удаляет сессии, коды и строки-замки удалённых классов и проверяет очередь сигналов; опции `maintain({ now, batches,
  limit })`, тип `MaintainOptions`, поля отчёта `thinned`, `batches` и `more`, флаг `--batches` у `letopis maintain`,
  параметры `maintain()` базы и запись `sql-time.maintain_now` сняты. Обрезка истории: `db.trimHistory()`, функция базы
  `trim_history` и служебная запись журнала вида `trim` (записи `sql-time.trim_*`). Код ошибки `cursor_expired` (LT016):
  курсор подписки больше не устаревает — версии журнала стирает только удаление аккаунта, а оно `cursor_expired` не
  давало; время в курсоре не нужно, курсор — `tx:seq[~снимок]`; параметр `p_at` у `watch_read`
  снят. Отказ смены `history` без права на все строки — «класс … включает или выключает журнал (history)». Настройки
  `autovacuum_*_scale_factor = 0.02` у журнала сняты вместе с прореживанием. Сняты тест `retention`, тесты `maintain`
  7.3 №4 (очистка в первой пачке), `time` 6.4 (обрезка), обрезка в `load` (7.6.1 №9), `security-final` и акте 14
  `scenario-salon`; `engine-class` №17 и атака `engine-attacks` №43 — про `history: false`. Имя `trimHistory` больше
  не зарезервировано.
- Хэши версий и `verify()`: колонки `hash` (генерируемая) и `prev_hash` у `entity` и `log`, функции `snapshot` и
  `version_hash`, `verify()` базы (право `letopis.verify`), `db.verify()` с типами `VerifyResult` и `VerifyIssue`,
  команда `letopis verify` (`--data`), опция `load({ verify })` и флаг `letopis load --verify` (записи каталога
  `write.load_db_invalid`, `write.load_db_target`), записи `sql-time.verify_*`. Режим истории загрузчика пишет версии
  вставками по 5000 строк в прежнем порядке (по номеру версии), без волн с хэшами. Сняты тесты `hash` и `verify`, атака
  `engine-attacks` №19 (правку в обход триггеров находил `verify()`; номер заново не занимается); вместо `verify()` в
  тестах гонок и сценариях журнал сверяет помощник обвязки `journalIssues` (номера версий подряд, строка — последняя
  версия). Бенч `bench/gencols.bench.mjs` мерит только `link_ids`. Имя `verify` больше не зарезервировано.
- Смена ключа и класса, затирание полей и стирание истории объекта: глаголы цепочки `rekey()`, `reclass()`,
  `anonymize()` и `purge()` (с полями строки ответа `moved`, `$versions` и `$purged`), `db.rekeyClass()`,
  `versions({ follow })` и параметр `follow` у `letopis_history`; функции базы `rekey`, `rekey_class`, `reclass`,
  `move_row`, `links_replace`, `purge` и `watch_leaving`, колонка `moved` у `entity` и `log` с индексом `log_moved`,
  служебная запись журнала вида `purge`. Класс, ключ и id строки неизменны: смена класса правкой — сырым
  `UPDATE … SET class`, в том числе у строк `Class` и строк прав, — `immutable_key` («класс строки … неизменен», запись
  `sql-write.class_immutable`); объект другого класса или с другим ключом — новый объект. Коды ошибок `use_reclass`
  (LT011) и `reclass_denied` (LT012) сняты, номера заново не заняты; `isolation_level` — только у удаления,
  `not_deleted` — только у `restore`. Записи каталога `write.anonymize_*`, `write.rekey_*`, `write.not_deleted_purge`,
  `sql-write.class_row_kind`, `sql-write.system_row_reclass`, `sql-write.reclass_*`, `sql-write.use_reclass`,
  `sql-write.rekey_needs_all`, `sql-write.refs_*`, `sql-write.target_not_found`, `sql-write.row_write_denied`,
  `sql-write.class_write_denied`, `sql-time.purge_*`, `sql-time.rekey_*`, `sql-time.no_delete_class`,
  `sql-time.no_write_class` и `sql-time.refs_denied*` сняты. Подписка читает журнал одной функцией `watch_read`:
  событий ухода строки из классов подписки сменой класса больше нет. Историю строк не стереть: класс, у которого она
  есть, не удаляется (класс, который придётся удалять, заводят с `history: false`), алиас предка удалённых потомков с
  историей строк не меняется; версии журнала стирает только удаление аккаунта (`db.auth.purgeAccount`). Тексты отказов
  удаления и пересоздания класса — без совета стереть историю. Сняты тест `rekey`, тесты `time` 6.1 (через смену id) и
  6.3, `chain-write` 4.8 и обезличивание, `read-contract` 7.1 №1 и №2, `watch-contract` 7.4 №4, `signals` 7.3 №16,
  гонка `engine-races` №5, атака `engine-attacks` №42 (номер заново не занимается), события ухода в `watch`, «находка 1»
  о `rekeyClass` в `security-final`, акт 16 `scenario-salon` и случай `load` 7.6.1 №9 после стирания истории; без смены
  ключа и класса — `write-contract` 7.2 №2, `cache` №14, акт 13 `scenario-salon`, `chain-api`. Атака №5 и новый тест
  `engine-write` — смена класса правкой даёт `immutable_key` у строки без ключа, с ключом и строки `Class`;
  `write-contract` 7.2 №4 переводит строку в другой класс от роли владельца. README — без глав «Сменить ключ или класс»
  (вместо неё — «Ключ и класс неизменны»), «Обезличить» и «Стереть историю»; шпаргалка — без смены ключа,
  обезличивания, стирания истории и `follow`. Имена `rekey`, `reclass`, `anonymize`, `purge` и `rekeyClass` больше не
  зарезервированы.

### Строгий режим (этап 4; несовместимо)
- Строгие типы цепочек (7.10 №1, №6). `connect({ models })` и `connect<Models>()` с объявлениями `letopis types` дают
  `TypedDb` без индексных сигнатур: шаг от корня — только класс или алиас моделей и системных классов (встроенный набор
  `SystemModels`: `Class`, `Account`, `member`, `Resource`, `rule`; своя модель с тем же именем — вместо встроенной);
  переходы выводятся из концов, как в `resolveHop`; слоты — только роли записываемого класса: `set(id | строка |
  цепочка)`, `add` и `remove` — у множественного конца, `unset` — у необязательного; поля фильтров, `or()` и агрегатов —
  поля класса (`sum` и `avg` — числовые). `letopis types` выдаёт ещё `<Класс>Model` — имя, алиас, концы с классами
  целей и предки — и список `Models`: строгие типы работают и без моделей Zod. Новый экспорт `loose(db)` — то же
  подключение без строгих типов для имён, известных только во время выполнения; типы `SystemModels`, `OrOp`, `ChainRef`.
  `entity()` и значение слота принимают любую цепочку (`ChainRef`), `createMcpServer` и `syncModels` — подключение со
  строгими типами. Модели без литеральных имён (`AnyModel[]`) строгих типов не дают — подключение `Db`, как прежде.
  `db.as()`, `db.begin()`, `db.batch()` и `entity()` отдают цепочки без строгих типов.
- `update()` и `delete({ confirm: true })`, а ни у одного шага нет фильтра, id, `tags()`, `owner()` или `limit()` (и
  раньше в цепочке нет `create()` или `upsert()`, а у `update` — `data.id`), — `invalid_query` до записи (запись
  каталога `write.no_filter`): в цепочке, в батче (`run()` не пишет ни одного плана) и в `db.begin()` (транзакция
  цела). Все строки шага — опция `{ all: true }`; превью `delete()` — без условий. Раньше такая правка шла по всем
  строкам шага (7.10 №2). `update(патч, { rev, all: true })` с несколькими целями — по-прежнему `rev_ambiguous`.
- Неизвестная опция `connect()`, `up()`, `db.load()`, `db.watch()` и `createMcpServer()` — `invalid_data` с похожими
  именами (`api.unknown_option`, `err.params.similar`) до подключения и прочих проверок; в работе 1.5 (этап 3) было
  предупреждение (7.10 №4). `db.load()` сверяет опции и до пула администратора `connect({ admin })`.
- Неизвестное поле фильтра (и внутри `or()`), `sort('data.…')` или агрегата — `invalid_query` с похожими именами
  (`query.unknown_field`, `err.params.similar`; план 2.0, этап 3, п. 3): поле не описано ни в одном классе шага —
  классе, его потомках (если шаг не `exact()`), у роли — классах её целей; в фильтре годится и роль конца. В работе 1.5
  было предупреждение `console.warn` с хвостом «(в 2.0 — ошибка invalid_query)», один раз на имя за процесс; хвост и
  опция `future` у `lwarn` сняты. Сверяется только первый ключ пути (путь внутрь поля-объекта — нет), как и прежде.
  У строк системного класса `Class` поля — свойства метасхемы описания класса (`kind`, `alias`, `parent`, `fields` и
  другие), а не описание самого `Class` с одним `name`: прежнее предупреждение на `Class({ kind })` было ложным, отказа
  нет. План записи проверяет фильтры, `sort()` целей и агрегат до первого оператора (`precheckStep` в `precheckPlan`):
  опечатка в фильтре цели не ломает `db.begin()`; чтение — до запроса.
- `after()` перед `count()` и агрегатами чтения `sum`, `avg`, `min`, `max`, `countBy` — `invalid_query`
  (`api.after_not_paged`) до запроса; раньше курсор там молча не учитывался (7.10 №7).
- Хаб с зарезервированным именем (`RESERVED_CLASS_NAMES`) отклоняют `hub()` (`model.hub_name_reserved`), `syncModels`
  — модель, собранную мимо `hub()` (`model.sync_hub_name_reserved`), — и база (`class_admit`,
  `sql-write.hub_name_reserved`); связь с таким именем база отклоняла и раньше. Хаб, заведённый мимо проверки базы,
  `up()` оставляет и называет в предупреждении (`boot.reserved_hubs`), а правку его описания база отклоняет (7.10 №3).
- Документы: README — раздел «Строгий режим» (глава 4, вместо «Типы цепочек»), правила `update` и удаления, курсор,
  «Зарезервированные имена», «Ошибки» и «Ограничения»; шпаргалка и `llms.txt` — так же. Правка с `{ rev }` больше не
  называется «строгим режимом». Неизвестное поле фильтра, `sort()` и агрегата — отказ (выше), README, шпаргалка и
  `llms.txt` — так же.

### Сервисы-примеры и сайт (на урезанном API)
- Сервисы `services/` переведены на 2.0 и снова пройдены в Chrome по `CHECK.md` (3 ноября 2026 года). wallet: баланс —
  поле счёта с `min(0)`, операция — один план `Wallet(счёт).Movement().create(…).Wallet().update({ balance: inc(amount) })`
  с причиной у обоих глаголов, перевод — две операции в `db.begin()` под замками в порядке id, нехватка средств —
  `invalid_data` по `minimum`; выписка по месяцам — запрос `group by` в транзакции сессии вместо проектора; агрегат,
  производный класс `Statement`, перестройка и `verify` сняты. documents: подписание без `reclass` — одна транзакция
  `db.begin({ reason })` создаёт `Contract` с данными черновика и удаляет `Draft` (договор — новый объект: класс входит в
  v5-id), лента версий — версии обоих id; надгробие подписанного черновика не попадает в корзину (`restore` — 409),
  новый черновик с номером договора — 422; смена номера, `diff`/`blame`, ярусы, обрезка, обезличивание, стирание,
  `verify` и `follow` сняты, остались версии с причинами, `asOf`, `withDeleted`, превью удаления, `restore`, первая
  заливка архива и `maintain()`. helpdesk: «Удалить из компании» снимает только членство (без `anonymize`) — строки
  человека в компании база передаёт компании. salon: перенос брони — одна транзакция под замками мастеров: бронь
  перечитывается `forUpdate()`, новая бронь на новом слоте с теми же концами, прежняя удаляется (время начала в ключе,
  ключ неизменен — у новой брони новый id); надгробие переноса узнаётся по причине версии, история — `versions()` одного
  id без `follow`. Сценарии: wallet 21 из 21, documents 24 из 24, helpdesk 74 из 74, salon 27 из 27.
- Сайт `guide/`: 51 исполняемый пример, снимки перезаписаны. Сняты примеры `derived/01–04`,
  `history/02-follow-rekey-reclass`, `history/03-retention-maintain-trim`, `ops/01-verify-corrupt`, `ops/02-reset` и
  глава «Агрегаты и проекторы» (главы перенумерованы: 12 «Массовая загрузка» … 16 «Все нюансы»); переписаны
  `history/01-versions-asof`, `delete/02-restore`, `write/04-key-class-immutable`, `errors/03-strict-mcp-errors`
  (строгий режим), `ops/02-sql-cache-signals`, `ops/03-cli`, `watch/02-quiet-cursor` (курсор не устаревает); новый
  `ops/01-maintain` — отчёт `{ skipped, sessions, codes, queue }`. Раздел «Строгий режим» в главе моделей, нюансы
  строгого режима с отметкой «ловит код», глоссарий без английской колонки и терминов снятого, ER-схемы и справочник —
  из `db.registry` вместо `db.describe()`; покрытие API — 323 из 323.

### Обвязка и проверка
- Долгий прогон `bench/soak.mjs` (план 2.0, §7.7) — без агрегата, производного класса и проектора, ярусов с засевкой
  старой истории, `trimHistory`, `maintain({ batches })` и `verify`. Нагрузка прежняя по составу: писатели — заказ
  горячего магазина и приращение его суммы `inc(amount)` одним планом, `inc` горячих счётчиков, правка последнего
  заказа; читатели (цепочки с `limit`, ключ, `asOf`); подписка надолго и «открыл-закрыл»; `maintain()` раз в минуту;
  вход по паролю и по коду с выходом; `db.as()` по 40 арендаторам; заведение и удаление классов. В конце вместо
  `verify({ data: true })` — сверка журнала запросом (номера версий подряд, строка — последняя версия; тот же запрос,
  что `journalIssues` обвязки тестов). В итоге `soak.md` — применимые критерии §7.7 (1–4, 6 и сверка журнала вместо 5);
  снятые (5 — `verify`, 7 — отставание проектора, прореживание под записью) — строкой «снят в 2.0.0».
- Глава «Производительность» README — на сериях `core-*` (точка А) и `chain-read`, без чисел полигона salon; числа в
  «Когда нужен загрузчик» и «Ограничениях» — из `core-write`.
- Текст отказа `maintain()` внутри `db.begin()` (`time.maintain_in_tx`): «maintain() идёт своей транзакцией, не внутри
  db.begin()» — было «пачками в своих транзакциях»: прореживания пачками больше нет.
- Итоговая сверка документов с кодом. README: опции `up()` (`login`, `migrationsDir`, поле результата `login`) и
  `connect()` (`admin`), `watch({ batch })`, поле `id` у `acl.list()`, границы строгого режима (сужает шаг глагола и шаги
  до него, пустой `tags([])` не сужает, в батче отказ — при `run()`, связь с зарезервированным именем отклоняет база,
  строгие типы — только у подключения с моделями); без «проверки» у администраторского подключения, «до 1.5.0»,
  «ревизии 7» и перехода масок `Resource` с 1.x. Шпаргалка: строгий режим строкой в «Модели за минуту», опции `up()`,
  `connect()` и `load()` полностью, отчёт `maintain()`, класс с историей строк не удаляется, без события ухода из классов
  подписки, «Грабли 2.0». `llms.txt`, `lib/sql/README.md` (2.0, `@OWNER_NAME@`), `CONTRIBUTING.md`; пометки «снято в
  2.0.0» в `BACKLOG.md` и `COMPARISON.md`.
- `docs/checkpoint-guide.md` — пометка: исторический снимок, часть примеров снята в 2.0.0, числа устарели. Итог
  `npm run prerelease` — `docs/checkpoint-2.0.0.md`.

### Этап 3 (бывший 1.5.0)

### Добавлено
- Обёртка прав `db.acl` (7.9 №1): `grant({ role | everyone: true, read, write, delete, api, weight })`, `deny(…)`,
  `revoke(…)`, `roles(аккаунт, роли)` и `list()` — те же строки `Resource`, `rule` и `member` текущего арендатора с
  детерминированными alias (`role:staff:ACCOUNT`, `everyone:ACCOUNT`, `class:Product:READ`, `api:reports.*:API`),
  ключ правила — пара группа и объект, вес по умолчанию 50 — сильнее «можно всё» от `createTenant`. Повтор ничего не
  меняет; права на запись правил, RLS и триггеры проверяет база; внутри `db.begin()` — в её транзакции. `everyone:
  true` вместо `role` — правило для всех аккаунтов арендатора; `revoke({ everyone: true, read: '*', write: '*',
  delete: '*' })` снимает «можно всё» от `createTenant` — права только по ролям (агентский прогон: снять его обёрткой
  было нельзя, только удалением строк `rule` по id). `list()` отдаёт `{ role, everyone, group, op, target, condition,
  permission, weight, enabled }` (`enabled: false` — правило выключено, база его не применяет) и на администраторском
  подключении — только правила арендатора сессии (роль без RLS видит строки всех арендаторов). Типы `AclRule`,
  `AclRuleSpec`, `AclTarget`.
- Один процесс для малых приложений (7.9 №3, №4): `up({ login: { user, password } })` заводит роль приложения или
  обновляет её пароль и выдаёт `letopis_app` — имя и пароль квотирует база, привилегированную роль `up()` не трогает,
  строка подключения роли — `r.login.dsn` (тип `LoginOptions`); `connect({ dsn, admin, token })` открывает второй пул
  (не больше двух соединений) при первой надобности — для `load`, `maintain` и `syncModels` с той же сессией,
  цепочки и `db.sql` остаются в пуле приложения под RLS.
- Все тексты ошибок библиотеки и базы — ключи каталога `lib/src/messages`: около 500 мест; `check:docs` следит, чтобы
  литеральных текстов не осталось. Отказ инструмента MCP отдаёт `hint` и `similar`. Отказы `up()` с подходящим кодом —
  `LetopisError` (`invalid_data`, `admin_required`), а не обычный `Error`.
- Тексты `up()` — ключи каталога: ошибки и предупреждения `up()`, в том числе заведения арендатора `tenant`, и ход
  установки в консоли. Отказы без подходящего кода (версия сервера, кодировка базы, срок ожидания, ревизия схемы новее
  или старше пакета, нет пакета PGlite) остаются обычным `Error` с префиксом `letopis.up:`, текст — тоже из каталога.
  На ключи каталога переведены и тексты для пользователя и агента: предупреждение `connect()` о штампе движка, хвост
  «откатите транзакцию и повторите весь блок `db.begin()`» у 40P01 и 40001, отчёт `letopis sync` и пометка
  `letopis types`, пояснения к данным в ответах MCP, первая строка отказа инструмента, подсказка `confirm` превью, окно
  и поле формы подтверждения удаления.
- `letopis types --system` — объявления и для классов арендатора System: системных и классов сидов пакета (например,
  `booking`); без флага, как прежде, — только классы арендатора сессии.
- Тест исправления 7.5 №3, у которого его не было: установка без ADMIN OPTION на готовую роль владельца —
  `admin_required` (код 42501 подтверждён на PostgreSQL 18.6); без исправления он падает.
- Каталог сообщений (каркас): `lib/src/messages` — ключ `<раздел>.<имя>` → код ошибки, шаблон с параметрами `{имя}` и
  подсказка; у каждого кода — заголовок и подсказка (`codes.ts`), из них же строится страница ошибок сайта. Русские
  тексты прежние. У `LetopisError` новые поля: `hint` — что делать, `docs` — ссылка на строку
  кода в разделе «Ошибки» README на GitHub по тегу версии, `key` и `params` — ключ и параметры. База кладёт ключ и
  параметры в `DETAIL`: перегрузки `lt_fail(ключ, параметры, detail)` и `lt_raise(код, ключ, параметры, detail)`,
  `lt_text()` и `message_catalog()` — разделы `sql-*` каталога подставляет обычный `up()`, без новой ревизии; сырой SQL
  видит прежний русский текст. На ключи переведены образцы: неизвестный класс или роль, `ValidationError`,
  `connect({ schema })`, поле `sort()`, `auth.switch()` у `db.as()`, а в базе — нет членства в арендаторе, данные не
  проходят описание класса, последний владелец арендатора; затем — все остальные места (пункт выше и пункт об
  остатке ниже). `check:docs` сверяет полноту каталога (`messages`) и литеральные тексты ошибок (`literals`; список
  `PENDING_LITERALS` пуст). Код `deleted` загрузчика вошёл в контракт API.
- Каталог сообщений, остаток: ключи каталога и у нарушений данных из базы — запись (`validate_data`, `inc`),
  ужесточение класса (`err.detail.rows[].problem`), загрузчик (строки классов с `pattern`). Нарушение базы несёт
  ключ каталога и параметры (`key`, `params`): библиотека их убирает, форма прежняя — `{ path, keyword, message }`
  и `problem`; сырой SQL видит прежний русский текст и рядом ключ. Повторяемый конфликт с ключом (`40001`, `40P01`)
  остаётся ошибкой базы с тем же SQLSTATE — на нём держатся повторы. `check:docs` (`literals`) ловит в `lib/sql`
  ещё `raise` с литеральным текстом и литерал в `problem`. Источник: ревью.
- Новый код `internal`: строка-замок семейства не создана или не найдена (`lock_row`, `family_lock`). Раньше — голый
  `XX000` с русским текстом без префикса, теперь `letopis: internal: строка-замок … не создана` с ключом в `DETAIL`, а
  в библиотеке — `LetopisError` с кодом `internal` и подсказкой «сообщите о ней». Голые
  `XX000` самого PostgreSQL — как прежде. Источник: ревью.
- Похожие имена (7.9 №6): общий `similar()` (`errors.ts`, его берёт и `letopis/mcp`). Неизвестный класс или роль в
  цепочке — `invalid_class`, к тексту дописаны похожие имена реестра («— похожие: Shop»), они же в
  `err.params.similar`. Неизвестное поле фильтра, `sort()` или агрегата — предупреждение `console.warn` с похожими
  именами, один раз на имя; неизвестная опция `connect()`, `up()`, `load()`, `watch()` и `createMcpServer()` — тоже было
  предупреждение; в 2.0.0 и то и другое стало отказом (раздел «Строгий режим» выше).
- Примеры цепочек в описании модели (7.9 №9): у каждого класса в ответе инструмента MCP `letopis_model` — `examples`,
  рабочие цепочки из реестра: `create` (поля ключа и обязательные поля с образцами значений, обязательные концы —
  слотами; нет у абстрактного и системного класса), `find` (по ключу или обязательному полю) и
  `neighbors` (по концам класса и к классам, чьи концы ведут на него); `'<id Класс>'` — место для id. Образец значения —
  `examples` из JSON Schema поля, `const`, `default`, `enum`, иначе по типу и формату. Модель больше `maxBytes`
  приходит сначала без `examples`, затем краткой. Тест `mcp-model` исполняет каждую цепочку на демо-схеме.
- Один словарь фильтров (7.9 №8): реестр операторов `OPERATORS` в `src/ops.ts` — имя фабрики в TypeScript, ключ
  JSON-фильтра MCP, вид его значения и смысл. Из реестра строятся таблица `OPS` и список операторов в описании
  `letopis_query`, таблица «TypeScript — MCP — смысл» в README (вместо прежней из семи строк) и в шпаргалке, в
  справочнике сайта и в главе «Чтение» сайта (без колонки MCP, вместо ручной таблицы из семи строк); в абзаце о MCP
  README и в описании `letopis_query` справочника вместо ручного списка ключей — ссылка на неё. Таблицы с реестром
  сверяет `check:docs`. Тест `llms`: реестр совпадает с фабриками пакета, ответами `letopis_query` и таблицами README,
  шпаргалки и главы «Чтение» сайта.
- `letopis sync --check` (план 2.0, этап 3, п. 8; 7.9 №10) — сухой прогон с кодом 1, если он нашёл изменения: шаг CI
  перед `--apply`; вместе с `--apply` — справка и код 2. Тест `cli`.

### Исправлено
- Кэш результатов копил счётчик на каждую погашенную сессию: сигнал `session:<тег>` заводил запись в карте счётчиков
  кэша каждого подключения, даже если сессия через это подключение не читала. Процесс, который впускает и выпускает
  пользователей (вход по паролю и по коду, `revokeAll`), рос на 0,7–0,9 МБ в час на подключение до предела в 100 000
  записей. Теперь счётчик сессии заводит снимок запроса через кэш, а сигнал меняет только заведённые; ответы погашенной
  сессии сбрасываются, как прежде (план 2.0, 7.7). Источник: soak.
- Валидатор на TypeScript (`compileValidator`, проверка до записи в цепочках и загрузчике) исполнял шаблон `pattern`
  из описания класса — его задаёт арендатор — движком V8 на данных: шаблон с катастрофическим перебором (`^(a+)+$` на
  строке из 40 «a» и «!») вешал процесс приложения на часы. Теперь `pattern`, а также `anyOf` и `oneOf` с ним в ветке,
  валидатор только разбирает (неверный шаблон — по-прежнему `invalid_class`), а проверяет база (`like_regex`, движок
  PostgreSQL без такого перебора): при записи цепочкой — триггер, нарушение — тот же `ValidationError` (`invalid_data`);
  в `db.begin()` оно, как другие ошибки базы, обрывает транзакцию. Загрузчик пишет мимо триггеров, поэтому строки
  классов с `pattern` он сверяет запросом к базе на пачку до записи — нарушение в отчёте с номером строки, как прежде;
  у классов без `pattern` запросов на пачку по-прежнему нет. Источник: ревью.
- Администраторское подключение (`allowBypassRls: true`) с сессией пользователя без прав не могло записать правило:
  строки `Resource` оно заводило (RLS на нём не действует), а `rule` со слотами `.Group.set()` и `.Object.set()` на
  них и `db.acl.grant` отвечали `target_not_found`. База проверяла, видит ли цели концов актор сессии, хотя роль
  подключения видит любую строку. Так было у арендатора без «можно всё» (`grantAll: false`) и после снятия этого
  правила. Теперь видимость целей по правам актора проверяется только у роли сеанса под RLS; суперпользователь, роль с
  `BYPASSRLS` и член роли-владельца её пропускают. Существование цели,
  её арендатор и класс проверяются, как прежде. Функцию обновляет обычный `up()`, новой ревизии нет. Рецепт — раздел
  README «Права только по ролям» (агентский прогон плана 2.0, этап 3, п. 9). Источник: внедрение.
- Валидатор на TypeScript проверял `format: 'email'` шаблоном, который на подобранной строке (много точек в домене
  и `@` в конце) перебирает квадратично: строка в мегабайт занимала процесс на минуты. Теперь адрес длиннее 254
  символов (предел адреса по RFC 5321) — нарушение `format` без шаблона. Проверка в базе прежняя: длину она не
  ограничивает, а движок PostgreSQL такого перебора не делает. Источник: ревью.
- Тесты исправлений 1.4.2, у которых их не было: 7.4 №7 — новый файл `disconnect` (обрыв TCP до и после COMMIT и на
  открытии транзакции, `pg_terminate_backend` процесса, ждущего блокировку, — в транзакции загрузчика, первой заливки и
  при открытии `db.begin()`: промис отклонён ошибкой связи, необработанных ошибок в процессе нет, следующая операция
  пула проходит); 7.5 №3 — `impersonation` (`auth.switch` при имперсонации сырым SQL — `LetopisError` `acl_denied`,
  LT006, а не сырая ошибка LT000). Без исправлений тесты падают — проверено откатом.
- Подключение по ключу (`connect({ apiKey })`, ключ сервиса) один раз обменивало ключ на сессию со сроком 7 суток и
  больше его не обменивало: после недели простоя процесс получал `no_session` на запись и навсегда, пока его не
  перезапустят, а чтение под истёкшей сессией шло как анонимное и молча отдавало пустые ответы. Так было у `svc` всех
  четырёх сервисов-примеров. Теперь после простоя дольше минуты подключение до операции продлевает сессию и узнаёт,
  жива ли она: по ключу — обменивает ключ заново (один обмен на все ждущие вызовы), с тем же рабочим арендатором, что
  выбрал `auth.switch()`, и повторяет операцию (`runTx`, `db.begin()`); по токену — `no_session` на любую операцию
  вместо пустого чтения. Ошибка продления другого рода (реплика только для чтения) работе не мешает, как прежде;
  `refreshSession: false` — без проверки. Источник: сервис.
- `up()` от установщика без суперпользователя (роль с `CREATEROLE` и правом `create` на базе — поддержанный случай)
  падал на `ANALYZE` с 42501 «permission denied for schema»: таблицы принадлежат роли владельца, а установщик состоит в
  ней без наследования прав. С правом `usage` на схему PostgreSQL пропускал бы таблицы с WARNING, а `analyzed` называл
  бы их собранными. Теперь `ANALYZE` идёт транзакцией от роли владельца, как у загрузчика; в `analyzed` — только
  таблицы, где статистика появилась, оставшиеся без неё — предупреждение в `warnings`. `up({ fresh: true })` от такого
  установщика падал «must be owner of schema» — схему теперь удаляет роль владельца. Источник: ревью.
- `npm run prerelease -- --only=…` и `-- --skip=…` затирали таблицу итогов в `docs/checkpoint-<x.y.z>.md`: в ней
  оставались только шаги последнего запуска, хотя после падения повторяют упавший шаг и следующие. Теперь таблица
  копится: строки шагов запуска заменяются, строки остальных остаются из прежних прогонов с датой и коммитом своего
  прогона (колонка «Прогон»), шапка перечисляет прогоны, чьи строки в таблице; таблица прежнего вида читается как один
  прогон. Запуск без шагов итог не пишет. Тест — `prerelease` (план 2.0, 7.8 №3).
- `node scripts/gen-api-contract.mjs --check` (его зовёт `check:docs`) и `guide/scripts/gen-api.ts --check` сравнивали
  файлы побайтно и на Windows с `core.autocrlf=true` были красными на актуальных `docs/api-contract.json` и страницах
  справочника сайта (CRLF в рабочей копии). Теперь сравнение — по LF, а `gen-api-contract.mjs` пишет файл с концами
  строк самого файла.
- Загрузчик проверял шаблоны `pattern` (их процесс не исполняет — ревью, ReDoS) запросом к базе с `class_row` и полным
  `validate_data` на каждую строку, в режиме истории — на каждую версию: засевка полигона salon (980 180 строк-версий)
  шла на 42 % медленнее 1.0.1, 40 % времени загрузки — эта проверка (замер против 1.0.1). Теперь одинаковые класс и данные
  проверяются один раз, строки классов читаются один раз на пачку (`materialized`), а полный разбор `validate_data`
  идёт только у строк, которых не пропустил общий `validator` класса (правил `extra` в нём нет, но сюда доходят строки,
  прошедшие валидатор на TypeScript, — у него те же правила, кроме `pattern`). Нарушения и первые 100 строк отчёта —
  прежние, шаблоны по-прежнему исполняет только база. Засевка — 5671–5682 строки/с против 6245–6613 у 1.0.1 (−9…−14 %
  в двух прогонах, было −42 %). Источник: тест.
- Чтение по одному id (по ключу или по id) собиралось как `id = any ($n::uuid[])`. Общий план подготовленного запроса
  для `= any` PostgreSQL считает на ~10 элементов, и при неудачной выборке ANALYZE запрос навсегда оставался на планах
  под каждый вызов — 0,5–0,8 мс планирования на чтение; та же ловушка у 1.0.1. Теперь один id — `id = $n::uuid`: общий
  план стоит как план вызова и выбирается всегда (−18 % на схеме, где запрос застревал). «+27,7 %» замера против 1.0.1
  «чтение по ключу» (прогон 2 ноября) был перебросом кэша планов между сторонами, а не кодом. Источник: тест.
- Подписка, закрытая (`close()`, `return()`), пока шёл её запрос журнала, не завершала `for await`: `close()` будит только
  ждущий опрос, а после запроса цикл засыпал до будильника, которого уже не будет — таймер снят, сигналы отписаны. Так
  поток SSE сервисов-примеров не закрывался после выхода. Теперь перед ожиданием подписка проверяет, не закрыта ли она.
  Тест — `watch-contract` (план 2.0, 7.4 №8: запрос держит блокировка журнала, пока подписку закрывают; без исправления
  цикл висит). Источник: сервис.
- Сервисы-примеры после обхода в браузере (сценарии `CHECK.md` четырёх сервисов через chrome-devtools-mcp, 2 ноября;
  ядро не менялось). В кошельке выписка после «Перестроить выписку» шла в порядке строк таблицы — теперь по месяцам
  (новые сверху) и номерам счетов. Время версий в
  салоне и кошельке («История брони», «Последние операции», «История баланса», проход проектора) — местное, как в
  «Под капотом»: сервер отдаёт `at` целиком, а не подстроку UTC. В helpdesk помощник считал открытыми только `new` и
  `open` (счётчик и очередь — ещё `pending`); обновление очереди по событию сворачивало догруженные «Показать ещё»
  страницы — теперь `GET /api/tickets?limit=N` перечитывает столько строк, сколько показано; у поля ответа и флажка
  заметки — `id` и `name`; после отключения второго фактора текст «все сессии аккаунта закрыты» (гашение креда, который
  не ключ, закрывает все сессии аккаунта, кроме сессии сервиса), так же — страница helpdesk сайта. Диалоги четырёх
  сервисов (`components/ui/dialog.tsx`) снимают фокус с открывшей кнопки до `aria-hidden` Base UI и возвращают его после
  закрытия (`finalFocus`) — предупреждение Chrome «Blocked aria-hidden on an element because its descendant retained
  focus». `CHECK.md`: проверка — на свежем стенде (`down -v`); в кошельке чужая транзакция держит горизонт не дольше
  30 с; в helpdesk запись «Под капотом» об отключении второго фактора остаётся в закрытой сессии. Сценарии —
  проверки полного `at` (кошелёк, салон), порядка выписки и `limit` очереди; без исправлений они
  падают — проверено откатом. Повторный обход: поток событий SSE подписывался через фасад сервиса и переживал выход —
  вкладка получала события прежнего салона, а с cookie новой сессии того же браузера показывала её данные под прежней
  шапкой; теперь веб-сессия закрывает свои потоки (`services/shared/sessions.mjs`, `events.mjs`), а интерфейсы при
  обрыве потока заново спрашивают `/api/me` и, если вошёл другой или никто, перезагружают страницу (проверка сценария
  салона «выход закрывает поток событий своей сессии», без исправления падает). Строки очереди helpdesk и реестра
  «Документов» фокусируемы (`tabIndex`, Enter и пробел открывают карточку): карточка открывается с клавиатуры, фокус
  после закрытия возвращается на строку. Уход со страницы (переход на `/logout`) закрывает поток сразу — перезагрузка по
  обрыву потока больше не перебивает начатый переход.

## [1.4.2] — 2026-11-01

План 2.0 (`reports/PLAN-LETOPIS-2.0.md`): правила версий, проверка перед выпуском, исправления.

### Добавлено
- Правила версий — подраздел «Версии и совместимость» в README (обе версии): патч — только исправления без новой
  ревизии движка и без новых отказов; минор — новые возможности и новая ревизия с `up({ upgrade: true })`; мажор —
  удаление, переименование, смена сигнатур и новые отказы.
- `npm run check:semver` (`scripts/check-semver.mjs`): контракт API и ревизия движка текущего дерева против тега
  прошлого выпуска — исчезло → мажор, появилось или выросла ревизия → минор, тексты ошибок → патч; шаг версии обязан
  быть не меньше. Входит в `check:docs` (в CI checkout с полной историей) и в `release.yml` до публикации. Сборка
  контракта вынесена в `scripts/contract.mjs`; в `docs/api-contract.json` появилось поле `codes` — коды ошибок.
- `npm run prerelease` (`scripts/prerelease.mjs`) — полная локальная проверка одной командой, строго по очереди:
  typecheck, сверка документов, весь `npm test`, примеры сайта со снимками, ER-схемы, покрытие, сборка сайта,
  песочница, сценарии четырёх сервисов, проверка пакета с живым прогоном. Первый красный шаг останавливает прогон;
  итог — таблица в `docs/checkpoint-<x.y.z>.md`. Тесты в CI не гоняются (решение владельца 01.11.2026).
- Долгий прогон `npm run soak` (`bench/soak.mjs`, план 2.0, этап 2): смешанная нагрузка одного процесса на часы —
  писатели с агрегатом и `inc`, читатели, подписки, проектор, `maintain()` с прореживанием под записью, вход и выход,
  `db.as()`, заведение и удаление классов; замер раз в 5 минут, в конце — критерии §7.7 и `verify({ data: true })`.
  Быстрый режим на 15 минут — шаг `soak` в `npm run prerelease`.
- Метрика стабилизации: у правки ядра в CHANGELOG — источник находки, `release-notes.mjs` считает их в теле релиза.
- Тест `upgrade` №3: накат схемы 1.4.1 (dev-зависимость `letopis-141`) обычным `up()` без миграций; правило — каждый
  выпуск проверяет накат с предыдущего. Тесты `semver` и `prerelease` проверяют сами сценарии (план 2.0, 7.8).
- `CONTRIBUTING.md` (и английская версия), шаблон issue об ошибке, форма отчёта о внедрении
  `docs/adoption/TEMPLATE.md`.

### Исправлено
- Строки-замки удалённых классов не убирались: запись строки `Class` заводит две строки `LOCK` в `secret` (замок
  семейства и его шлюз), а удаление класса их оставляло — приложение, которое заводит и удаляет классы на лету, копило
  их без предела. Теперь `maintain()` убирает строки-замки семейств, чей корневой класс удалён (или удалён его
  арендатор); строку, которую держит транзакция, — следующим вызовом; класс с тем же именем заводит их заново
  (7.7 №8). Источник: soak.
- `maintain()` мог безвозвратно стереть историю: если класс System заводили позже одноимённого класса арендатора,
  строки журнала арендатора попадали в отбор дважды, и промежуточные версии ярусов стирались. Теперь политику выбирают
  прореживание, `verify` и срок курсора подписки так же, как класс строки: свой класс арендатора, иначе System
  (план 2.0, 7.3 №1). Источник: ревью.
- История удалённого объекта стирается целиком и тогда, когда до `reclass` он был в классе без политики: версии
  прежнего класса больше не остаются и не показывают объект живым в срезе (7.3 №2). Источник: ревью.
- Стирание истории удалённого ждёт `restore()`, начатый в другой транзакции, и после него историю не трогает: раньше
  цепочка восстановленного объекта начиналась не с версии 1 (7.3 №3). Источник: ревью.
- `maintain()` чистит истёкшие сессии и коды один раз за вызов, в первой пачке, а не в каждой из пачек (до 100):
  у функции базы `maintain` третий аргумент `p_cleanup`; схема, которую ещё не обновил `up()`, получает прежний
  вызов (7.3 №4). Источник: ревью.

- Два `create` одного ключа в батче проходили молча: обе строки ответа были одной и той же строкой. Теперь повтор —
  `exists`, и батч откатывается целиком (7.2 №1). Источник: ревью.
- Строки ответа `reclass`, `restore` и `rekey` — в порядке целей (`sort()` до глагола, иначе id), как обещает README;
  в 1.4.1 так стало только у `update` и `anonymize` (7.2 №2). Источник: ревью.
- Цепочка с глаголом и читающим хвостом в значении слота (`.Cat.add(db.Cat().create(…).Parent())`) падала с
  `TypeError`; вложенный план не проходил проверки до базы. Теперь работает, а модификатор сразу после её глагола —
  `invalid_query`, как у терминала (7.2 №3). Источник: ревью.
- Кэш результатов отдавал общие объекты: правка `rows[0].data` у ответа `.cache()` портила следующие ответы. Теперь
  кэш хранит и отдаёт копии (7.2 №5). Источник: ревью.

- Подписка без событий опрашивала журнал сериями по 40 коротких повторов на каждый тик таймера — около 4 запросов в
  секунду вместо одного за `pollMs`. Теперь короткие повторы идут только после сигнала (7.4 №1). Источник: ревью.
- `close()` подключения не закрывал живые подписки: с чужим пулом (`connect({ sql })`) они опрашивали журнал и после
  `close()`. Теперь подписки закрываются, ожидающий `next()` получает `done: true` (7.4 №8). Источник: ревью.

- `reclass` класса без ключа (id тот же) сигналил только новый класс: ответы кэша и подписки прежнего класса не
  сбрасывались и отдавали строку, которая из него ушла. Теперь сигнал идёт по обоим классам, как у пути через
  триггер (7.4 №4). Источник: ревью.

- `letopis types` падал на кириллическом имени класса (`invalid_class`, хотя такой идентификатор в TypeScript допустим),
  а для класса без полей, класса с `anyOf`/`oneOf` и открытой схемы выдавал неверный TypeScript
  (`export interface XData Record<string, unknown>`). Теперь имена — буквы Unicode, не-объекты — `export type`, ветки
  `anyOf` из одних `required` у класса с полями — условие, а не форма (7.5 №1). Источник: ревью.
- `hub('X', { fields: z.object(…) })` без других ключей описания читался как короткая форма — класс с единственным
  полем `fields`. Теперь это полная форма (7.5 №2). Источник: ревью.
- Понятные ошибки вместо сырых: `connect({ owner })` с ролью, которой нет, — `invalid_data`; `anonymize(['опечатка'])` —
  «поля нет в классе»; `up()` на готовой роли владельца без ADMIN OPTION — объяснение, что нужно; `auth.switch` при
  имперсонации сырым SQL — `acl_denied` из каталога, а не неизвестный код; `--trust` — `LetopisError` (7.5 №3).
  Источник: ревью.
- CLI: `letopis <команда> --help` возвращает код 0, неизвестная команда — справку с кодом 2 ещё до подключения к базе
  (7.5 №4). Источник: ревью.
- Сравнение имени проектора в `88-derived.sql` — той же коллацией, что индекс `secret_kind_ident` (7.5 №5). Источник:
  ревью.

- Срез `asOf` по классу и по концам показывал объект в классе, из которого он уже ушёл (`reclass` класса без ключа
  сохраняет id): последняя версия выбиралась среди версий классов шага. Теперь она выбирается среди всех версий id, и
  класс проверяется у неё — как уже делала ветка по id; то же в `trimHistory` по классам (7.1 №1). Источник: ревью.
- `after()` в `versions()` молча не действовал: страница «после курсора» повторяла первую. Теперь курсор листает версии
  в порядке `sort()`. Курсор версии несёт её `rev` (`cursorOf` кладёт его сам), поэтому версии одного объекта с равным
  полем сортировки не теряются. Без `sort()` — `invalid_query`, как у `rows()`. `count()`, агрегаты, `diff()` и
  `blame()` курсор не учитывают, README теперь это описывает (7.1 №4). Источник: ревью.
- `paths()` с `after()` терял пути с общим последним узлом: курсор помнил только этот узел, и следующая страница
  начиналась после всех путей к нему. Теперь `cursorOf(путь, поле)` кладёт в курсор id всех узлов (`path`), а пути
  упорядочены по ним после поля и последнего узла. Ключи объекта пути идут в порядке шагов, как в примере README;
  прежде они шли в порядке jsonb — по длине имени (7.1 №3). Источник: ревью.
- `versions({ follow: true })`, `diff({ follow: true })` и `blame()` после `rekey` смешивали историю перенесённого
  объекта с объектом, которого потом завели на прежнем id (тот же ключ): брались все версии всех связанных id.
  Теперь история идёт по отрезкам между переносами — надгробие переноса кончает отрезок, первая версия на новом id
  начинает (функция базы `history_segments`, обычный `up()`); у нового объекта своя история с его создания (7.1 №2).
  Источник: ревью.
- `blame()` на каждом новом соединении первые пять вызовов шли с квадратичной сложностью: свой план функции базы
  `version_paths` по фильтру видимости оценивал версии в 2 строки и искал предыдущую версию по одному id, проверяя
  номер фильтром, — около 250 мс на 1000 версиях и секунды на 10 000. Теперь обе версии ищутся по `(id, rev)` на
  каждую пару: 21 мс с первого вызова (`bench/results/history.json`; ошибку нашёл замер `bench/history.bench.mjs`
  при проверке 7.1 №2). Источник: тест.
- Проектор не строил данных арендатора, который стал участником после первой проекции: изменения шли только с
  курсора, строки, заведённые до вступления, в проекцию не попадали. Теперь чекпоинт хранит состав участников
  (`tenants`), и новый участник получает начальную перестройку пачками (7.4 №5). Источник: ревью.
- Проектор на подключении без LISTEN не перечитывал состав участников: сигнала о новых классах нет, и арендатор,
  вступивший после запуска, не участвовал вовсе. Теперь состав читается в начале `run()` и не реже раза в 5 с (7.4 №6).
  Источник: ревью.
- Реестры классов `db.as()` копились без предела: процесс, который ходит от имени многих арендаторов, держал реестр
  каждого и перечитывал их все на каждый сигнал классов. Теперь их не больше 1000 на подключение, давно не нужный
  вытесняется; фасад с вытесненным реестром работает — реестр возвращается и перечитывается (7.4 №8). Источник: ревью.
- Загрузчик с `existing: 'update'` писал в строку другого класса, если у неё тот же id: объект класса без ключа после
  `reclass` сохраняет id, и повторный импорт по `$ext` правил его данными, проверенными по схеме прежнего класса, мимо
  триггеров. Теперь такая строка — `exists` с классом объекта в тексте (7.2 №4). Источник: ревью.

- Имя поля, в котором есть `@S@` (например, `a@S@b`), портилось в запросе цепочки: построитель подставлял на это место
  имя схемы, и фильтр, `sort()` или агрегат по такому полю ничего не находили (7.1 №5). Источник: ревью.

- После обрыва соединения транзакция проектора, `db.begin()` при открытии и загрузчик слали `rollback` в мёртвое
  соединение и возвращали его в пул — postgres.js 3.4 ронял процесс необработанным `TypeError`. Теперь, как в
  `runTx`: после обрыва в соединение не пишут и в пул его не возвращают, промис отклоняется (7.4 №7). Источник: ревью.

- `watch({ from: 'start' })` после первой полной пачки событий старше яруса `all` падал с `cursor_expired`, хотя
  обещан весь журнал. Теперь, пока подписка не догнала журнал, свои чтения она шлёт без срока курсора; курсоры
  событий и `sub.cursor` время хранят, и продолжение с них после прореживания — по-прежнему `cursor_expired` (7.4 №3).
  Источник: ревью.

- Подписка на класс не получала события его потомков, заведённых после `watch()`: список потомков фиксировался при
  подписке, и курсор уходил за их события. Теперь классы с потомками берутся из текущего реестра (7.4 №2).
  Источник: ревью.

### Изменено
- CI: у задания `test` нет сервиса PostgreSQL (живой прогон пакета в CI выключен, база не нужна), комментарии
  `ci.yml` описывают то, что задания делают.

## [1.4.1] — 2026-11-01

Исправления, найденные прогоном примеров документации для людей (`guide/`).

По правилам версий, введённым в 1.4.2, часть изменений этого выпуска требовала минора (ревизия движка 7 с миграцией
`0007`, новый метод `auth.session`), а новые отказы (`invalid_query` для модификатора после глагола, `acl_denied` для
удаления `Account` System, код 1 у `letopis types` и `letopis describe` без сессии) и убранный код `not_implemented` —
мажора.

### Добавлено
- `db.auth.session(token)` — сведения о сессии по её токену для сервиса: чья сессия (`account`), в каком арендаторе
  она работает (`tenant`), цело ли там членство (`member`; в собственном арендаторе — всегда `true`), когда она
  истечёт (`expiresAt`), когда и как был вход (`loginAt`, `methods`). Подключение по этому токену не открывается,
  срок сессии не продлевается. Неверный, погашенный или истёкший токен и отключённый аккаунт — `null`, причина не
  различается. Вызывает сервис или системный администратор (право `auth.session`, как у `sessionFor`); пользователю
  отвечают `acl_denied`, вызову без сессии — `no_session`. В базе — функция владельца `auth_session_info(text)`, в
  пакете — новый тип `SessionInfo`; в схеме метод появляется после повторного `up()`. Пробел нашли сервисы-примеры
  сайта (салон, helpdesk). Helpdesk теперь проверяет сессию в начале каждого запроса через `svc.auth.session(token)`,
  а не вызовом `auth.tenants()` по подключению пользователя.

### Исправлено
- `db.auth.purgeAccount(арендатор)` из сессии, которая работает в этом же арендаторе, откатывался с
  `tenant_denied` («нет членства в арендаторе»): функция стирала членство вызывающего вместе с данными, а
  надгробия и передача владения дальше перечитывали контекст. Теперь после проверки прав остаток операции идёт в
  личном арендаторе вызывающего, его сессия больше не указывает на стёртого арендатора, а корень подключения
  перечитывает арендатора и реестр. Подтверждает пример `guide/examples/auth/02-sessions-tenants.ts` (шаг 8):
  без исправления он падает.
- `commit()` явной транзакции (`db.begin()`), в которой ошибку поймали и проглотили, бросал сырую ошибку
  PostgreSQL `25P02` вместо обещанного README `tx_rolled_back`: чтение `letopis.changed` в одном конвейере с
  COMMIT падало раньше, чем COMMIT отвечал ROLLBACK. Теперь на `25P02` библиотека дожидается ответа COMMIT и
  бросает `tx_rolled_back`. Подтверждает пример `guide/examples/errors/01-api-errors.ts` (шаг 7): без исправления
  он падает с `25P02`.
- Порядок надгробий одного уровня каскада в журнале (`seq`, время `at`) и строк итога
  `delete({ confirm: true })` зависел от плана запроса и менялся от прогона к прогону: триггер удаления писал
  надгробия вставкой без `order by`, а превью при этом шло по id. Теперь надгробия каждого уровня пишутся в порядке
  id, итог — по уровням каскада, внутри уровня по id (README, раздел 7); цели классов без журнала — в конце, тоже по
  id. Подтверждают примеры `guide/examples/delete/01-delete-cascade.ts` и `02-restore-purge.ts`: без исправления их
  снимки то и дело расходятся порядком строк заказа.

- Порядок записей журнала у остальных массовых операций тоже определён, а не зависит от плана запроса: пакетная
  вставка — в порядке входа, правка многих строк, перестройка проектора, загрузчик с `existing: 'update'` — по id;
  смена владельца при выходе из членства и `purgeAccount` идут по арендаторам по порядку; глаголы по списку целей без
  `sort` (`restore`, `purge`, `reclass`, `rekey`) обходят цели по id.
- Подписка, к которой больше суток (яруса `all` политики хранения её классов) не было событий, получала ложный
  `cursor_expired`, хотя ничего не пропустила: время курсора оставалось временем последнего события, а база проверяет
  его на каждом опросе. Теперь подписка, догнав журнал, ставит в свой курсор время опроса — «сейчас», но не позже самой
  старой записи её классов, которая уже зафиксирована, а горизонт ещё не прошла; курсор события `ev.cursor` по-прежнему
  хранит время события. `sub.cursor` больше не обгоняет события, прочитанные в запас: он стоит после последнего
  события, которое отдал `next()`, поэтому продолжать после перезапуска нужно с него (README, раздел 12 «Подписка»).
  Подтверждает пример `guide/examples/watch/02-quiet-cursor.ts`: без исправления шаг 3 падает с `cursor_expired`.
- `connect({ maintain })` не проверял интервал: ноль, отрицательное число, `NaN`, `Infinity` или интервал длиннее
  2³¹−1 мс (`'25d'`, `'30d'`) таймер Node.js превращал в 1 мс, и обслуживание шло без перерыва, а `null` и `true`
  давали `TypeError`. Теперь интервал — число или строка, конечный, от 1 мс до 2³¹−1 мс (около 24 суток), иначе
  `invalid_data`; проверка идёт до открытия пула и таймеров. `close()` ждёт идущий по расписанию запуск: он доделывает
  текущую пачку и следующую не начинает, а пул закрывается после него. Подтверждает пример
  `guide/examples/install/03-connect-options.ts` (шаг 6): без исправления подключения с такими интервалами открывались.
- `createTenant` и `up({ tenant })` принимали любой `user.kind`: вид в другом регистре (`password`), пустой или
  служебный (`SESSION`, `TOTP` …). По такому паролю нельзя было войти, а служебным видом пароль выдавал себя за другой
  кред: с видом `TOTP` аккаунт выглядел так, будто у него включён второй фактор (`totpEnabled: true`), с видом
  `SESSION` пароль пропадал из `auth.credentials()`. Теперь вид проверяется по правилу функций кредов (`^[A-Z][A-Z0-9_]{1,31}$`, не `SESSION`, `APIKEY`,
  `KEYSECRET`, `OTP`, `TOTP`, `KEY`, `PROJECTOR`, `LOCK`), иначе `invalid_data` до записи. Подтверждает пример
  `guide/examples/install/01-up-and-connect.ts` (шаг 4): без исправления арендатор создавался.
- Параллельные `up()` разных схем одной базы падали с `tuple concurrently updated` (`XX000`): общую часть
  установки — роли `letopis_owner` и `letopis_app`, членство установщика, pgcrypto и право владельца на схему pgcrypto —
  каждый `up()` менял одновременно с другими, а `grant usage on schema` переписывает строку схемы в каталоге, даже если
  право уже выдано. На чистой базе так же столкнулись бы `create role` и `create extension`. Теперь общая часть — одна
  транзакция под advisory-блокировкой: следующий `up()` ждёт, пока предыдущий её зафиксирует. Блокировка действует в
  пределах базы, а роли общие для кластера, поэтому роль или членство, которые одновременно создал `up()` в другой
  базе, считаются уже созданными. Нашёл стенд сайта (`services/compose.yaml`): helpdesk падал при одновременном
  запуске четырёх сервисов; без исправления 4 из 8 параллельных `up()` падали в каждом круге.
- Одновременные `up()` одной и той же схемы (несколько экземпляров сервиса при запуске) падали: второй
  `create schema` — на уникальном индексе каталога (`23505`), второй `create or replace function` или `comment` —
  `tuple concurrently updated` (`XX000`), а `up({ tenant })` дважды вставлял того же арендатора. Ревизию, от которой
  считаются миграции, `up()` читал до наката, поэтому второй `upgrade` повторил бы миграции, уже накатанные первым.
  Теперь накат схемы — `fresh`, чтение ревизии, `create schema`, миграции, ядро, сиды и ключ сервиса — одна транзакция
  под advisory-блокировкой схемы (ключ — её имя), и `createTenant` берёт ту же блокировку. Следующий `up()` ждёт
  предыдущий и делает повторный накат по готовой схеме: `created` и `upgraded` он считает по ревизии, которую увидел
  под блокировкой. `up()` разных схем друг друга не ждут. Подтверждает пример
  `guide/examples/install/02-up-options.ts` (шаг 6): без исправления он падал 5 раз из 5.
- `out.delete` и `out.get` проектора у производного класса с ключом, получив один id (строкой или `{ $id }`), искали
  строку с пустым ключом: `get` отвечал `null`, а `delete` выводил арендатора с `id_mismatch`. Теперь это сразу
  `invalid_data` с перечнем полей ключа — ошибка кода `handle`, пачка откатывается целиком; строку класса с ключом
  называют полями ключа, id — только у класса без ключа (README, раздел 12 «Проекторы»). Подтверждает пример
  `guide/examples/derived/03-projector-options.ts` (шаги 3 и 4): без исправления `get` по id отвечал `null`, а
  `run()` проходил без ошибки.
- Строки `secret` удалённого аккаунта хранились вечно: удаление строки `Account` гасило сессии и ставило способам
  входа `deleted_at`, а `maintain()` физически убирает только сессии и коды вида `OTP` — хэши паролей и ключей,
  секреты TOTP и внешние учётные записи удалённого аккаунта оставались в базе. Теперь их уносит внешний ключ
  `secret.account → entity(id) on delete cascade` в том же операторе удаления. Сессии гаснут с сигналом
  `session:<хэш>` раньше каскада — в новом триггере `entity_bd_account` (до удаления, для всех ролей, в том числе
  владельца: аккаунты удаляют и каскад `trg_entity_ad`, и `purgeAccount`), поэтому процессы по-прежнему сбрасывают кэш
  ответов этих сессий; пометка `deleted_at` в триггере удаления снята. Первая заливка снимает внешний ключ до `TRUNCATE`
  и возвращает его после первичного ключа `entity`; `letopis import` пропускает креды аккаунтов, которых нет в
  `Account` версии 0.21 (считает их в `skipped`). Подтверждает пример `guide/examples/auth/03-delete-account.ts`: без
  исправления шаг 3 находит в `secret` три строки удалённого аккаунта, а шаг 4 не получает `acl_denied`.
- Описание `maintain()` в README расходилось с кодом и JSDoc: он удаляет не только истёкшие сессии и коды, но и
  погашенные сессии и использованные, заменённые или исчерпавшие попытки коды вида `OTP`. В README перечислены и
  занятые виды кредов `PROJECTOR` и `LOCK`.
- `.tags(has(…))`, `.tags(hasAny(…))` и `.tags(hasAll(…))` перед `update()` падали сырой ошибкой Node.js
  `ERR_INVALID_ARG_TYPE`: оператор отбора библиотека пыталась записать в колонку тегов. Теперь оператор перед
  `update()` только отбирает строки, а их теги не меняются; строка или список, как и раньше, и отбирают строки, и
  заменяют их теги целиком. Подтверждает пример `guide/examples/write/05-batch-tags-reason.ts` (шаг 6): без
  исправления он падает.

- Срез `asOf()` и надгробия `withDeleted()` на обратном переходе отдавали объект столько раз, на сколько объектов
  прошлого шага он ссылается: товар в двух категориях на шаге `db.Category().Product().asOf(t)` приходил в `rows()`
  дважды, `count()` и итоги его удваивали. Без среза повторы отбрасывались, а пары переходов среза журнала шли в узел
  как есть. Теперь узел — одна строка на объект, `paths()` по-прежнему отдаёт путь на каждую ссылку. Подтверждает
  пример `guide/examples/history/01-versions-asof-diff-blame.ts` (шаг 6): без исправления он падает.
- Строки ответа `update()` и `anonymize()` шли в порядке обхода таблицы, а не целей, поэтому `first()` после глагола
  отдавал случайную из исправленных строк. Теперь ответ — в порядке целей: по `sort()` до глагола, без него — по id.
  Подтверждает пример `guide/examples/write/01-create-update-upsert.ts` (шаг 7): без исправления он падает.
- `maintain()` удалял только одноразовые коды вида `OTP`, а использованные и истёкшие коды своих видов `OTP_<ИМЯ>`
  (`auth.issueOtp({ kind })`) оставались в `secret` навсегда. Теперь он удаляет коды всех видов, которые выпускает
  `issueOtp`. Подтверждает пример `guide/examples/auth/01-login-factors.ts` (шаг 6): без исправления он падает.
- `min()` и `max()` по логическому полю падали сырой ошибкой PostgreSQL (у `boolean` нет `min` и `max`). Теперь
  `false` меньше `true`: `min` — `false`, если есть хоть одно `false`, `max` — `true`, если есть хоть одно `true`.
  Подтверждает пример `guide/examples/read/03-sort-pages-aggregates.ts` (шаг 7).
- `verifyHash()` и вход `auth.verifyPassword()` по хэшу scrypt, которому нужно больше 64 МБ памяти или с
  недопустимыми N, r, p, бросали сырую ошибку Node.js; теперь — `invalid_data` с объяснением. `compileValidator()` с
  шаблоном `pattern`, неверным для JavaScript, бросал `SyntaxError`; теперь — `invalid_class` с путём поля.
  Подтверждает пример `guide/examples/models/06-exports.ts` (шаги 3 и 5).

### Изменено
- `letopis types` и `letopis describe` без действующей сессии (токен истёк, погашен, неверен или не задан) выдавали
  пустой результат с кодом 0, а с `--out` затирали им файл. Теперь они выходят с кодом 1 и ошибкой `no_session`, файл
  не трогают. Подтверждает пример `guide/examples/ops/04-cli.ts` (шаг 5).
- `connect()` на схеме, ревизия которой новее пакета (её обновил более новый пакет), молчал; теперь он подключается и
  предупреждает «обновите пакет letopis», как предупреждает об отставшей схеме. Подтверждает пример
  `guide/examples/install/05-engine-stamp.ts` (шаг 4).
- Описания методов (JSDoc), которые справочник сайта показывал непонятными, переписаны простыми словами: цепочка и
  операторы фильтра, `db.as`, `db.verify`, `db.reset`, `db.trimHistory`, способы входа, подписка, проектор, загрузчик,
  кэш, `up()` и `createTenant`, MCP, валидатор, константы. Исправлено неверное описание `InstallResult.serviceKey`:
  новый ключ сервиса выпускается на любом накате, где не осталось ни одного неотозванного ключа API.
- README: ключ сервиса `up()` выдаёт, когда не осталось ни одного ключа API, кроме отозванных (истёкший или
  выключенный ключ тоже в счёт), — было «действующего»; класс из `into` проектора источником не бывает, даже если
  попадает в `from`, — было «не может быть одновременно источником и результатом», будто это запрет.
- Модификатор выборки (`limit`, `offset`, `sort`, `after`, `asOf`, `withDeleted`, `cache`) сразу после глагола, за
  которым идёт терминал `rows`, `first`, `ids`, `count` или `paths`, — теперь `invalid_query` до записи. Раньше
  `db.Product().update(…).limit(1).rows()` правил все товары, а в ответе отдавал одну строку; `offset`, `sort` и
  остальные молча пропускались, а у `ids` и `count` — и `limit`. Цели глагола сужают модификаторы до него. В батче
  так же отказывает `run()`. После глагола модификатор по-прежнему действует на чтение за ним (шаг класса,
  `versions()`, `diff()`, `blame()`, агрегаты) и на цели следующего глагола. Подтверждают примеры
  `guide/examples/write/01-create-update-upsert.ts` (шаг 8) и `guide/examples/write/05-batch-tags-reason.ts`
  (шаг 9): без изменения они падают.
- Ревизия движка 7: внешний ключ `secret.account` (миграция `0007` сначала стирает строки `secret`, чьих аккаунтов уже
  нет в `entity`, затем ставит ключ) и индекс `secret_account`. Схемы ревизии 6 (1.1–1.4.0) обновляются через
  `up({ upgrade: true })`: без него `up()` отказывает, а `connect()` предупреждает об отставшей ревизии.
- Строку `Account` аккаунта System удалить нельзя — `acl_denied` (как уже отказывал `purgeAccount`): ему принадлежат
  служебные строки установки в `secret` (ключ прав и сигналов, строки-замки, чекпоинты проекторов), которые каскад
  внешнего ключа стёр бы. `seed_system()` создаёт аккаунт System раньше строки ключа.
- Убран код ошибки `not_implemented` (охранник `notYet`): в 1.4 его не бросал ни один метод.
- Тексты для людей:
  - ошибка снятой опции `connect()` согласована по роду: «опция connect({ … }) снята в 1.0.0»;
  - предупреждение о схеме, которую не обновили после смены пакета, — «обновите схему — вызовите up(…)» вместо
    «накатите up(…)»;
  - ошибка `rev_ambiguous` — «проверить версию { rev } можно только у одной цели» вместо «строгий режим только
    для одной»;
  - причина выбывания арендатора проектора по `lockRetries` (`status().failed`, код `55P03`) — «держит чужая
    транзакция — в течение 3 проходов подряд дольше lockTimeout» вместо «— 3 проходов подряд…»: число и слово не
    согласовывались («1 проходов», «3 проходов»).
- Тест `retention` «7.8.1 №7» больше не зависит от даты: 29–31 числа «сейчас» эталона уходило в прошлое, и проверка
  разрыва свежей версии падала при исправной библиотеке.

## [1.4.0] — 2026-10-29

letopis 1.4 — доработки после выпуска 1.3.0. Вошли:
- хвост ревью безопасности доработок после 1.2.0 — все девять замечаний, плюс находка автоматического ревью:
  администратора база определяла по роли входа, а не по действующей роли сеанса;
- штамп версии движка в схеме: `connect()` замечает схему, которую после обновления пакета не накатили;
- опция проектора `lockRetries`.

Версия `1.4.0` (во время работы — `1.4.0-alpha.0`, не публиковалась). Схема 1.3.0 обновляется повторным `up()`:
ревизия движка прежняя (6), функции накатываются заново. До наката `connect()` новой версии предупреждает о схеме без
штампа и советует `up({ schema })`. Новое в API:
- опция проектора `lockRetries` и поле отчёта `ProjectorReport.locked`;
- штамп движка в комментарии схемы и предупреждение `connect()` о схеме другой версии.

Поведение, которое стоит проверить при обновлении:
- на подключении, где роль приложения поставлена поверх привилегированной роли входа (`SET ROLE`, параметр запуска
  `role`), пользователи больше не получают права `letopis.*`;
- новый источник агрегата должен без условий читать и тот, кто описал агрегат, иначе `acl_denied`; агрегат можно
  описать заново от того, кто читает;
- предки и алиас класса System больше не дают прав на строки одноимённого класса арендатора;
- запись, дождавшаяся удаления своего класса, получает `invalid_class` «класс … удалён».

### Added — проектор: изоляция арендаторов при чужой блокировке
- Опция проектора `lockRetries` (решение владельца, кандидат 6 из 10 «`lockTimeout` не изолирует арендаторов»). Задаёт,
  сколько проходов подряд запись одного арендатора может упираться в `lockTimeout`. Дальше арендатор выбывает с кодом
  `55P03`, и пачка идёт для остальных; его изменения пропускаются до `rebuild({ tenant })`. По умолчанию 0: арендатор
  не выбывает, и проход повторяется для всех, как раньше. Счёт ведёт процесс, удачная запись арендатора его
  сбрасывает.
- Отчёт `run()` называет арендаторов, на чьей строке вставала пачка: новое поле `ProjectorReport.locked`.
- `rebuild({ tenant, chunked: true })` пережидает чужую блокировку строки арендатора (кандидат 5 из 10). Раньше
  `startTenant` отдавал вызывающему сырую ошибку 55P03, хотя состояние не портилось. Так же ведёт себя чтение
  чекпоинта в конце перестройки, а пропущенные из-за блокировки проходы идут в `skipped`.

### Added — штамп движка в схеме
- `up()` пишет в комментарий схемы, кроме ревизии, штамп движка: версию пакета и 16 знаков sha256 исходного текста
  файлов `sql/NN-*.sql` (`'letopis ddl_revision=6 engine=1.4.0 sql=…'`). Ревизия у 1.1–1.4 одна, а функции разные, и
  `connect()` раньше не замечал схему, которую после обновления пакета не накатили (так было при 1.1 → 1.2).
- `connect()` при той же ревизии сверяет штамп с файлами своего пакета и при расхождении предупреждает
  (`console.warn`). Схема без штампа (до 1.4) или со штампом более старой версии — совет `up({ schema })`. Штамп более
  новой версии — совет обновить пакет: `up()` старой версией вернул бы прежние функции. Новая версия пакета без правок
  SQL штамп не меняет. Если файлов SQL рядом со сборкой нет, сверка молча пропускается.

### Security — хвост ревью безопасности доработок после 1.2.0
- `purge` и `trimHistory` проверяют, прочёл ли проектор источника каждую версию строки, а не одну (кандидат 5 из 10).
  Раньше `purge` смотрел только надгробие, а обрезка — самую позднюю по `(tx, seq)` версию у стыка. Но у более поздней
  версии бывает меньший xid, а снимок перестройки учитывает транзакции, зафиксированные до него. Поэтому непрочитанной
  могла остаться версия, которую проверка пропускала, и `purge` или обрезка стирали её. Проверку делает функция
  владельца `projector_unread(uuid, uuid, int)`, прежняя `projector_behind` удаляется при накате.
- Удаление класса больше не расходится с параллельной записью (кандидат 5 из 10, «гонка смены алиаса и удаления
  потомка»). Удаление проверяет, что у класса нет строк, потомков и истории, но раньше проверка не видела строку, которую
  писатель ещё не зафиксировал: строка оставалась без класса, а вместе с ней появлялась история удалённого класса, от
  которой зависит запрет смены алиаса предка. Теперь так:
  - удаление класса берёт исключительную блокировку его семейства, поэтому ждёт писателей и видит их строки;
  - создание класса и смена `parent` берут разделяемую блокировку семейства родителя, поэтому родитель не удаляется мимо
    нового потомка;
  - писатель, дождавшийся блокировки, проверяет, что класс ещё есть (`invalid_class`, «класс … удалён»). Так делают
    вставка, правка, `reclass`, `restore`, `rekey` и запись проектора.
- План прав берёт один класс на имя — тот, что находит `class_row`: свой класс арендатора, иначе класс System (замечание
  `/security-review` ниже порога). Раньше в план попадали оба одноимённых класса, и побеждало разрешение любого из них.
  Поэтому предки и алиас класса System, заведённого после класса арендатора, давали права на строки класса арендатора.
- Правка класса System без права `letopis.projector` больше не упирается в производных потомков у арендаторов со своим
  одноимённым классом (кандидат 5 из 10, лишняя строгость): их потомки наследуют класс арендатора, а не класс System.
- Подписка подключения в обход RLS получает события ухода строки из классов подписки (кандидат 6 из 10). Раньше без
  сессии `watch_leaving` их не отдавал (`acl_actor` — null), хотя `watch_read` такому подключению отдаёт журнал всех
  арендаторов. Теперь роль сеанса (суперпользователь, `BYPASSRLS`, член роли-владельца) видит все события ухода, с
  автором.
- Администратором и подключением в обход RLS база считает действующую роль сеанса, а не роль входа (находка
  автоматического ревью коммита). Внутри функции владельца `session_user` — роль входа, даже если поверх неё поставлена
  роль приложения (`SET ROLE` или параметр запуска `role`). Так бывает у пула с одной привилегированной ролью входа: там
  `connect()` видит роль приложения, а `admin_role()` с 1.0 видела суперпользователя. Поэтому любой пользователь
  арендатора на таком подключении получал права `letopis.*` (`verify`, `reset`, `letopis.projector` и другие), а
  подписка — события ухода чужих арендаторов. Новая функция владельца `session_role()` берёт роль `SET ROLE`, иначе роль
  входа; через неё работают `admin_role()` и `watch_leaving`.
- Новый источник агрегата проверяется и по тому, кто описал агрегат (кандидат 6 из 10, решение владельца). Раньше право
  `READ` проверялось только у того, кто заводит потомка источника (или переносит класс под него сменой `parent`). Тот,
  кто описал агрегат без права на строки будущего потомка, читал бы в истории цели вклад каждой из них. Теперь
  описавший тоже должен без условий читать все строки нового источника, иначе `acl_denied`; агрегат можно описать
  заново от того, кто их читает. Описавший — автор версии строки `Class` цели, с которой описание агрегата (своё или
  унаследованное) стало нынешним; журнал строк `Class` не стирается. Объём проверки — как при описании: у агрегата
  класса арендатора — классы арендатора, у агрегата класса System — классы System; класс арендатора под агрегатом System
  проверяет только заводящий.

### Fixed — хвост ревью безопасности доработок после 1.2.0
- `syncModels` отклоняет модели по кругу до записи: `invalid_class` называет круг (кандидат 4 из 10). Пример — агрегат
  над собственным потомком: потомок ждёт родителя, а цель ждёт источник агрегата. Раньше обход молча ставил потомка
  раньше предка, и база отвечала «предок … не найден». В два шага такой агрегат отклоняет уже база: потомок наследует
  агрегат над самим собой, и выходит «цикл агрегатов».

## [1.3.0] — 2026-10-28

letopis 1.3 — доработки после выпуска 1.2.0 (`docs/checkpoint-1.3.md`). Вошли три направления:
- хвост ревью безопасности №3, все 12 кандидатов, плюс находки автоматического ревью и ревью безопасности доработок;
- автоматический тест обновления схемы с 1.1.0 и 1.0.1;
- замер генерируемых колонок первой заливки.

Версия `1.3.0` (во время работы — `1.3.0-alpha.0`, не публиковалась). Схема 1.2.0 обновляется повторным `up()`:
ревизия движка прежняя (6), функции накатываются заново. Новое в API:
- опция проектора `lockTimeout`;
- события ухода строки из классов подписки (`op: 'delete'` в прежнем классе).

Поведение, которое стоит проверить при обновлении:
- агрегат над классом, которого ещё нет, отклоняется, поэтому источник описывают раньше цели — `syncModels` делает
  это сам;
- класс-источник не удаляется, пока его называет агрегат;
- класс с производными потомками правит только администратор.

### Added — тест обновления схемы
- `lib/test/upgrade.test.ts`. Схему ставит прежний пакет: 1.1.0 (новая dev-зависимость `letopis-11` =
  `npm:letopis@1.1.0`) или 1.0.1 (`letopis-1`). Данные в неё пишет прежний движок: правки, перенос по концу,
  удаление, каскад, `purge`, обрезка истории и креденшал пользователя вида `LOCK`. Затем вызывается `up()` текущей
  версии: для 1.1.0 простой, для 1.0.1 с `upgrade: true` и миграцией `0006`. Тест проверяет:
  - версии и хэши прежнего движка и `verify({ data: true })`;
  - совпадение каталога схемы с чистой установкой: функции с правами и текстом, колонки, индексы, ограничения,
    триггеры и политики;
  - строки-замки семейств и снятие строк `LOCK` чужих аккаунтов;
  - работу приложения, подписки и проектора по старым данным;
  - что повторный `up()` не меняет ни каталог, ни данные.

  Раньше обновление 1.1.0 → 1.2 было проверено только разовым прогоном.

### Security — хвост ревью безопасности №3
- Тексты отказов не называют невидимый класс (кандидат 6 из 10). Класс ссылающейся строки называется, только если
  актор её видит, иначе текст общий. Это касается трёх отказов:
  - каскад удаления без права DELETE (`acl_denied`);
  - снятие конца без права WRITE (`acl_denied`);
  - перевод ссылок при `reclass` и `rekey` на строку производного класса (`derived_class`).

  Класс выбирает новая функция владельца `visible_class(jsonb)`. Атака №47.
- Класс System и одноимённые классы арендаторов (кандидат 6 из 10). Раньше `class_has_history` и проверка «есть строки
  или потомки» при удалении класса System считали журнал, строки и потомков любого арендатора по имени. Поэтому
  арендатор с собственным классом `Invoice` и историей его строк не давал администратору создать или удалить System
  `Invoice`. Теперь строки, потомки и история арендатора со своим одноимённым классом не в счёт: так их резолвит
  `class_row`. Строки класса System у арендатора без своего класса по-прежнему мешают. Атака №48.
- Надгробие класса (кандидат 5 из 10). Класс, удалённый с историей строк, создаётся заново только с прежней
  политикой хранения `history` вместе с прежними `parent`, `alias` и `derivedBy`. Иначе `maintain()` прореживал бы его
  старые версии по другой политике.

  Алиасы предков в надгробии не записаны, поэтому дыра закрыта со стороны предка. Пока удалённые потомки класса
  хранят историю строк, класс не меняет алиас (`invalid_class`). Удалённый, он создаётся заново только с описанием из
  своего надгробия, даже без собственной истории. Удалённых потомков находит новая функция владельца
  `class_orphan_history(text, uuid)`. Атака №49.
- Производный класс через непроизводного предка (кандидат 5 из 10). Правка предка пересчитывает описание потомка
  (`class_evolve`): поля, ключ и `history`. Поэтому класс, у которого есть производные потомки, теперь тоже правит
  только администратор, с правом `letopis.projector`. Потомки учитываются своего арендатора, у класса System — всех.
  Иначе `acl_denied`. Атака №50.
- `family_conflicts` (кандидат 4 из 10). Конфликт смены `parent` (`tightening_conflict`) раньше называл роль невидимой
  ссылающейся строки. Теперь о ней в тексте нет ни роли, ни id. Видимые ссылающиеся строки идут первыми, затем по id:
  раньше бралась первая попавшаяся. Атака №51.
- Агрегат над ещё не созданным классом источника (`/security-review`, кандидат 5 из 10). Раньше `class_admit`
  проверял право READ описывающего агрегат только по уже существующим классам `of`. Пока класса не было, проверять
  было нечего. Когда источник потом заводил пользователь с полным READ, проверялись только его права, и описавший
  агрегат читал в истории цели вклад каждой строки источника.

  Теперь новый или изменённый агрегат, у которого нет ни класса `of`, ни его потомков, отклоняется
  (`invalid_class`, «класс-источник описывают раньше агрегата»). У класса арендатора они ищутся среди классов
  арендатора, у класса System — среди классов System. `syncModels` (`letopis sync`) теперь описывает класс-источник
  раньше цели, в каком бы порядке ни пришли модели. Атака №52, тест `sync`.

  Класс `of` проверяется только при описании агрегата. Поэтому класс-источник теперь не удаляется, пока его называет
  агрегат класса того же арендатора (`invalid_class`): иначе пустой класс удалили бы, а класс с этим именем завёл бы
  заново другой пользователь, например под другим `parent`. Это нашло автоматическое ревью коммита. Агрегаты
  классов System описывает системный администратор, он и так читает всё. Атака №53.
- Прерванная `rebuild({ tenant, chunked: true })` (кандидат 6 из 10). Раньше её продолжал только `run()` с
  `onExpired: 'rebuild'`. Без этой опции хвост бессрочно пропускал изменения арендатора с id выше последней пачки.

  Теперь начатую перестройку арендатора продвигает `run()` любого процесса. Запуск перестройки выбывших по ярусу
  по-прежнему только с `onExpired`. Если блокировку проектора держит другой процесс (`busy`), `run()` перестройку
  не трогает и чекпоинт не читает: иначе второй процесс ждал бы пачку первого. Тест `projector`.
- Нет `lock_timeout` у транзакций проектора (кандидат 6 из 10). Пачка всех арендаторов ждала блокировку строки,
  которую держит транзакция любого арендатора. Новая опция `ProjectorOptions.lockTimeout`: сколько ждать, по
  умолчанию 5000 мс, 0 — без предела. Её ставит `set local lock_timeout` в каждой транзакции проектора.

  На 55P03 пачка откатывается, курсор остаётся, арендатор не выбывает. `run()` не отклоняется, а считает проход
  пропущенным (`skipped`) и повторяет его; `rebuild({ tenant, chunked: true })` повторяет пачку. Держащая
  транзакция и так держит горизонт подписок, поэтому ждать имеет смысл только запись, зафиксированную раньше неё.
  Тест `projector`.
- `trimHistory` версий, которые проектор ещё не прочёл (кандидат 5 из 10). Первая оставшаяся версия пришла бы
  проектору с `before` = `null`, и свёртка прибавила бы её, не вычитая прежнюю. Теперь `trim_history` отказывает
  `projector_pending`, пока проектор источника не прочёл первую оставшуюся версию. Класс проверяется у обеих версий
  стыка, потому что строка могла уйти из семейства источников сменой класса.

  Проверку `purge` и обрезки делает общая функция владельца `projector_behind(uuid, text[], xid8, bigint)`.
  `rebuild({ tenant, chunked: true })` засчитывает завершённую перестройку, даже если последнюю пачку записал `run()`
  другого процесса. Тест `projector`.
- `as()` арендатора корня (кандидат 5 из 10). Фасад `db.as()` того же арендатора, что и корень, получал сам реестр
  корня. После `auth.switch()` корня он видел классы нового арендатора. Теперь у фасада свой реестр из кэша
  арендатора. Тест `impersonation`.
- Пустой реестр `as()` (кандидат 4 из 10). Если на первой загрузке контекст сессии уже ушёл из арендатора (сменился
  или кончился), пустой реестр кэшировался и не перечитывался. Теперь он не кэшируется: `as()` читает контекст
  заново, не больше трёх раз, затем отказывает `no_session`. Тест `impersonation`.
- Подписка и смена класса без смены id. Раньше `db.watch()` по классам не видел ухода строки из класса: версия
  пишется уже с новым классом. Теперь такой уход приходит событием удаления в прежнем классе (`op: 'delete'`, `row` —
  прежняя версия с `$deleted`, автор и время — версии смены класса). Событие приходит, даже если новый класс
  подписчику не виден, но только если прежнюю версию он видел.

  Уход находит новая функция владельца `watch_leaving`, выданная приложению. Окно у неё то же, что у `watch_read`, и
  ограничено полной пачкой, поэтому догонка с `'start'` не читает журнал заново на каждой пачке. Подписка сливает
  оба потока по `(tx, seq)`. Тесты `watch` (уход в видимый и в невидимый класс, уход в чужом арендаторе, вход в
  класс) и `roles`.

  Ревью безопасности доработок нашло ошибку в подписке, исправлена до выпуска. `watch_read` и `watch_leaving` идут
  одним оператором с общим снимком: двумя запросами с разными горизонтами курсор мог перескочить событие,
  зафиксированное между ними. Если новую версию подписчик не видит, надгробие приходит при любых классах подписки и
  без автора: иначе перебором классов он узнал бы новый класс.
- Обрезка истории проверяет курсор проектора по самой поздней по `(tx, seq)` версии у стыка: у более поздней версии
  бывает меньший xid.

### Changed
- Порядок описания агрегата: класс-источник — раньше цели (раньше источник можно было описать позже, и он
  сверялся при появлении). Классы с концом на ещё не созданный класс по-прежнему описываются, поэтому пара «цель —
  источник с концом на цель» описывается в порядке «источник, цель». Тесты `aggregate` и бенч `derived` описывают
  классы в этом порядке.

## [1.2.0] — 2026-10-28

letopis 1.2 по плану `reports/PLAN-LETOPIS-1.1.md` (редакция 5, этапы 4–6 и контрольная точка Б) и плану доработок
после точки Б: проекторы из журнала, агрегаты в базе, инструменты MCP; ревью безопасности №2 и №3. Версия `1.2.0` (во
время работы — `1.2.0-alpha.0`, не публиковалась). Схема 1.1.0 обновляется повторным `up()`: ревизия движка прежняя
(6), функции накатываются заново. Первый `up()` строит индекс журнала `log_class_tenant_at (class, tenant, at)` вместо
`log_class_at`, и пока индекс строится, запись в журнал ждёт: на большой установке постройте его заранее
(`create index concurrently`, README, «Обновление пакета и схемы»). Обновление схемы 1.1.0 с данными проверено разовым
прогоном (установка пакетом 1.1.0, `up()` 1.2, вход, чтение, запись, ужесточение, `purge` удалённого в 1.1,
`maintain()`, `verify({ data: true })`); в набор тестов оно не входит.

### Added — этап 4а (проекторы)
- `db.projector(имя, { from, into, version, handle, withBefore, onExpired, batch, pollMs })` — проектор из журнала
  (`lib/src/project.ts`): строит строки производных классов из изменений классов-источников. `run()` догоняет
  журнал и следует за ним до `stop()`, `run({ once: true })` только догоняет; `rebuild()` и `rebuild({ chunked: true })`
  перестраивают проекцию с текущего состояния; `status()` отдаёт состояние, версию, курсор и отставание; `close()`
  останавливает проектор и отписывает его от сигналов. Каждая пачка — одна транзакция: блокировка проектора,
  чекпоинт, изменения журнала, `handle(changes, out)`, запись результатов и сдвиг курсора. Каждое изменение
  применяется ровно один раз, писатель у проектора один. Только на администраторском подключении (иначе
  `admin_required`).
- Опция класса `derivedBy: 'имя-проектора'`: строки класса пишет только этот проектор. Опция наследуется, потомок её
  не меняет; концы производного класса — только `onDelete: 'cascade'` или `'unset'`; системный класс производным не
  бывает; концы других классов на производный класс не ведут. Опцию показывают реестр, `db.describe()` и
  `describeText()`.
- Функции базы `lib/sql/88-derived.sql` (только для роли владельца): `projector_state` (чекпоинт — строка `secret`
  вида `PROJECTOR`), `projector_advance` (сдвиг чекпоинта, только если курсор не изменился), `derived_split`,
  `derived_id`, `derived_apply` (запись результатов пачки: `upsert`, `inc`, `delete`), `derived_clear` (удаление
  строк проектора перед перестройкой).
- Код ошибки базы `LT021` `derived_class`: строку производного класса пишет, правит или удаляет не его проектор,
  либо конец ведёт на такую строку.
- Коды библиотеки `rebuild_required` (проекция построена другой версией проектора) и `projector_busy` (перестройку
  не начать: проектор сейчас работает в другом процессе).
- Зарезервированное имя корня `projector`; типы `Projector`, `ProjectorOptions`, `ProjectorChange`, `ProjectorOut`,
  `ProjectorRow`, `ProjectorReport`, `ProjectorStatus`.

### Changed — этап 4а
- Функции кредов (`auth_credentials`, `auth_revoke_credential`, `auth_set_flags`) не видят вид `PROJECTOR`, а
  `auth_kind_ok` не принимает его как вид кредов.
- `targets_bad` отличает производную цель: возвращает `!роль`, и триггеры записи, `check_links` и проверка базы в
  загрузчике отвечают `derived_class`, а не `target_not_found`.
- Загрузчик (`db.load()` и первая заливка) отклоняет строки производных классов и ссылки на их строки —
  `derived_class` в отчёте.
- `restore`, `reclass`, `rekey` и `rekeyClass` строк производного класса — `derived_class`.
- Ревью коммита: проектор работает с арендаторами, у которых каждый класс `into` помечен его `derivedBy`, и
  пропускает изменения остальных — одноимённый класс без пометки у другого арендатора больше не останавливает его для
  всех; класс System, который становится производным, сверяется со ссылками всех арендаторов; описание со ссылкой и
  пометка `derivedBy` идут под блокировками семейства и не проходят параллельно мимо друг друга; источники и
  результаты проектора — свои у каждого арендатора: имя класса одного арендатора не меняет набор источников другого.
- Правка `derivedBy` в описании класса — не безопасное изменение (`class_change_safe`): её проверяют как ужесточение.

### Tests — этап 4а
- `projector` (план 1.1, §7.5 №1–11 и гонка №19 §7.8): догонка 10 000 изменений, ровно один раз при обрыве
  посреди пачки, один писатель, долгая пишущая транзакция, транзакция на границе снимка перестройки, запрет записи
  в производные классы и ссылок на них, границы `out`, перестройка атомарная и пачками во время записи источника,
  `purge` источника служебным изменением, отставание старше яруса `all` (`cursor_expired`, `onExpired: 'rebuild'`,
  молчащий проектор не истекает), функции кредов; версия, имя, администраторское подключение, повторный `up()`;
  два процесса одного проектора при параллельной записи источника.
- `engine-attacks` №33–34 (план 1.1, §7.7): запись в производный класс и ссылка на него — `derived_class`, описание
  класса со ссылкой на производный отклонено; чекпоинт проектора через функции кредов — строк нет в ответах,
  изменить его нельзя.
- `scenario-salon`: матрица покрытия API исключает `projector` — его проверяет набор `projector`.
- `initial-load` 7.4 №5: загрузка стартует после вставки транзакции `early`, как `holdRow` в `write-races`. В CI
  загрузка иногда брала блокировку первой и проходила по пустой таблице без `not_empty`. `lt()` сообщает
  «ожидалась ошибка X, а операция прошла», если операция не бросила, вместо `TypeError` на `null`.

### Added — этап 4б (агрегаты в базе)
- Опция класса `aggregate: { поле: { sum: 'поле' | count: true, of: 'Класс', via: 'роль', where?: JSON Schema } }`:
  поле держит сама база — сумма поля или число живых строк класса-источника (с потомками) того же арендатора, чей
  одиночный конец `via` ведёт на строку и чьи данные проходят `where`. Строка System в агрегат не входит. Опция
  наследуется, потомок заменяет её целиком; её показывают реестр (`ClassInfo.aggregate`), `db.describe()` и
  `describeText()`; в `letopis/model` — `ClassDef.aggregate` и тип `AggregateDef`, экспорт типа `AggregateInfo`.
- Триггеры `entity_total_ai`, `entity_total_au`, `entity_total_ad` (`lib/sql/88-derived.sql`): после оператора, с
  переходными таблицами, без условия `WHEN` — срабатывают и для владельца (каскад удаления, `restore`, `reclass`,
  `rekey`, удаление аккаунта, загрузчик), `enable always`. Вклады строк оператора складываются по цели, цели
  блокируются в порядке id, итог проверяет описание класса цели (`minimum: 0` → `invalid_data`), версия цели —
  `sys_update` с автором и причиной операции. Новая цель оператора (вставка, `restore`, смена класса) считается
  целиком из живых источников в ту же версию. Перенос строки (`move_row`) копит вклады до своего конца и применяет их
  одним итогом — промежуточная сумма не выходит за правило класса.
- Проверки описания агрегата (`invalid_class`): поле есть в схеме, числовое и не в ключе; ровно одно из `sum` и
  `count`; конец `via` источника одиночный и принимает класс цели; поле `sum` — число; нет цикла агрегатов; цель и
  источник не системные и не производные; агрегат арендатора не считает классы System. Источник, описанный после
  цели, сверяется при появлении; его класс получает метку `resolved.aggregatedBy`.
- `db.rebuildAggregates(класс)` — ремонт: поле класса и его потомков во всех арендаторах заново из живых источников
  под исключительными блокировками, версия только у исправленных; возвращает их число. Только администраторское
  подключение (иначе `admin_required`); функция владельца `rebuild_aggregates`. Зарезервированное имя корня
  `rebuildAggregates`.
- `verify({ data: true })` сообщает расхождения агрегатов: `{ id, class, field, stored, expected, problem }`.
- Код ошибки базы `LT022` `aggregate_field`: приложение передало или изменило агрегатное поле.

### Changed — этап 4б
- Агрегатное поле пишет только база: `trg_entity_bi` отклоняет переданное значение и ставит 0 до умолчаний и
  проверки, `trg_entity_bu` отклоняет изменённое, а при замене данных целиком без поля возвращает прежнее значение;
  `reclass()` и `rekey()` отклоняют его в данных. Библиотека отвечает `aggregate_field` до отправки (`create`,
  `upsert`, `update`, `reclass`, `rekey`), а `upsert` заменяет данные без агрегатных полей
  (`excluded.data - поля`).
- Добавить или изменить агрегат — ужесточение (`class_change_safe`): исключительные блокировки семейства цели и
  семейств источников, пересчёт поля у всех целей (`class_evolve`), метки источников заново (`agg_mark`).
- Загрузчик ставит агрегатные поля в 0 (поле посчитает триггер), при `existing: 'update'` сохраняет прежние значения
  (`agg_keep`) и пишет журнал пачки раньше строк: новая цель получает итог в ту же версию. Первая заливка считает
  поле функцией `agg_fill` — одним оператором на агрегат до перестройки индексов, в ту же версию в `entity` и `log`.
- `restore()` и `sys_update` со сменой класса пишут в журнал строку таблицы, а не `returning`: агрегатные поля
  досчитаны триггером; `sys_create` пишет журнал раньше строки. `reset({ level: 'tenant' })` агрегаты не
  пересчитывает: строки арендатора уходят вместе с целями.
- Ревью коммита этапа 4б: агрегат считают функции владельца по всем строкам источника, без прав чтения, и описание с
  `where` выдавало суммы и счётчики по строкам, которые автору не видны. Теперь строки попадают в агрегат только с
  ведома того, кто читает их все. Описать или изменить агрегат может только тот, у кого право READ без условий на все
  строки каждого класса-источника (класс `of` и его потомки) — и свой агрегат, и унаследованный (новый потомок цели,
  смена `parent`); неизменённый агрегат при правке описания не проверяется. Сделать класс источником (новый класс, смена `parent`, источник после цели) можно только с таким правом
  на этот класс и его потомков — до правки, по прежним предкам, и после. Иначе `acl_denied` (`class_admit`, а для
  нового класса и новых предков — `agg_source_admit` в триггерах после оператора и в `class_evolve`). Агрегат класса
  арендатора считает только классы своего арендатора — везде одинаково (`agg_prepare`, `agg_classes`, `agg_compute`,
  `agg_apply`, `agg_fill`, `agg_cycle`): класс System с именем `of` его источником не бывает. Поэтому такой агрегат
  больше не останавливает установку и правку классов System (`agg_source` его пропускает, а не отвечает
  `invalid_class`), не расходится с `verify` и `rebuildAggregates` и не мешает арендатору править цель.

### Tests — этап 4б
- `aggregate` (план 1.1, §7.5 №12–16, №18–20 и гонка №18 §7.8): описание агрегата в реестре и его проверки;
  20 соединений пишут операции одного кошелька; `insert`, `update` и `delete` сырым SQL; каскад, `reclass` (с
  переносом id и без), `restore` операции, загрузчик, удаление аккаунта; `restore` кошелька после удаления части
  операций, `rekey` и `reclass` кошелька — одна версия без поправок; агрегат добавлен под параллельной записью;
  смена описания и параллельные операции; `aggregate_field`; порча владельцем, `verify` и `rebuildAggregates`;
  строка System.
- `initial-load` 7.4 №10: первая заливка в схему с агрегатом — итог равен сумме загруженных операций, одна версия,
  журнал совпадает со строкой, `verify` чист.
- `roles` №4 и №7: триггерные функции агрегатов приложению не выданы; триггеры `entity_total_*` — `enable always`
  без условия `WHEN`. `engine-attacks` №19 включает их обратно вместе с остальными. `scenario-salon`: матрица
  покрытия исключает `rebuildAggregates` — его проверяет набор `aggregate`.

### Added — этап 5 (MCP)
- Подпуть `letopis/mcp`: `createMcpServer(db, { write, maxRows, maxBytes })` (`lib/src/mcp.ts`) — сервер MCP для
  одного пользователя letopis. Инструменты: `letopis_model` (модель: классы, поля, `anyOf`/`oneOf`, концы, ключи,
  алиасы, метаданные; с `class` — один класс), `letopis_query` (чтение JSON-цепочкой: старт `class` и `filter`, `id`
  или `ids`, `steps` по ролям и классам, `asOf`, `withDeleted`, `sort`, `limit`, `cursor`; терминалы `rows`, `first`,
  `ids`, `count`, `sum`, `avg`, `min`, `max`, `countBy`), `letopis_history` (`versions`, `diff`, `blame`) и при
  `write: true` — `letopis_write` (`create`, `update`, `upsert`, `delete`). Цепочка собирается вызовами API, без
  `eval` и без SQL; операторы фильтра JSON (`$ne`, `$gt`, `$gte`, `$lt`, `$lte`, `$between`, `$in`, `$like`, `$ilike`,
  `$starts`, `$ends`, `$has`, `$hasAny`, `$hasAll`, `$exists`, `$isNull`, `$not`, `$or`) — фабрики `ops.ts`.
- Ответ — `structuredContent` и его текстовый дубль: не больше `maxRows` строк (100) и `maxBytes` байт (50 000),
  дальше — свой курсор `cursor` (сортировка и значение последней строки; без `sort` — по `id`). Всё, что пришло из
  базы, в тексте — внутри `<untrusted-data-…>` со случайным суффиксом и пояснением; описания инструментов и
  `instructions` — постоянный текст пакета, `meta` классов — только в результатах. Неизвестный класс, роль, параметр,
  оператор — `isError` с подсказкой похожих имён (расстояние Левенштейна по классам, алиасам и ролям реестра).
- Запись через MCP: `update` — только с `rev`; `delete` без `confirm` — превью и код операции, с `confirm` —
  подтверждение человека через elicitation (ревизия 2025 — запрос клиенту, 2026-07-28 — `input_required` с
  подписанным `requestState`), привязанное к хэшу операции; превью и удаление — одной транзакцией. Причина каждой
  записи — `mcp: letopis_write`.
- Команда `letopis mcp` (stdio): `--dsn`, `--schema`, `--token` или `LETOPIS_DSN`, `LETOPIS_SCHEMA`, `LETOPIS_TOKEN`;
  `--write`; только токен сессии пользователя. Сервер — `serveStdio` SDK: ревизию протокола выбирает клиент.
- Необязательная peer-зависимость `@modelcontextprotocol/server` ^2.4.0 (dev — вместе с `@modelcontextprotocol/client`
  для тестов): основная точка входа и CLI её не загружают, `letopis/mcp` грузит её динамическим `import()`; нет
  пакета — ошибка с командой установки.
- Коды библиотеки: `user_session_required` — `createMcpServer` без сессии пользователя или от корня сервиса без
  `as()`, `letopis mcp` с ключом сервиса или без токена; `confirmation_required` — удаление через MCP без подтверждения
  человека.

### Changed — этап 5
- `createMcpServer` отклоняет подключение в обход RLS (`bypass_rls`): признак — внутренний модуль `lib/src/internal.ts`
  (фасад → свойства подключения; `makeDb` регистрирует каждый фасад, в `exports` модуля нет), а не слова вызывающего;
  корень сервиса без `as()` и подключение без сессии — по `ctx()` базы (`user_session_required`); фасад `db.begin()` —
  `invalid_query`.
- CLI: строгий `parseArgs` принимает `--write`; `letopis mcp` подставляет `LETOPIS_*` до проверки `--dsn` и
  `--schema`, отклоняет `--api-key` (код 2), загружает `mcp.js` и SDK лениво и держит процесс до закрытия stdin.
  В stdout — только протокол.
- Отступление от плана: имена SDK 2.4.0 сверены по типам — `McpServer`, `fromJsonSchema`, `InMemoryTransport`,
  `createMcpHandler`, `serveStdio` (`@modelcontextprotocol/server/stdio`), `inputRequired`/`inputResponse`. В ревизии
  2026-07-28 подтверждение идёт ответом `input_required` (запрос клиенту `elicitInput` там отключён), поэтому сервер
  поддерживает оба пути. Обработчик HTTP в ревизии 2025 без состояния возможностей клиента не знает — удаление по нему
  отклоняется (`confirmation_required`).

### Tests — этап 5
- `mcp` (план 1.1, §7.6 №1–12): модель и `meta` только в результатах; права — пользователь арендатора A не видит
  строк и классов B; JSON-цепочка — шаги по ролям и классам, операторы, неизвестный класс, роль, параметр и оператор,
  зарезервированные имена — `isError` с подсказкой в обёртке; 1000 строк — 100 и курсор, обход всех страниц,
  сортировка по полю данных, предел байт; строка с текстом-инструкцией и поддельной меткой — внутри обёртки, суффикс
  меняется; без `write` инструмента записи нет; `update` без `rev` — отказ, чужая версия — `conflict`; удаление —
  превью, подтверждение человека в ревизиях 2025 и 2026-07-28, отказ человека, код операции от агента, клиент без
  elicitation; причина в `blame`, `versions`, `diff`; учётные данные — `letopis mcp --api-key` и с токеном сервиса,
  подключение в обход RLS, корень сервиса, подключение без сессии, `db.begin()`, `svc.as(пользователь)`; схемы
  инструментов; `index.ts` и `cli.ts` не тянут `mcp.ts` и SDK статически. Дополнительно: `letopis mcp` по stdio
  (клиент SDK запускает команду, `LETOPIS_*`, `--write`) и обработчик HTTP `createMcpHandler` (ревизии 2025 и
  2026-07-28, удаление с подтверждением через новый экземпляр сервера на запрос).
- `engine-attacks` №35 (§7.7): агент через MCP пишет без `write` и удаляет без подтверждения человека — отказ, строка
  цела.
- `docs`: сценарий `mcp` README (обе версии) — обработчик HTTP из примера, клиент SDK через `fetch` приложения;
  `letopis/mcp` в примерах — исходники пакета.

### Changed — этап 6
- Документация — по проверке понятности (§7.9): агент, видевший только README, решил все пять задач, но угадывал
  форму ответов. README (обе версии): `diff` и `blame` — пример ответа, форма `from`, `to`, `changes` и `fields`
  (`path` — массив сегментов, листья по порядку пути, пустые `agent`, `reason`, `before`, `after` опускаются), типы
  `DiffResult`, `DiffChange`, `BlameResult`, `BlameField` — и в «Экспортах пакета»; сигналы — канал с полным именем
  схемы (`LISTEN "v2.shop"`), нагрузка по режимам, служебные `session:<16 hex>`, `session:*` и `*`; проекторы — когда
  `before` равен `null` и когда его нет вовсе, значения `status().state`; MCP — `structuredContent` по терминалам
  `letopis_query`, отказ (`isError`, `structuredContent.error`), `sort: { field, dir }`, вызов `letopis_write` без
  `write` — ошибка протокола SDK, проверка обработчика HTTP клиентом SDK без сети (как в тесте `docs`). Шпаргалка
  (обе версии) — то же коротко.
- Сверка документации с кодом 1.2 (план 1.1, §5, этап 6, п. 1 и 5). README (обе версии): во введении — производные
  данные, MCP и `diff`/`blame`, в требованиях — необязательная peer-зависимость `@modelcontextprotocol/server`; `secret`
  хранит и чекпоинты проекторов; администраторское подключение нужно и проекторам, и `rebuildAggregates`; ревизия
  движка — 6, а не 5. Новые рецепты: «Баланс агрегатом» (§8) — операция без `inc`, корректировка операцией на разницу
  под `forUpdate()`; «Дневная выручка» (§12) — проектор со свёрткой по дню из данных продажи и таблица «агрегат или
  проектор». `describe()` отдаёт `derivedBy` и `aggregate`. MCP: ответы `letopis_model` (краткая модель с
  `brief: true`, если полная больше `maxBytes`), `letopis_history` и `letopis_write`, концы записи `links`, предел
  `maxBytes` — по JSON строк (строка больше предела приходит на странице одна), отказ фасаду `db.begin()`
  (`invalid_query`), код выхода 2 у `letopis mcp` без токена и с `--api-key`. «Справочник API»:
  типы проекторов, `AggregateInfo` и `AggregateDef`, опции `createMcpServer` с умолчаниями и пределами, флаги и
  переменные `letopis mcp`, число исправленных строк у `rebuildAggregates`, подраздел «Проектор» (опции, методы,
  `ProjectorReport`, `ProjectorStatus`, `ProjectorFailure`, `ProjectorChange`, `ProjectorOut`). «Ошибки»:
  `admin_required` — и у `rebuildAggregates`, `user_session_required` — и без токена, `derived_class` — и у проектора
  без участников. «Ограничения», «Проекторы»: только администраторское подключение и журнал всех арендаторов в обход
  RLS, участник без опции `tenants` — любой арендатор с пометкой `derivedBy`, производные строки пишет только проектор,
  ревизия движка. Сверка нашла и расхождение кода с README: источник с `history: false` проектор принимал молча —
  исправлено (раздел «Security», Н1, продолжение). Шпаргалка (обе версии): `derivedBy` и `aggregate` в полной форме
  `hub()`, свёртка дневного итога, право на описание агрегата, `LETOPIS_*`, `maxRows` и `maxBytes`, администраторское
  подключение у проектора и `rebuildAggregates` (грабли №8).
- Замеры этапа 6 (план 1.1, §5, этап 6, п. 2): новый `lib/bench/derived.bench.mjs` — цена агрегата при записи (один
  писатель, 20 писателей одного и разных кошельков, сырой SQL), догонка проектора на 100 тыс. изменений, перестройка
  атомарная и пачками, задержка подписки во время перестройки, цена триггеров агрегатов у классов без агрегатов;
  повтор `lib/bench/vs-101.bench.mjs` (четыре прогона — `lib/bench/results/vs-101-1.2.md`). Итог и выводы —
  `docs/checkpoint-1.2.md`. По замерам README (обе версии): §17 — числа 1.2; горячий счётчик — около 150–190 операций
  в секунду на объект, а не «тысячи записей» (§5, «Рецепт: баланс агрегатом», «Ограничения»); §12 — скорость
  проектора задаёт число правок строк, а не изменений (свёртку `inc` в `out` добавила точка Б); в таблице «агрегат или
  проектор» проектор применяет изменения пачками; «Ограничения» — цена атомарной перестройки
  и очередь фиксаций с `NOTIFY` у писателей сырым SQL; §2 «Сигналы» — `db.sql` и `db.transaction()` шлют сигналы
  отложенно, как другие транзакции библиотеки. Шпаргалка (обе версии) — горячий счётчик.

### Security — ревью безопасности №2
- Н1 (проекторы, отказ в обслуживании между арендаторами). Участником проектора становится любой арендатор, который
  пометит свои классы его `derivedBy`, а пачка всех арендаторов была одной транзакцией и одним `derived_apply`: ошибка
  данных одного (например, `DayTotal` с `maximum: 0`) откатывала пачку, курсор стоял, `rebuild()` падал, перестройка
  пачками успевала стереть производные строки всех и оставалась в `rebuilding`, а `status()` молчал. Теперь
  (`lib/src/project.ts`: `apply`, `atomic`, `chunked`) пачка делится по арендаторам: `handle` получает изменения одного
  арендатора, запись его результатов идёт под точкой сохранения. Ошибка данных арендатора — отказ базы при записи его
  результатов (коды letopis, неверные значения, пределы размера) или отказ `out` по его строке или приращению —
  откатывает только его группу: арендатор выбывает — `meta.failed[арендатор] = { cursor, code, message }` пишется в
  чекпоинт в той же транзакции — и пропускается до `rebuild({ tenant: id })`, а остальные записываются. `status()`
  отдаёт `failed`. Производные строки выбывшего больше не меняются: выбывший в `run()` сохраняет их на момент до
  пачки с ошибкой, а выбывший посреди перестройки остаётся без них (частично построенные удаляются). Новая опция
  `rebuild({ tenant })` перестраивает одного арендатора одной транзакцией: удаляет его производные строки, строит их из
  его текущих строк источников и снимает отметку; снимок перестройки встаёт в чекпоинт (`meta.resync`), и хвост
  журнала не применяет учтённые изменения второй раз. Полная перестройка начинает всех участников заново. Текст ошибки
  `derived_apply` называет проектор, арендатора и id строки, а `fromDbError` сохраняет у `ValidationError` текст базы
  целиком. Опция `tenants` в `ProjectorOptions` — явный список участников. Исключение `handle`, нарушение границ `out`
  и сбой окружения (взаимная блокировка, отмена запроса, обрыв связи) по-прежнему откатывают пачку целиком: это не
  данные арендатора, и выводить его из проекции не за что. Тип `ProjectorFailure`.
- Н1, продолжение: ярус журнала и журнал источников — по арендатору. Тем же путём арендатор останавливал проектор
  описанием своих классов: предел `cursor_expired` был общим — самый короткий ярус `all` политики хранения источников
  всех участников, и ярус в одну секунду у классов одного арендатора ронял `run()` для всех (а при
  `onExpired: 'rebuild'` зацикливал полные перестройки). Теперь ярус — по арендатору (`resolve`, `step`): курсор старше
  яруса у всех участников — `cursor_expired`, как прежде; у части — выбывают они с кодом `cursor_expired`, а с
  `onExpired: 'rebuild'` перестраиваются сами, каждый своей транзакцией (`rebuild({ tenant })`). Источник без журнала
  (`history: false`) проектор принимал молча: изменений такого класса он не видит, и проекция арендатора расходилась с
  данными. Теперь такой арендатор выбывает с кодом `invalid_class` (и при перестройке, атомарной и пачками), его
  производных строк нет, а `rebuild({ tenant })` отказывает, пока журнал класса не включат.
- Н2 (известна с 1.0). Право WRITE на `Class` позволяло сменить у класса `parent` или `alias`, и его строки попадали
  под правила READ, WRITE и DELETE нового предка или алиаса: план прав берёт для класса имена предков и их алиасы.
  Теперь `class_admit` при правке, которая меняет `resolved.ancestors`, `alias` или `resolved.derivedBy`, зовёт функцию
  владельца `class_acl_admit` (`lib/sql/60-write.sql`, по образцу `agg_source_admit`): для самого класса и каждого его
  потомка своего арендатора `acl_check_data` по READ, WRITE и DELETE должна разрешать без условий, иначе `acl_denied`;
  потомки класса System у арендаторов пропускаются, как у агрегатов. Проверка идёт после проверок агрегатов. Алиас не
  совпадает с именем другого класса (в том числе `Class` и системных) и с чужим алиасом арендатора и System —
  `invalid_class`, и у нового класса тоже. И наоборот: имя класса не совпадает с чужим алиасом арендатора и System
  (автоматическое ревью коммита `6c66d02`): иначе правило, написанное для нового класса, действовало бы и на строки
  класса с этим алиасом. `class_acl_admit` — не `security definer`: приложению она не выдана, словарь
  негативных тестов `roles` №4 не изменился.
- О1. Чекпоинт проектора искался по виду `PROJECTOR` и имени, без аккаунта. Теперь `projector_state`,
  `projector_advance` и `status()` берут только строку System. Накат помечает удалёнными строки `PROJECTOR` других
  аккаунтов (идемпотентно), а `projector_state`, не найдя своей строки, так же помечает чужую с тем же именем: иначе
  уникальный индекс `secret_kind_ident` не дал бы записать свою.
- О2. `derived_clear` удалял строки всех классов с пометкой проектора во всех арендаторах. Теперь
  `derived_clear(имя, арендаторы[], классы[])` удаляет только пары «арендатор, класс», которые передаёт проектор
  (участники и их семейства `into`), и только у классов с его пометкой; прежняя `derived_clear(text)` удаляется при
  накате.
- О7 (MCP). Окно подтверждения удаления показывало алиас класса так, как его прислал агент, — текст арендатора. Теперь
  в окне каноническое имя класса (`registry.resolve(cls).name`) и id целей (первые 10, дальше «и ещё K»); алиас и
  `meta` в текст не попадают.
- О8 (MCP). `countBy` и `versions` читали всё и обрезали в памяти. Теперь предел — в самом запросе: `countBy` читает
  самые частые `maxRows` + 1 групп, `versions` — последние `maxRows` + 1 версий. Для этого в цепочке `limit()` и
  `offset()` перед `countBy()` относятся к группам (по убыванию числа), а `versions()` учитывает `sort()`
  (`sort('at', 'desc').limit(n).versions()` — n последних версий). Ответ `countBy` — без `groups`, ответ `versions` —
  без `total`. Шагов `steps` — не больше 16, условий `$or` в одном фильтре — не больше 64, иначе `invalid_query`.
  README советует `statement_timeout` для роли базы сервера MCP: время запроса пределы не ограничивают.
- Смысл `before` у проектора. У первой версии нового id после `reclass` и `rekey` `before` была последняя версия
  прежнего id, а у надгробия прежнего id — тоже она: свёртка вычитала её дважды (пример README §12 после `rekey` давал
  0 вместо 10). Теперь `before` — всегда прошлая версия того же id (`fillBefore`): у первой версии нового id — `null`,
  прежние данные вычитает надгробие прежнего id.
- Документация: README (обе версии) — §12 «Проекторы»: `failed` в `status()`, `rebuild({ tenant })`, опция `tenants`,
  смысл `before`, обработка ошибки `run()` в примере (`catch`, а не `void`); §10 «Права» — смена `parent`, `alias` и
  `derivedBy`; «Агенты и MCP» — форма ответа `countBy`, пределы шагов и `$or`, окно подтверждения; «Агрегаты» и
  «Версии» — `limit()` у `countBy()` и `sort()` у `versions()`; §15 «Цепочка» — терминалы `diff()` и `blame()`.
  Шпаргалка (обе версии) — то же коротко.

### Tests — ревью безопасности №2
- `projector`: арендатор x с `DayTotal` (`derivedBy: 'daily'`, у `total` — `maximum: 0`) и строки `Sale` у x и t —
  `run({ once: true })` проходит, итог t записан, `status().failed` содержит x с `invalid_data` и текстом с арендатором
  и id строки (и арендатора y, чью сумму-строку отклонил `out.inc`); `rebuild()` и `rebuild({ chunked: true })` дают
  верные итоги остальных; пока описание не исправлено, `rebuild({ tenant })` отклоняется; после снятия ограничения
  `rebuild({ tenant: x.id })` восстанавливает x, а хвост журнала применяет его изменения ровно один раз; опция `tenants`
  отсекает x — его изменения и строки, не участник — `tenant_denied`. Арендатор z, выбывший посреди перестройки
  (`batch: 1`: первая строка источника проходит, вторая — нет), после `rebuild()` и `rebuild({ chunked: true })`
  остаётся без производных строк, а не с их частью. Ярус `all` источника одного арендатора (1 день) при курсоре
  старше трёх дней — выбывает только он (`cursor_expired`), изменения остальных применены; `rebuild({ tenant })`
  возвращает его, `onExpired: 'rebuild'` перестраивает его сам; ярус истёк у всех — `cursor_expired`, как прежде.
  Источник с `history: false` — арендатор выбывает с `invalid_class` (и при перестройке, атомарной и пачками),
  `rebuild({ tenant })` отказывает до включения журнала, после — возвращает его. Подложенная строка `PROJECTOR`
  другого аккаунта не мешает проектору, накат её удаляет. Перестройка не трогает класс с пометкой вне семейства
  `into`. `rekey` строки источника — итог свёртки верный, `before` первой версии нового id — `null`.
- `acl`: участник с одним правом WRITE на `Class` меняет у класса `alias`, затем `parent` — оба раза `acl_denied`,
  `rev` строки `Class` не меняется; условного права READ и READ без WRITE и DELETE мало, запрет DELETE на потомка —
  отказ; с правами без условий — проходит; алиас, совпадающий с именем класса, системным именем или чужим алиасом, —
  `invalid_class`, у нового класса тоже. Подкласс класса System, чьи строки закрывает запрет System весом 1000, не
  снять с наследования (`parent` убран, поля скопированы) — `acl_denied`, случай (г) ревью. Новый класс с именем,
  совпадающим с алиасом класса арендатора или System, — `invalid_class`.
- `engine-attacks` №36: то же сырым SQL — `alias`, `parent` и `derivedBy` без прав на строки, алиас — имя класса.
- `mcp`: окно подтверждения удаления по алиасу — имя `Task`, первые 10 id и «и ещё 2», без алиаса и `meta`;
  `countBy` по 1000 группам и `versions` по 150 версиям читают из базы не больше 101 строки (`onQuery`); 17 шагов и
  65 условий `$or` — `invalid_query`, 16 и 64 — можно.
- `aggregate`: правка описания без изменения агрегата — `meta` вместо `alias` (смена алиаса теперь требует прав на
  строки класса); перенос `Secret` под `Sale` — ещё и с правами WRITE и DELETE на его строки.

### Changed — точка Б (решения владельца)
- Перестройка проектора в автоматических путях — пачками: первый `run()` новой проекции и `onExpired: 'rebuild'`
  перестраивают пачками, и горизонт подписок кластера стоит не дольше пачки; `rebuild()` без опций остаётся
  атомарным (`lib/src/project.ts`: `run`, `rebuildNow`, `chunked`). Второй процесс того же проектора во время такой
  перестройки не падает с `projector_busy`: занятую блокировку он пережидает, а начатую другим процессом перестройку
  продолжает, а не начинает заново. Перестройка одного арендатора по `onExpired: 'rebuild'` по-прежнему идёт одной
  транзакцией.
- Свёртка `out.inc` (предложение по замерам этапа 6): приращения строки, заданной одними полями ключа или одним `$id`,
  `out` складывает до отправки в базу, пока между ними нет `upsert`, `delete` или `get`, — одна правка строки за пачку
  (`Out`, `Projector.foldKey`; поля ключа классов `into` проектор берёт из их описаний). Правило класса проверяется над
  итогом приращений строки в пачке, а не над каждым промежуточным значением; строку с другими полями `inc` не
  складывает. Повтор серий 2 и 3 бенча (`BENCH_SERIES=2,3` — новый выбор серий, итог —
  `lib/bench/results/derived-23.md`): handle с `out.inc` на каждое изменение догоняет 6 076 и 33 395 изменений в
  секунду (`batch` 500 и 2000) вместо 992 и 1 203, атомарная перестройка 75 тыс. строк — 13,3–13,5 с вместо 101 с,
  перестройка пачками — 13,0–13,2 с вместо 58–63 с.
- О5 ревью безопасности №2 — отказывать по умолчанию: `letopis_write` не пишет, не правит и не удаляет строки классов
  прав — `rule`, `Resource`, `member`, `Account`, `Class` и их потомков (`acl_denied`), а `createMcpServer` отклоняет
  сессию в арендаторе System (`user_session_required`): так работает системный администратор, и его роль `admin`
  действует только там. Разрешают это только новые опции `McpOptions` — `allowAclWrite` и `allowSystemAdmin`; у
  `letopis mcp` таких флагов нет. Об отказе говорят описание `letopis_write` и `instructions` сервера.
- Документация: README и шпаргалка (обе версии) — §12 (перестройка `run()` пачками, свёртка `inc`, рецепт), «Агенты и
  MCP», «Справочник API», «Ошибки», «Ограничения», §17; `docs/checkpoint-1.2.md` — решения владельца и повтор замера;
  `reports/PLAN-LETOPIS-1.1.md` — решения точки Б в шапке.

### Tests — точка Б
- `projector`: три приращения строки в пачке — одна правка (`created` 1, `updated` 0); −5 и +5 по новой строке с
  `minimum: 0` — итог 0, а не выбывание; `delete` и `get` свёртку сбрасывают; строка с полем вне ключа не складывается,
  и порядок правок сохраняется. Первый `run()` новой проекции снаружи виден как `rebuilding`; два процесса одного
  проектора на новой проекции (`batch: 1`) — ни один `run()` не падает, перестройка одна, итог верный.
- `mcp`: `create` классов `rule`, `Resource`, `member`, `Account`, `Class`, правка и удаление правила — `acl_denied`, об
  этом говорит описание `letopis_write`; с `allowAclWrite` — превью удаления правила; сессия системного
  администратора — `user_session_required`, с `allowSystemAdmin` — сервер работает; `letopis mcp` с её токеном — код 1;
  неверный тип опций — `invalid_data`.
- `engine-attacks` №37: агент через MCP выдаёт постороннему членство с ролью `admin`, правило, ресурс и класс —
  `acl_denied`, строк классов прав не прибавилось; сессия системного администратора — отказ.
- Без исправлений все новые тесты падают: каждое исправление отключалось по отдельности.

### Security — доработки после точки Б
- Производный класс — только у администратора (`/security-review` после точки Б). Пользователь арендатора с правом
  WRITE на `Class` (по умолчанию — любой) заводил класс с `derivedBy` проектора, проектор без `tenants` брал его
  арендатора в участники и писал туда итоги по всем строкам источников, в том числе по тем, которые пользователю читать
  запрещено. Теперь `class_admit` (`lib/sql/60-write.sql`) пропускает вставку и правку строки `Class` производного
  класса — свой `derivedBy` или унаследованный, до правки или после — и `trg_entity_ad` её удаление только с правом
  `letopis.projector` (`letopis_allowed`): оно есть у администраторской роли подключения и по правилам System —
  у системного администратора по маске `letopis.*`; иначе `acl_denied`. Правила сида не меняются. Производные классы
  синхронизирует администраторское подключение с сессией арендатора; `letopis sync` принимает такое подключение
  (`allowBypassRls`, как `load`, `verify` и `maintain`). README и шпаргалка: кто заводит производные классы, рецепт
  дневной выручки, «Ограничения» — итоги производного класса видит каждый, кому правила дают на него READ, а с
  `history: true` его журнал показывает изменение каждой пачки.
- `rekeyClass` предка не переносит строки производного потомка (укрепление из ревью №2). Производный потомок
  непроизводного предка наследует его ключ, а `rekey_class` (`lib/sql/90-time.sql`) проверял `derivedBy` только у
  самого класса и переносил строки потомка на новые id мимо проектора. Теперь класс с производным потомком —
  `derived_class`.
- MCP: `structuredContent` с пояснением (укрепление из ревью №2). Данные базы в текстовом дубле стоят внутри
  `<untrusted-data-…>`, а `structuredContent` повторял их без пояснения — клиент, который отдаёт модели его, обходил
  смягчение. Теперь `structuredContent` — `{ notice, data }` у ответа и `{ notice, error }` у отказа (`ok` и
  `failure` в `lib/src/mcp.ts`): данные базы — только в `data` и `error`, `notice` — постоянный текст пакета. Прежние
  формы ответов — внутри `data`. README и шпаргалка (обе версии): «Агенты и MCP», «Ограничения».
- Удаление и пересоздание класса (остаток Н2 ревью №2). Пустой класс можно было удалить и создать заново с другим
  `parent` или `alias`: история его удалённых строк осталась в журнале, а правила прав находят строки по именам
  класса, предков и алиасов — старые версии попадали под правила новых имён. Теперь `trg_entity_ad` не удаляет класс,
  пока в журнале есть версии его строк (кроме записей `purge`, `trim`, `reset`; у класса System — у любого арендатора),
  — `invalid_class`, историю удалённых строк сначала стирает `purge()`; а `trg_entity_bi` создаёт заново класс,
  удалённый с историей раньше (надгробие строки `Class` хранит прежнее описание), только с прежними
  `resolved.ancestors`, `alias` и `resolved.derivedBy` — иначе `invalid_class`. Если у истории строк нет надгробия
  своего класса (строки класса System, удалённого в 1.1, у арендатора), класс с этим именем не создаётся вовсе, пока
  историю не сотрёт `purge()` (автоматическое ревью коммита). Функция владельца `class_has_history`.
- Ужесточение класса — не оракул по невидимым строкам (ревью №2, вне его области: было до 1.2). Пробное ужесточение
  (`maximum`, `enum`, `pattern` и т. п.) отвечало `tightening_conflict` с числом невидимых актору строк, которые ему не
  соответствуют (`others`), и двоичным поиском узнавались значения чужих строк. Теперь ужесточение (`class_evolve`) и
  смена ключа (`rekey_class`) до проверки строк требуют права READ без условий на все строки класса и его потомков
  своего арендатора (`class_rows_admit`, функция владельца; через неё теперь и `class_acl_admit`), иначе `acl_denied`
  без деталей. Описание агрегата — тоже ужесточение цели. Число строк других арендаторов при ужесточении класса System
  системным администратором остаётся: это уровень установки. В тексте `problem` id ссылающейся строки — только видимой.
- Кэш реестра `db.as()` (ревью №2, вне его области: было до 1.2). Реестр арендатора, общий для всех `db.as()`,
  перечитывался под контекстом первого вызвавшего: если тот выбыл из арендатора или его сессия кончилась, ошибка
  перечитывания опустошала реестр для всех пользователей арендатора (`load([])`), два одновременных `as()` нового
  арендатора создавали два реестра (первый больше не обновлялся), а каждый сигнал `Class` перечитывал реестры всех
  арендаторов процесса. Теперь (`lib/src/index.ts`: `registryFor`, `refresh`, `reload`) перечитывание идёт под
  контекстом последнего успешного `as()` арендатора, ошибка или контекст не в этом арендаторе оставляют прежний
  реестр, одновременные `as()` получают один реестр, а сигнал `Class` с токеном арендатора (режимы `tenant` и
  `opaque`) перечитывает только его реестр.
- Политика хранения истории (ревью №2, вне его области: было до 1.2). Одно право WRITE на `Class` задавало
  `history: { all: '1 day' }` или `false`, и ближайший `maintain()` стирал аудит строк, на которые у автора правки
  прав нет (`trimHistory` требует DELETE и READ на каждую цель). Теперь `class_admit` пропускает смену развёрнутой
  `history` существующего класса только с правом READ и DELETE без условий на все строки класса и его потомков своего
  арендатора (`class_rows_admit`), иначе `acl_denied`.
- `reclass` (ревью №2, вне его области: было до 1.2). Смена класса проверяла WRITE на прежнюю и новую строку, но не
  DELETE: с одним WRITE строку переносили в класс, где есть DELETE, и удаляли там. Перевод ссылок (`move_row`)
  переписывал строки глубже первого уровня (ссылающиеся на строку, чей id сменился вместе с ключом) без проверки
  прав, а текст отказа называл класс невидимой ссылающейся строки. Теперь `reclass` и сырая смена класса
  (`trg_entity_bu`) требуют права DELETE на прежнюю строку; `move_row` получает план WRITE актора и проверяет каждую
  переписываемую строку на всех уровнях (`reclass`, `rekey`, `rekey_class`; пути владельца — без плана); класс
  неправимой ссылающейся строки называется, только если актор её видит. Число невидимых мешающих строк в
  `reclass_denied` остаётся, как у `restrict` (решение плана 1.0).
- Цена чтения не растёт с данными других арендаторов (ревью №2, вне его области: было до 1.2). `find_ids`
  (`lib/sql/70-read.sql`) не называла арендатора: строки и версии классов с тем же именем у всех арендаторов
  перебирались, и только `row_visible` отсекала чужие, а срез `asOf` и `withDeleted` по классу шёл по индексу
  `log_class_at (class, at)` без арендатора. Теперь ветви по классу, вложению и концам берут строки арендатора сессии и
  System явным условием, а свои членства в других арендаторах — отдельным запросом по концу `User`: это ровно то, что
  пропускает `row_visible`. Индекс журнала — `log_class_tenant_at (class, tenant, at)` вместо `log_class_at`; первый
  `up()` после обновления строит его, запись в журнал на это время ждёт (README, «Обновление пакета и схемы»: как
  построить его заранее `create index concurrently`). Ревизия движка остаётся 6.
- MCP: подпись подтверждения удаления привязана к пользователю и истекает (укрепление из ревью №2). В ревизии
  2026-07-28 `requestState` был HMAC одного хэша операции ключом процесса: подпись, выданная серверу одного
  пользователя, проходила у сервера другого пользователя того же арендатора и процесса (у той же операции тот же хэш)
  и не истекала. Теперь `requestState` — срок и HMAC аккаунта и арендатора сессии сервера, срока и хэша операции
  (`stateOf`, `stateError` в `lib/src/mcp.ts`); срок — 10 минут, сравнение — `timingSafeEqual`. Подделанная подпись,
  подпись другого пользователя и устаревшая — `confirmation_required`.

### Changed — доработки после точки Б
- Проекторы: перестройка одного арендатора пачками и повтор автоматической перестройки (`lib/src/project.ts`).
  `rebuild({ tenant, chunked: true })` перестраивает арендатора пачками — каждая своей транзакцией со своим снимком,
  пока хвост журнала идёт для всех: изменения арендатора выше последней пачки хвост пропускает (их прочтёт пачка), в
  пройденной пачке — если транзакция видна в её снимке; карта пачек — `meta.retenant` чекпоинта. `onExpired: 'rebuild'`
  перестраивает выбывшего по ярусу пачками, а не одной транзакцией; состояние лежит в чекпоинте, и перестройку
  продолжает `run()` любого процесса. Прежде неудавшаяся перестройка (занятая блокировка, ошибка) молча оставляла
  арендатора выбывшим навсегда, а выбывшего в другом процессе не перестраивал никто. Теперь занятая блокировка — повтор
  на следующем проходе, ошибка данных — выбывание с её кодом без повторов. Ярус перестроенного арендатора
  отсчитывается от начала его перестройки (`meta.since`), пока курсор её не догнал: прежде отстающий проектор выводил
  его по `cursor_expired` сразу после перестройки. `status().rebuildingTenants` — кого перестраивают пачками.
  Арендатор, который к автоматической перестройке перестал подходить (не участник, источник без журнала), выбывает
  с причиной и не останавливает `run()` для всех (автоматическое ревью коммита).

- Подписка (хвосты выпуска 1.1.0, `lib/src/watch.ts`). `sub.ready()` — обещание начальной точки: у `from: 'now'` —
  горизонт и снимок момента подписки (`watch_head()`), у `'start'` и курсора — сразу; запись после него в поток
  придёт. `next()` ставит вызовы в очередь: параллельные вызовы получают разные события — прежде два вызова читали
  журнал с одной позиции и отдавали событие дважды, а второй затирал ожидание первого. Тестовый помощник
  `watchStarted` (читал приватное поле) снят: тесты ждут `sub.ready()`.

- Первая заливка (хвост выпуска 1.1.0): `esc` без замен для значений без обратной косой, табуляции и переводов строки,
  голова строк `entity` и `log` собирается один раз, `uuidv5` — `crypto.hash` и кэш байтов пространства имён (байты
  `COPY` прежние). Бенч `initial-load.mjs` — выбор прогонов `BENCH_RUNS`. Замер на полном полигоне: первая заливка
  78,5 с, обычный загрузчик 233,3 с — 2,97×; предел первой заливки — запись `COPY` на сервере (генерируемые колонки
  `ends` и `hash`, WAL), поэтому подготовку в `worker_threads` по решению владельца не делали
  (`docs/checkpoint-1.2.md`, «Доработки после точки Б: первая заливка»).

- `check-docs`: ссылки, якоря и управляющие символы сверяются во всех `docs/*.md` (прежде из отчётов — только
  `docs/checkpoint-a.md`); новая проверка `paths` — пути в обратных кавычках в `docs/checkpoint-*.md` (`lib/…`,
  `docs/…`, `reports/…`, `.github/…`) существуют.

- Ревью безопасности №3, №1: пустой последний проход перестройки пачками (полной и одного арендатора) теперь тоже
  пачка со своим снимком — до конца диапазона id. Прежде хвост применял изменения id выше последней прочитанной
  строки, уже учтённые этим проходом: надгробие строки с наибольшим id, удалённой во время перестройки, вычиталось
  лишний раз.

- Ревью безопасности №3, №6: арендатор, которого хвост выводит посреди его перестройки пачками (ошибка данных,
  источник без журнала), остаётся без производных строк — частично построенные удаляются, как обещает README.

- Ревью безопасности №3, №3: перенос строки (`move_row`: `reclass`, `rekey`, `rekeyClass`) не переписывает ссылки
  строк производного класса, которые на неё ссылаются, — `derived_class`: их пишет только проектор (прежде перевод
  ссылок шёл мимо него, и проекция расходилась).

- `/security-review` после ревью безопасности №3: имя строки-замка лежит в `meta`, а не в `ident`. Уникальный индекс
  `ident` таблицы `secret` сравнивает без регистра, поэтому строка-замок семейства, чей корень отличается от корня
  другого семейства того же арендатора только регистром (`Kase` и `kase`), не вставлялась, и его блокировка молча не
  бралась: ужесточение шло мимо незафиксированной записи. Так же отключала блокировку строка вида `LOCK`, заведённая в
  1.1 функциями кредов (тогда этот вид был им открыт), под именем блокировки: накат теперь помечает такие строки
  удалёнными. Если строки-замка нет и после вставки, `family_lock` отвечает ошибкой, а не пишет без блокировки.

- Ревью безопасности №3, №5: `purge()` удалённого объекта отказывает новым кодом `projector_pending` (LT023), пока
  курсор проектора, чьи источники `from` включают класс объекта, а у арендатора объекта есть его производный класс,
  не прошёл надгробие (в том числе надгробие этой же транзакции). Прежде `purge` стирал непрочитанное надгробие, и
  вклад объекта навсегда оставался в итогах. Чекпоинт проектора хранит `from` (`meta.from`; чекпоинт без него касается
  всех классов). Брошенный проектор, чьи производные классы удалены, `purge` не держит.

- Ревью безопасности №3, №4: смена класса без смены id (классы без ключа: сырой `UPDATE … SET class`, `reclass()`)
  журнал пишет версией уже нового класса, и подписка проектора по классам `from` ухода строки из семейства не видела —
  её вклад оставался в итогах; вошедшая так строка приходила с `before` — версией чужого класса, и свёртка вычитала
  её. Теперь уход приходит удалением (`op` `delete`, `row` — последняя версия в семействе с `$deleted`), а у
  вошедшей `before` = `null`. `watch_read(…, p_leaving)` отдаёт такие версии проектору; подписке `db.watch()` — нет.

- Ревью безопасности №3, №2 (было до 1.2): внутренние блокировки — семейства классов (`family_lock`), проектора и
  обслуживания — больше не advisory, а строки-замки: строки вида `LOCK` таблицы `secret`, которой у приложения нет
  (`lock_row`, `lock_try`). Advisory-блокировку берёт любая роль базы, а её ключ виден всем в `pg_locks`: посторонняя
  роль занимала блокировку с ключом из `hashtext` открытого имени (или подсмотренным) и останавливала запись
  семейства, проектор или обслуживание для всех. Писатели берут строку-замок семейства `for key share`, ужесточение и
  `rekeyClass` — `for update`. Строковые блокировки очереди не держат — поток записей не дал бы ужесточению случиться
  никогда, — поэтому ужесточение сначала занимает шлюз семейства (вторую строку-замок), и новые писатели ждут у него.
  Писатель проходит шлюз в подтранзакции один раз за транзакцию: справка о взятых блокировках
  (`letopis.family_locks`) пропускает только шлюз, а строку-замок функция берёт на каждую строку — повторно взятая
  своя блокировка не ждёт. Справку клиент выставляет сам, и в первой редакции, где по ней пропускалась и блокировка,
  запись с подделанной справкой шла мимо ужесточения (автоматическое ревью коммита 1bc6584). Строки-замки заводятся
  заранее — при записи строки `Class` и в `seed_system()` (установка, `up()` после обновления, `reset({ all })`).
  Блокировку обслуживания берёт сама функция `maintain()`. Цена — строковая блокировка на строку записи и
  подтранзакция на первую запись в семейство за транзакцию; замер (`bench/family-lock.bench.mjs`, медиана трёх
  кругов) — в пределах шума против advisory 1.1: построчная запись 159 и 157 строк/с, 20 писателей 576
  и 544 строк/с, 1000 строк одним оператором 303 и 300 мс (`bench/results/family-lock.md`). id строки-замка —
  `lock_id`: первые 16 байт `sha256` имени (с `v5_id` вставка 1000 строк одним оператором стоила 352 мс против 321).

### Tests — доработки после точки Б
- `engine-attacks` №38: сессия приложения заводит класс с `derivedBy`, потомка производного класса, правит
  (`history`, снятие `derivedBy`) и удаляет производный класс — `acl_denied`, строк не прибавилось;
  администраторское подключение с сессией арендатора (сырой SQL и `syncModels`) и системный администратор в System —
  проходят. Производные классы тестов заводит `defineDerived` (`lib/test/_engine.ts`, администраторский пул с
  токеном арендатора), правит — `asAdmin`; бенч `derived.bench.mjs` — так же.
- `engine-attacks` №39: `rekey_class` непроизводного предка с производным потомком — `derived_class`, строки потомка
  и ключ предка прежние.
- `mcp` №5: у ответа `structuredContent` — ровно `notice` и `data`, у отказа — `notice` и `error`; текст-инструкция из
  базы и из запроса — только внутри `data` и `error`. Остальные проверки `mcp`, `engine-attacks` №35, №37 и `docs`
  читают ответ из `data`.
- `engine-attacks` №40: класс Master, закрытый пользователю, с историей удалённых строк — удаление класса
  `invalid_class`; удалённый раньше (надгробие) — создать его потомком `Note` или с алиасом нельзя, с прежним
  описанием можно, история пользователю по-прежнему не видна; история без надгробия своего класса — класс с этим
  именем не создать. `engine-class`: класс с историей строк удаляется только
  после `purge()`, класс с `history: false` — сразу.
- `engine-attacks` №41: условное право READ на `Org` — ужесточение и `rekey_class` отклонены `acl_denied` без строк и
  их числа; READ без условий — `tightening_conflict` с перечнем и `others: 0`. `aggregate`: описанию агрегата нужно ещё
  право READ на строки цели.
- `engine-attacks` №42: `reclass` и сырая смена класса без права DELETE на прежнюю строку — отказ; `reclass`, чей
  перевод ссылок переписал бы невидимую неправимую строку третьего уровня, — `acl_denied`, имени её класса в тексте
  нет, строка не переписана.
- `engine-attacks` №43: пользователь с WRITE на `Class` и без DELETE на строки `Note` задаёт `history: { all: '1 day' }`
  и `false` — `acl_denied`, описание прежнее; с правом DELETE — проходит.
- `impersonation`: одновременные `as()` — один реестр; пользователь последнего `as()` выбыл из арендатора — реестр не
  пустеет, после `as()` другого пользователя перечитывается; в режиме `tenant` сигнал `Class` арендатора А не
  перечитывает реестр арендатора Б.
- `projector`: `rebuild({ tenant, chunked: true })` по две строки, пока пишутся источники и хвост идёт в другом
  процессе, — итоги арендатора и остальных равны сумме источников; выбывший по ярусу в процессе без `onExpired`
  перестраивается процессом с `onExpired: 'rebuild'`; отстающий курсор после перестройки не выводит его снова; ошибка
  данных при автоматической перестройке — выбывание с `invalid_data` и ни одной повторной попытки.
- `watch`: `ready()` у `'start'` и `'now'`; два параллельных `next()` — два разных события; ожидающие вызовы при
  `close()` — `done`.
- `find-ids-parity`: свои членства в других арендаторах (живое и удалённое) и строки `Class` System — сейчас, `asOf`
  и `withDeleted`: ответы `find_*` и прямого чтения под RLS совпадают. `explain`: срез `asOf` по классу у арендатора с
  двадцатью версиями `Staff` читает из индекса `log_class_tenant_at` не больше 40 записей при пяти тысячах версий
  `Staff` у другого арендатора (`pg_stat_get_xact_tuples_returned`); прежнего индекса нет.
- `mcp`: клиент ревизии 2026-07-28 повторяет вызов с подменённым `requestState` — подделанная подпись, подпись сервера
  другого пользователя того же арендатора и истёкшая (`mock.timers` для `Date`) — `confirmation_required`, объект цел;
  своя подпись до срока — удаление проходит.
- `projector` (ревью безопасности №3, №1 и №6): после начала перестройки арендатора пачками удалена строка с
  наибольшим id, пачки её уже не прочтут — итог равен сумме живых строк; источник арендатора выключил журнал посреди
  его перестройки пачками — арендатор выбывает (`invalid_class`) без частичных строк.
- `engine-attacks` №44 (ревью безопасности №3, №3): `reclass` строки, на которую ссылается строка производного
  класса, — `derived_class`, ссылка и класс прежние.
- `projector` (ревью безопасности №3, №4): сырая смена класса строки без ключа из `Mv` в `Away` — изменение `delete`
  с `$deleted`, классом `Mv` и прежними данными, вклад вычтен; `reclass()` обратно с новыми данными — изменение
  `reclass` с `before` = `null`, итог верен.
- `engine-attacks` №45 (ревью безопасности №3, №2): пока идёт запись семейства, в `pg_locks` нет advisory-блокировок;
  `secret` вида `LOCK`, `lock_try` и `lock_row` прикладной роли недоступны (`42501`); пока она держит advisory с
  прежними ключами семейства, обслуживания и проектора, проходят запись, ужесточение, `maintain()` и `run()`
  проектора. `engine-races` №3а: ужесточение во время непрерывной перекрывающейся записи в семейство проходит меньше
  чем за 3 с (без шлюза ждало, пока писатели не остановятся). `maintain`: блокировку обслуживания держит транзакция
  другого процесса (`lock_try`) — `skipped`. Бенч `bench/family-lock.bench.mjs` — цена блокировки семейства: строка-
  замок со шлюзом против строки без шлюза и advisory 1.1.
- `projector` (ревью безопасности №3, №5): удаление, которого проектор ещё не прочёл, — `purge` отклонён
  `projector_pending`; после `run()` — проходит, итог верен; удаление и `purge` одной транзакцией — отказ; класс вне
  источников и арендатор без производного класса проектора — `purge` сразу. 7.5 №9: `purge` источника до `run()`
  проекторов — `projector_pending`, после — служебное изменение `purge`.
- `engine-races` №3б и №3в (`/security-review` после ревью №3): корни семейств `Kase` и `kase` одного арендатора —
  ужесточение `kase` ждёт незафиксированную запись в него и находит её строку; строка вида `LOCK` чужого аккаунта с
  именем блокировки ещё не созданного семейства — блокировка семейства работает, накат помечает строку удалённой. Без
  исправления ужесточение шло, не дожидаясь записи.
- `engine-attacks` №46 (автоматическое ревью коммита 1bc6584): транзакция выставляет справку `letopis.family_locks`
  «семейство уже взято» и пишет строку, пока ужесточение держит семейство, — запись ждёт его и получает
  `invalid_data`, строк, нарушающих новое описание, нет. Без исправления запись проходила сразу.

## [1.1.0] — 2026-10-11

letopis 1.1 по плану `reports/PLAN-LETOPIS-1.1.md` (редакция 5, этапы 0–3 и контрольная точка А): `diff` и `blame`
по журналу с причиной изменения, режимы сигналов, первая заливка; ревью безопасности №1. Совместимость с 1.0 не
сохраняется: процессам 1.0 и 1.1 не нужно работать с одной схемой; обновление схемы 1.0.1 (`up({ upgrade: true })`,
миграция `0006`) тестом не проверяется.

### Changed — этап 0 (подготовка)
- Версия `1.1.0` (во время работы — `1.1.0-alpha.0`, не публиковалась).
- `db.describe()` и `describeText()` отдают условия класса по нескольким полям `anyOf` и `oneOf` (из
  `resolved.schema`, с учётом наследования). Раньше агент, читавший описание, их не видел.

- Бенч против 1.0.1 (`bench/vs-101.bench.mjs`, dev-зависимость `letopis-1` = `npm:letopis@1.0.1`): засевка полигона
  salon, загрузка без истории, построчный `create`, чтение по ключу, цепочка, `asOf`, двадцать писателей,
  `maintain`. Опорный прогон на одинаковом коде (`bench/results/vs-101.md`) показывает шум замера: до ±21 % у
  построчной записи и ±11 % у писателей — разницу меньше этого на точках А и Б считать нельзя.
- Карта: заготовки карточек модулей M-DERIVED и M-MCP (этапы 4 и 5 плана 1.1).

### Fixed — этап 0
- Контракт API (`docs/api-contract.json`): поля `chain`, `db` и `batch` перечисляют методы цепочки, корня и батча,
  а `removed` — снятое API с заменами. В 1.0 генератор писал `chain` пустым, а `removed` не находил ни одного
  охранника: искал вызовы с тремя аргументами и только в `errors.ts`.

### Tests — этап 0
- `telemetry`: условия `anyOf` и `oneOf` в `describe()`, наследование и замена своими условиями потомка, вывод
  `describeText()`.

### Added — этап 1 (`diff`, `blame`, причина изменения)
- Терминалы `diff({ from, to, follow })` и `blame({ at, limit })`: что изменилось между двумя версиями или моментами
  и кто, когда и почему последним менял каждое поле. Пути — массивы с разделом строки в начале (`data`, `links`,
  `tags`, `owner`, `class`); объекты данных — по ключам, массивы — целиком, множественные концы и теги — по
  элементам. `exact: false` и `complete: false` — история неполная (прореживание, обрезка, невидимые версии,
  предел `limit`, по умолчанию 1000 версий).
- Функции базы `jsonb_changes`, `version_changes`, `version_leaves`, `diff_versions`, `blame`
  (`lib/sql/75-history.sql`) с правами вызывающего: сырой SQL получает то же под RLS журнала.
- Причина изменения из библиотеки: опция `reason` у `create`, `update`, `upsert`, `delete`, `anonymize`, `reclass`,
  `restore`, `purge`, `rekey`; `db.begin({ reason })` и `db.batch(имя, { reason })` — для всех операций блока.
  В 1.0 причину мог задать только сырой SQL настройкой `letopis.reason`.
- Зарезервированные имена `diff` и `blame`.
- Замер `bench/history.bench.mjs` (`docs/checkpoint-1.1.md`): `blame` по 1000 версиям — около 0,26–0,29 с, по
  10 000 — 1,5 с; `diff` — 4–12 мс.

### Added — этап 1б (колонка изменённых путей, ревизия движка 6)
- Колонка журнала `changed`: пути изменения каждой версии против предыдущей. `blame` берёт их вместо сравнения
  соседних версий; версии без путей (создание, загрузчик, импорт) досчитывает сравнением. Миграция
  `lib/sql/migrate/0006-changed-paths.sql`; в снимок и хэш версии колонка не входит.
- `blame` и `diff_versions` — без JIT (`set jit = off`), соседние версии — окном `lead()`: `blame` по 1000 версиям —
  13,5 мс вместо 264, по 10 000 — 0,12 с вместо 1,5 (`docs/checkpoint-1.1.md`).

### Tests — этап 1
- `history` (план 1.1, §7.2 №1–9; колонка `changed`: пути от триггера, `blame` одинаков с колонкой и с досчётом);
  `roles` — новые функции приложения в белом списке.

### Added — этап 2 (режимы сигналов)
- Режим сигналов установки `up({ signals })`: `class` (по умолчанию, как в 1.0) — имя класса, `tenant` — имя класса
  и токен арендатора, `opaque` — только токены, `none` — сигналов нет. Токен — первые 96 бит HMAC-SHA256 на ключе
  сигналов, выведенном из ключа строки `secret` с id System: без ключа псевдоним не сопоставить с именем, а
  одинаковые сигналы транзакции PostgreSQL по-прежнему склеивает. Режим хранится в схеме (`meta` строки ключа):
  повторный `up()` без опции его не меняет, `reset({ all })` сохраняет.
- Ключ сигналов — функция владельца `signal_key()` и право `letopis.signals` (системный сид выдаёт его сервисам:
  ресурс `signals:API`, правило для `service:ACCOUNT`). Процесс с ключом сбрасывает кэш с точностью до арендатора
  (строки System — во всех) и узнаёт классы по токенам; процесс без ключа сбрасывает класс во всех арендаторах, а в
  режиме `opaque` — весь кэш на любой сигнал. Реестр, ключ и пропуска прав по `*`, незнакомым токенам, нагрузке не
  своего режима (и у процесса без ключа в `opaque` — по любому сигналу) перечитываются не чаще раза в 5 с.
- Режим `none`: без LISTEN и без отправки сигналов, кэш только по сроку (`ttlOnly`), подписка опрашивает журнал,
  реестр раз в 5 с сверяет отпечаток классов `class_stamp()`.
- Подписка просыпается только от своих классов и своего арендатора; без ключа — от любого сигнала, кроме сессий.
- `UpResult.signals`, `UpResult.warnings`, `InstallResult.signals`; `up()` предупреждает о PostgreSQL ниже 18.2
  (сервер мог усечь CLOG, который ещё нужен непрочитанным сигналам), `checkServer()` возвращает предупреждения.
  Тип `SignalMode`.
- Функции базы `signal(классы, арендаторы)` вместо `signal(классы)`, `signal_raw()`, `signal_token()`,
  `signal_mode()`, `signal_key()`, `class_stamp()`; маркер установщика `@SIGNALS@`.
- Замер `bench/signals.bench.mjs` (`docs/checkpoint-1.1.md`): цены режима в скорости записи не видно на фоне шума;
  `signal()` в режимах `tenant` и `opaque` дороже на 15 и 26 мкс на оператор; при записи одного арендатора ответы
  другого остаются в кэше процесса с ключом (100 % попаданий против 0 % в режиме `class`).

### Changed — этап 2
- Сигнал записи строится из пар «класс, арендатор»: триггеры, функции владельца, загрузчик и импорт (загрузчик и
  импорт больше не зовут `pg_notify` сами); сессии и сброс — `signal_raw()`. `reset({ all })` шлёт `*` и
  `session:*` без отдельного `Class`.
- После переподключения слушателя процесс перечитывает ключ и реестр, а не только сбрасывает кэш: сигнал `Class`,
  пришедший во время обрыва, потерян. Перечитывания реестра по сигналу `Class` не идут одновременно: сигналы во
  время перечитывания сливаются в одно следующее.
- Общий список классов прав — `ACL_CLASS_NAMES` в `types.ts` (был продублирован в `cache.ts` и `load.ts`).
- Бенчи `core-concurrency`, `core-write`, `core-notify`, `core-load` — на `signal_raw()` и новую `signal()`. Заодно
  `core-concurrency` и `core-write` снова запускаются: их подмены `targets_bad` искали сигнатуру с двумя параметрами,
  а замена `trg_entity_ai` в `core-write` была без `security definer` (сломались ещё до выпуска 1.0.0).

### Fixed — этап 2
- Смена класса без ключа (сырой `update set class`) сигналит и прежний класс: в 1.0.1 сигнал шёл только по новому,
  и ответы прежнего класса в кэше других процессов устаревали до срока.
- `Notifier` возвращает в очередь сигналы, которые не удалось отправить, и повторяет их следующим интервалом: в
  1.0.1 они терялись.

### Tests — этап 2
- `signals` (план 1.1, §7.3 №1–9, №12–17): нагрузка у посторонней роли в каждом режиме, точность кэша до
  арендатора, строки System, классы прав, процесс без ключа и тысяча записей, один путь у библиотеки и сырого SQL,
  загрузчик, подписка, ключ, `none`, склейка, версия сервера, смена класса, повтор отправки, режим после `up()` и
  `reset({ all })`. `engine-attacks` №31–32; `roles` — `signal_key` (негативный тест), `signal_mode`, `signal_key`,
  `class_stamp` в белом списке; `system-classes` — 12 ресурсов и 8 правил, право сервиса `letopis.signals`;
  `security-final` — формат нагрузки любого режима.

### Added — этап 3 (первая заливка)
- `db.load(rows, { initial: true })`, `letopis load --initial`, `letopis import --initial`: загрузка в пустую схему
  одной транзакцией — блокировка таблиц, проверка пустоты (кроме строк системных классов и записей `reset` —
  `not_empty`), строки системных классов и определения ограничений, индексов и триггеров (с режимом включения) из
  каталога, TRUNCATE, снятие индексов, ограничений и триггеров, `COPY … FREEZE`, перестройка, триггеры с прежним
  режимом, проверки целей, владельцев и арендаторов по перестроенным индексам, сигнал, `ANALYZE`. Несовместима с
  `commitEvery`, `existing` (кроме `'error'`) и `{ as }`; импорт с `--initial` — без `--update` и `--commit-every`,
  строки системного сида пропускает. Код ошибки `not_empty`.
- Замер `bench/initial-load.mjs` (план 1.1, §7.4 №11; `docs/checkpoint-1.1.md`): 1,07 млн объектов полигона salon
  первая заливка пишет за 113 с, обычный загрузчик — за 182 с (в 1,6 раза быстрее; цель плана — втрое), WAL — 1,4 ГБ
  против 4,0 ГБ. Главный вклад — индексы GIN. `FREEZE` при загрузке ничего не стоит, а первое чтение и первый VACUUM
  после неё не переписывают таблицу: около 12,5 с и 2,5 ГБ WAL экономии.

### Changed — этап 3
- Загрузчик отправляет строки `COPY` кусками до 256 тысяч символов, а не отдельным сообщением `CopyData` на строку:
  процессорное время загрузчика — вдвое меньше. Обычную загрузку ограничивает база, её скорость не изменилась; первая
  заливка 52 тысяч объектов — 6,8 с вместо 8,3–9,2 с.

### Fixed — этап 3
- `load({ verify: true })` в режиме истории ничего не проверял: список записанных строк оставался пустым.

### Tests — этап 3
- `initial-load` (план 1.1, §7.4 №1–9): равенство с обычным загрузчиком (строки, журнал, хэши, `verify`), структура
  и `ENABLE ALWAYS` после перестройки, `seq` и `tx` системных строк, `not_empty`, вставка во время запуска, откат,
  `MULTI_INSERT` в WAL (`pg_walinspect`), `commitEvery`, импорт одной транзакцией.

### Security — точка А (ревью безопасности №1)
- Колонка журнала `changed` приложению больше не выдана (право на `log` — по колонкам). Её пути описывают разницу
  с предыдущей версией, и когда условие ACL скрывало версию, а следующую пропускало, в путях были видны снятые теги,
  цели множественных концов и имена ключей скрытой версии. `blame` берёт пути функцией владельца `version_paths` —
  только когда видны обе версии пары. `select * from log` от приложения теперь отказ: колонки перечисляются явно;
  `version_changes(log, log)` и `version_leaves(log)` заменены функциями по колонкам `row_changes` и `row_leaves`.
- Перечитывание реестра по сигналу `Class`: три подряд — сразу, дальше не чаще раза в 5 с — заливка канала
  поддельными `Class` держала процессы в непрерывном перечитывании. Счётчиков сигналов в кэше — не больше 100 тысяч в
  каждой карте: заливка разными поддельными именами копила их без предела.

### Changed — точка А
- Первая заливка — конвейером: следующая пачка готовится, пока база пишет текущую (та же транзакция, `FREEZE`).
  На 1,07 млн объектов — 77 с вместо 113 с, в 2,2 раза быстрее обычного загрузчика (169 с); обычный загрузчик
  по-прежнему пишет пачки по очереди (`docs/checkpoint-1.1.md`).

### Fixed — точка А
- `blame` после пропуска версии (прореживание, обрезка, невидимая версия) приписывал лист, изменённый выпавшей
  версией, более старой версии с `exact: true`: пути колонки `changed` берутся только у пары без пропуска, а `exact`
  учитывает пропуски от текущей версии до найденной.
- Пути изменения в триггере правки: множественный конец, который не менялся, больше не раскладывается на элементы,
  а изменившийся считается разностью множеств — правка любого поля объекта с тысячами целей стоила секунды.
- Причина `db.batch(имя, { reason })` записывается в глагол при постановке в очередь: `run()`, вызванный с другого
  фасада той же очереди, её терял.

### Tests — точка А
- `history`: версия, скрытая условием ACL, — колонка закрыта, в `blame` и `diff` её нет; лист, изменённый выпавшей
  версией; `row_changes` на 20 тысячах целей; причина батча с другого фасада. `roles` — права на колонки журнала и
  `version_paths`; `cache` №17 — предел счётчиков; `engine-attacks` №32 — поддельные `Class`.
- Гонки в тестах, ронявшие CI (библиотека не менялась): подписка `'now'` пишет только после начальной точки
  (`watchStarted` — `watch`, `retention`, сценарий салона), `take` после таймаута не зовёт `next()` второй раз; прокси
  обрыва `'after'` рвёт связь, когда база уже исполнила COMMIT, а подключение через него — без продления сессии
  (`balance` №13–14, №25–27); С15 (`scenario-real-life`) — оба порядка отмены и переноса через ожидание блокировки;
  5.2 (`auth`) — замеры парами вперемешку.

## [1.0.1] — 2026-10-09

Исправления, найденные сразу после выпуска 1.0.0.

### Fixed
- Команда `letopis` на Linux и macOS: запуск через `npx`, `node_modules/.bin` или скрипты `package.json` молча
  завершался с кодом 0, ничего не сделав. Там `node_modules/.bin/letopis` — симлинк, а защита запуска сравнивала
  путь симлинка (`process.argv[1]`) с реальным путём файла (`import.meta.url`). Теперь сравниваются реальные пути.
  Прямой запуск `node node_modules/letopis/dist/cli.js` и Windows дефекта не имели.
- Эволюция классов: правка условий `anyOf` и `oneOf` в описании класса считалась безопасной, и строки семейства не
  перепроверялись. Строка, не проходящая новое условие, оставалась в базе, а её следующая правка падала с
  `invalid_data`. Теперь любая правка `anyOf` и `oneOf` — ужесточение: строки проверяются под исключительной
  блокировкой семейства, мешающие перечисляет `tightening_conflict` (`class_change_safe`). Строки, оставшиеся после
  такой правки в 1.0.0, находит `db.verify({ data: true })`.
- Выпуск: проверка опубликованного пакета (`check-package.mjs --registry`) повторяет установку, пока свежая версия не
  появится в метаданных реестра для установки (до 5 минут). На 1.0.0 этот шаг `release.yml` упал ложно: `npm view`
  уже видел версию, а `npm install` ещё нет. Сам пакет 1.0.0 исправен: та же проверка прошла после появления версии.

### Tests
- `load`: CLI запускается через симлинк, как из `node_modules/.bin` на Linux и macOS.
- `engine-class`: правка `anyOf` и `oneOf` при мешающей строке — `tightening_conflict`, при подходящих строках —
  принимается.
- Проверка пакета запускает установленную команду `letopis --help` через `npm exec` — в CI это симлинк на Linux.

## [1.0.0] — 2026-10-09

letopis 1.0 — новая реализация хранилища по плану `reports/PLAN-LETOPIS-1.0.md` (редакция 8), основанному на
предложении «Свод» (`reports/PROPOSAL-SVOD.md`). Целостность, история, изоляция арендаторов и права проверяет
сама база — и для библиотеки, и для сырого SQL. Переход с 0.21 — [MIGRATION.md](MIGRATION.md): импорт данных
командой `letopis import` и таблица замен API. Подробная запись по этапам — ниже, в `[1.0.0-alpha.0]`.

### BREAKING — платформа и хранение
- PostgreSQL 18 и новее, Node 22 и новее. TimescaleDB, Redis и Docker не нужны; рантайм-зависимость одна —
  `postgres`; fastest-validator заменён JSON Schema, модели на Zod 4 — необязательная peer-зависимость
  (подпуть `letopis/model`).
- Три таблицы: `entity` (текущие версии), `log` (журнал) и приватная `secret` (креды и сессии) вместо `Schema`,
  `Entity`, `Account`, `Credential`, `Resource`, `Rule`. Классы, аккаунты, ресурсы и правила — строки системных
  классов. Колонки `partition` нет: отдельные пространства — отдельные схемы `v2.<имя>`. Схема 0.21 на месте не
  обновляется — данные переносит `letopis import`.
- Журнал без партиций и политик TimescaleDB; хранение истории — политика «все версии — по дню — по неделе — по
  месяцу — по году» (`history: { all, daily, weekly, monthly, yearly, tz }`), прореживает `maintain()`.
  `compact()` снят: обрезка — `db.trimHistory()`, отказ от истории — `history: false`, который теперь отключает
  и `versions`, `asOf`, `restore`, события подписки.
- `up()` без Docker и без сидов по умолчанию: демо-домен — только `seeds: ['booking']`; схема — `v2.<имя>`.

### BREAKING — идентификаторы и уникальность
- Только v5: id объекта класса с ключом — v5 от имени класса и значений ключа как есть в пространстве арендатора
  (`idOf`); у класса без ключа id выдаёт база. v4 и v7, `generate` и `from` ушли; `uuidv7()` и `LETOPIS_NS` —
  охранники `removed`. Переданный id должен совпасть с вычисленным (`id_mismatch`); класс без ключа id не
  принимает (`id_from_db`).
- Уникальность — только ключ, правил `unique` нет; неявного ключа связи по её концам нет.
- Ключевые поля, id, арендатор и владелец обычной правкой не меняются (`immutable_key`): новый ключ — `rekey()`
  или `db.rekeyClass()`, оба выдают новые id и переводят ссылки. В 0.21 правка ключа проходила, но id переставал
  ему соответствовать.
- Смена класса — глагол `reclass()`: у класса без ключа id сохраняется, у класса с ключом вычисляется заново,
  ссылки переводятся; правка класса обычной записью — `use_reclass`.

### BREAKING — запись и транзакции
- `create` — обычная вставка: занятый ключ — `exists` (`detail.id`), а не идемпотентный PUT. Замена целиком —
  отдельный глагол `upsert`, только для класса с ключом (`no_key`) и только целым объектом.
- `update` по-прежнему не создаёт; затронуто меньше строк, чем нашёл шаг, — откат плана с `target_not_found`,
  `conflict` или `acl_denied`.
- Ошибка любого запроса в `db.begin()` ломает транзакцию (в том числе `exists` и `conflict`): следующие вызовы и
  `commit()` бросают исходную ошибку, `rollback()` проходит; обрыв связи во время `COMMIT` — `commit_unknown`.
  В 0.21 повторный `commit` после ошибки молча проходил.
- Каскад удаления — в триггере после оператора; удаление и создание одного id одним оператором —
  `recreated_in_statement`; удаление, смена класса и ключа — только в `read committed` (`isolation_level`).
- `db.as()` асинхронный и принимает арендатора: `await db.as(аккаунт, { tenant, owner })`.
- `batch.execute()` — охранник с заменой `batch.run()`.

### BREAKING — чтение
- `count()` и агрегаты считают сущности последнего шага, а не пути; пути — `count({ paths: true })`; `run()` и
  `execute()` сняты — пути отдаёт `paths()`.
- `account()` снят: арендатор — свойство сессии (`connect({ token | apiKey })`, `db.as(…, { tenant })`,
  `db.auth.switch()`).
- Строка ответа: `tenant` вместо `account`, `at` вместо `updated`; новые поля `rev`, `author`, `op`, `agent`,
  `reason`, `moved`.

### BREAKING — доступ
- Изоляция арендаторов и права действуют всегда — политиками RLS, для библиотеки и сырого SQL; права по умолчанию
  запрещают. Опции `connect()` `partition`, `enforceAccount`, `enforceAcl`, `container`, `image`, `dataDir`,
  `redisPort`, `version` — охранники `removed`. Роль, обходящая RLS, подключается только с `allowBypassRls`
  (иначе `bypass_rls`).
- Сессии — в PostgreSQL: `db.auth.sessions(store)` снят (`sessionFor`, `refresh`, `revoke`, `revokeAll`);
  `enabled: false` гасит и живые сессии.
- Фасады `db.accounts`, `db.credentials`, `db.resources`, `db.rules` сняты — системные классы `Account`,
  `Resource`, `rule`, `member` и `db.auth`; `accounts.purge` — `db.auth.purgeAccount()`. `db.reloadSchema()` и
  `db.acl.reload()` сняты: реестр и права обновляются сами по сигналу базы (принудительно — `db.refresh()`).
- Системный сид — только общие группы и системные права; ресурсы продуктов (`chrono`, `payment`, `billing`,
  `geo`, `shop`) в библиотеку не входят.

### BREAKING — события, классы, ошибки
- `watch(cb)` и `watch(класс, cb)` сняты: `db.watch({ from, classes })` — асинхронный итератор с курсором, без
  потерь и повторов.
- Классы описываются моделями на Zod (`hub`, `link`, `one`, `many`) или строками `Class` с JSON Schema;
  `db.schema.define()` и CLI `schema-sync`, `gen-types` заменены `letopis sync` и `letopis types`; `db.schema` —
  имя схемы.
- Зарезервированы только имена методов цепочки и корня (`RESERVED_CLASS_NAMES`), а не 52 имени 0.21.
- Ошибки — `LetopisError`, текст `letopis: <код>: <сообщение>`, строчный код в `err.code`; ошибки базы —
  SQLSTATE `LT001`–`LT020` (`error_catalog()`).

### Отличия от предложения «Свод» (§3 плана)
PostgreSQL 18 вместо 15; одна приватная таблица `secret` вместо `credential` и `session`; журнал без партиций с
политикой хранения; v5 — класс и значения ключа как есть, без канонизации и неявного ключа связи; только ключ
вместо правил `unique`; `create` и `upsert` — разные глаголы; `rekey` для ключевых полей; приращение `inc`;
`{ rev }` с кодом `conflict` и правилом одной цели; сломанная транзакция и `commit_unknown`; `forUpdate()`;
загрузчик через `COPY` от роли владельца; индексы под RLS и срезы `asOf` через функции владельца `find_ids()`;
план прав вместо таблицы-снимка; журнал защищён правами, а не триггерами; каскад после оператора; хэш —
генерируемая колонка; проверка данных компиляцией JSON Schema в jsonpath; `NOTIFY` с именем класса; кэш плана и
результатов; свободный объект `meta`; имперсонация через `letopis.account`; продление сессии отдельным вызовом;
выпуск — letopis 1.0.0, а не новый пакет.

### Added
- Ядро в базе (этап 1): триггеры проверок, ссылок, ключей, умолчаний и журнала; `merge`, `inc`, каскад
  `cascade`/`unset`/`restrict`, `reclass()`, `verify()` с якорем; роли `letopis_owner` и `letopis_app`; установка
  без суперпользователя.
- Модели и реестр (этап 2): `letopis/model`, нормализатор JSON Schema, v5 в TypeScript (`uuidv5`, `idOf`),
  валидатор на TypeScript с теми же нарушениями, что в базе, `connect()` под сессией, `letopis sync` и `types`.
- Чтение (этап 3): шаги-роли, полиморфные и множественные концы, 18 операторов, keyset, агрегаты, `deep`,
  `asOf`, `withDeleted`; функции владельца `find_ids()`, `find_hop()`, `find_deep()` — индексы под RLS.
- Запись (этап 4): `upsert`, `inc(n, { start })`, `update(patch, { rev })`, `forUpdate()`, слоты `add`/`remove`
  множественных концов, батч со склейкой вставок, загрузчик `db.load()` и `letopis load`.
- Доступ (этап 5): правила `Resource` и `rule` в базе, членство `member`, имперсонация, креды и сессии в
  `secret`, подписанный пропуск прав, `db.acl.check()` и `checkData()`.
- Время и эксплуатация (этап 6): `versions({ follow })`, `restore()`, `purge({ confirm })`, `trimHistory`,
  `rekey`, `rekeyClass`, политика хранения, `maintain()`, `reset()`, подписка по курсору, кэш результатов, `up()`
  без Docker и PGlite для разработки, `describe()` и `describeText()`.
- Импорт из 0.21 (этап 7): `letopis import` с проверками до первой записи и отчётом; бенч против 0.21.
- Руководство по переходу `MIGRATION.md` (входит в пакет) и шпаргалка агента 1.0.

### Changed
- Доводка контрольной точки Б (ревизия движка 5): индекс журнала `log_ends` ускорил срез `asOf` по переходу в
  16 раз; чтение `letopis.changed` и `COMMIT` — одним конвейером.
- Второе ревью безопасности (этап 5): креды привилегированных аккаунтов, недавний вход, лимиты OTP и TOTP,
  потолок веса правил арендатора.

### Added — после этапа 8 (решение владельца на точке В)
- `up({ tenant })` и `createTenant(sql, schema, { name, grantAll, user })`: первый арендатор (аккаунт в System, правило «аутентифицированным можно всё») и его пользователь (членство с ролью `owner`, пароль, сессия в арендаторе) без своего сида; повтор ничего не дублирует (id — v5 от имени и логина).
- `user.roles` в `up({ tenant })` и `createTenant`: роли членства пользователя, по умолчанию `['owner']`; непустой список имён (не масок), иначе `invalid_data`. Роли уже существующего членства повтор не меняет.
- `verifyPassword({ …, totp })` и `lookup({ …, totp })`: вход со вторым фактором. После верного пароля или найденной учётной записи база проверяет код той же функцией, что `verifyTotp` (`auth_verify_totp`: право `auth.totp`, окно — шаг в каждую сторону, повтор шага отклоняется, счётчик неудач и блокировка общие), и выдаёт сессию со способами `[вид, 'TOTP']` — по ней пользователь с TOTP меняет свои креды сам. Неверный или повторный код и код у аккаунта без TOTP — `null`; удачный код включает ещё не подтверждённый фактор. Без `totp` — как раньше.

### Documentation — после этапа 8 (решение владельца)
- `README.md` пакета переписан как руководство по задачам: оглавление, сквозная нумерация разделов, один пример (магазин) от установки до эксплуатации, рецепт кошелька, справочник API, ошибки с SQLSTATE, ограничения.
- Английские версии: `README.en.md`, `AGENT-CHEATSHEET.en.md` и корневой `README.en.md`.
- В пакет входят шпаргалка агента `AGENT-CHEATSHEET.md` (перенесена из корня репозитория в `lib/`) и `llms.txt` — указатель для языковых моделей.
- Тест `docs`: помеченные примеры README, шпаргалки и корневого README (обе версии) исполняются против PostgreSQL 18, а результаты, обещанные в комментариях примеров, сверяются.
- `check-docs` ищет разделы README по заголовку, проверяет якоря оглавления, отсутствие управляющих символов и то, что английские версии повторяют структуру русских; `check-package` требует в архиве шпаргалку и `llms.txt`.

### Fixed — после этапа 8 (код)
- Подмена актора в `db.batch()`: очередь была общей для всех фасадов подключения, и `run()` одного фасада исполнял от своего имени планы, поставленные другим (`db.as()`, `db.begin()`). Теперь очередь своя у каждого фасада, и план исполняется от имени поставившего.
- Курсор `after()` проверяется по типу поля `sort` до запроса: значение не того типа, курсор без `v` или `id` не uuid — `invalid_query`. Раньше курсор без `v` вешал соединение, а логический курсор по полю без описания давал ошибку сервера.
- Ошибка загрузчика называет точное число нарушений («и ещё N»; «не меньше N» с причинами, если проверены не все строки), а в `detail` к первым 100 нарушениям в `rows` добавлены `total`, `truncated`, `limit` и `complete`.
- Маска шаблона `Resource` не строкой (`categories`, `roles`, `endpoint`, `class`) совпадала со всеми, как в 0.21: группа `{ roles: ['staff'] }` с разрешающим правилом давала право любому аккаунту, маска `class` не строкой — на все классы. Теперь описание класса `Resource` требует строки, и маску не строкой отклоняет `invalid_data` — при записи библиотекой, сырым SQL и загрузчиком, в том числе при импорте. Строка, записанная в обход проверки, разрешений не даёт, а запрет по ней действует на всех: `acl_set_ok` и `acl_class_ok` на не строку отвечают null, `acl_rules` и `acl_plan_for` отбрасывают по ней разрешение. Новое описание попадает в свежую установку и после `reset({ all })`; в существующей схеме исправленное сопоставление действует после повторного `up()`.
- Ключи сервиса: по сессии своего ключа сервис не мог ни выпустить себе новый ключ, ни отозвать старый (только системный администратор), а отзыв любого креда гасил все сессии аккаунта — ротация без простоя не получалась. Теперь свои `APIKEY` и `KEYSECRET` сервис выпускает и отзывает сам по сессии своего ключа (`auth_service_self`); сессия по ключу помнит его id (`meta.cred`), и отзыв ключа гасит только его сессии и старые сессии того же вида без отметки (`auth_kill_cred`), `keepCurrent` — как у прочих кредов. Последний действующий ключ сервиса не отзывается никем — `acl_denied` «последний действующий ключ сервиса не отзывается: сначала выпустите новый»; отключить сервис — `enabled: false`.
- TOTP: пользователю с включённым TOTP свои креды было не сменить — база требует сессию с пройденным TOTP, а библиотека такую не выдавала. Теперь её выдают `verifyPassword` и `lookup` с `totp` (см. «Added — после этапа 8»).
- `maintain()` за пулом в режиме транзакций (PgBouncer) молча вставал: сеансовая advisory-блокировка оставалась на серверном соединении, которое пул отдаёт другим клиентам, — `skipped` у всех. Теперь каждая пачка в своей транзакции первым делом берёт транзакционную блокировку (`pg_try_advisory_xact_lock`), её снимает фиксация пачки; блокировка занята до первой пачки — `skipped`, между пачками — остановка с `more: true`.
- `after()` по полю данных терял строки с `null` или без поля: сравнение с `null` не проходило, а после строки с `null` следующая страница была пустой. Теперь `null` — после всех значений при возрастании и перед ними при убывании, как в `order by`; курсор `null` работает.
- `letopis import`: ошибка загрузчика в данных арендатора теряла `total`, `truncated`, `limit` и `complete` отчёта загрузчика — теперь они доходят вместе со строками 0.21 в `rows` и `notes`.
- `createTenant` и `up({ tenant })` после удаления арендатора, аккаунта пользователя или членства падали с `23505` (`log_id_rev`): `sys_create` пишет версию 1, а её занимает история. Теперь — `invalid_data` с объяснением и советом вернуть строку `restore()`, транзакция откатывается целиком; повтор удалённое не воскрешает.

### Fixed — документация
- В `README.md` стоял байт NUL: grep и поисковые инструменты считали файл двоичным и пропускали его.
- Примеры шпаргалки, которые в прежнем виде падали: строгий режим `{ rev }` с устаревшим номером версии, создание уже существующего членства (теперь — правка ролей), подписка без условия выхода и неопределённые переменные.
- Утверждения прежних README и шпаргалки, которые расходились с кодом (ревизия против кода и тестов): имперсонация не проверяет видимость пользователя по правилам доступа; `deep()` по умолчанию — 32 уровня; `refresh()` возвращает новое время истечения, а не токен; `verifyPassword` по умолчанию пускает только по подтверждённому креду; подписка отдаёт события в порядке номеров транзакций, а не фиксации; подключение к PGlite требует `allowBypassRls`; `update`, не нашедший целей, отвечает пустым списком, а не `target_not_found`; вес правила арендатора больше 999 урезается, а не отклоняется.
- Маска группы (`Resource` категории `ACCOUNT`) задаётся только строкой; маску не строкой теперь отклоняет база (см. «Fixed — после этапа 8 (код)»).

### Security — итоговое ревью безопасности (этап 8)
- Блокировка семейства классов (`family_lock`) — по арендатору корневого класса: ужесточение класса или `rekeyClass` в одном арендаторе больше не останавливает запись в одноимённый класс других арендаторов.
- `account_purge` проверяет право до поиска аккаунта: без права ответ всегда `acl_denied` — существование аккаунта не раскрывается.
- `restore` и `purge` блокируют запись журнала только своего арендатора: чужой id нельзя ни заблокировать, ни заметить по ожиданию.
- Маска `Resource` не строкой больше не открывает права всем: такую строку база не записывает (`invalid_data`), а записанная в обход проверки разрешений не даёт (см. «Fixed — после этапа 8 (код)»).
- Тест `security-final`.

## [1.0.0-alpha.0] — 2026-10-07

Начало переписывания letopis 1.0 по плану `reports/PLAN-LETOPIS-1.0.md` (редакция 7).
Версия не публиковалась; итоговая запись с разделом BREAKING — `[1.0.0]` выше.

### Changed — этап 0 (подготовка)
- Код 0.21 удалён из `lib/`: `src`, `sql`, `test`, `bench`, `docker`, `gen-types.mjs`,
  `schema-sync.mjs`, а также `db/apply.mjs` и `db/policies.mjs`. Он доступен по тегу `v0.21.0`.
- Копии `deepMerge`, `decide`, `matchCategories`, `matchMask` и наследования из `buildDef`
  лежат в `lib/test/oracle/` — эталоны дифференциальных тестов; в пакет не входят.
- Пакет: Node 22 и новее, единственная рантайм-зависимость `postgres`, Zod 4 — необязательная
  peer-зависимость, подпуть `letopis/model`; `fastest-validator`, Redis и Docker уходят.
- CI проверяет каждый пуш в `dev` на `postgres:18`; проверка пакета `scripts/check-package.mjs`
  общая для CI и `release.yml`; версии с дефисом публикуются под dist-tag `next`.
- `check-docs` и генератор контракта API переведены на новую раскладку.

### Added — этап 1 (ядро в базе)
- Три таблицы `entity`, `log`, `secret`; хэш версии — генерируемая колонка; права приложения только
  на пользовательские колонки; RLS по арендатору; роли `letopis_owner` и `letopis_app`.
- Установщик `install()` (`lib/src/up.ts`): членство `with inherit false, set true`, работает от роли
  с `CREATEROLE` без суперпользователя; сиды по опции `seeds`.
- Проверка данных: JSON Schema компилируется в jsonpath (колонка `validator` строки `Class`).
- Конвейер записи в триггерах: id v5 по ключу, умолчания, концы с `for key share`, воскрешение,
  монотонное время, журнал; `merge`, `inc` со `start`; удаление триггером после оператора
  (`cascade`, `unset`, `restrict` по итогу); `reclass()`; `verify()` с якорем.
- Классы — строки `Class`: метасхема, `resolved` с наследованием, пересчёт потомков, ужесточение
  под исключительной блокировкой семейства, метаданные `meta`, политика хранения истории.
- Коды ошибок `LT001`–`LT017` (`error_catalog()`).
- Сигналы: сырой SQL шлёт `NOTIFY` из триггера; транзакции библиотеки (`letopis.notify = 'deferred'`)
  копят классы в `letopis.changed` — решение 9 контрольной точки А.

### Added — этап 2 (модели, реестр, контекст, валидатор)
- `letopis/model`: `hub`, `link`, `one`, `many`, `Infer`, `InferLinks`, `ClassMeta`; нормализатор
  JSON Schema (`$ref`/`$defs`, рекурсия — ошибка, ключи `.meta()` → `x-meta`, шаблоны в явные
  классы символов, шаблон Zod у `format` сохраняется).
- v5 в TypeScript: `uuidv5`, `v5Name`, `v5Id`, `idOf()` — общий файл векторов с базой.
- Валидатор на TypeScript `compileValidator`, `applyDefaults` — те же нарушения, что в базе.
- `connect()`: отказ ролям в обход RLS без `allowBypassRls`; транзакция на операцию с токеном
  сессии и повторами; нотификатор отложенного сигнала (интервал по умолчанию 100 мс);
  реестр классов с обновлением по сигналу; `db.sql`, `db.transaction`, `db.idOf`.
- Ошибки: `LetopisError`, `ValidationError` с `issues` одного формата, `fromDbError`.
- Демо-домен booking на Zod (18 классов 0.21 без корней `Entity` и `link`), `seed.booking.sql`
  генерируется из моделей (`npm run seed:booking`).
- CLI `letopis sync` (сухой прогон, применение, потерянные `refine`) и `letopis types`.

### Added — этап 3 (цепочки: чтение)
- Цепочки чтения `db.Класс(фильтр).Связь().Класс()`: шаг — имя класса, алиас или роль конца
  (`db.Folder(f).Parent()`); переходы концами всех классов обоих семейств (шаг по базовому
  классу, полиморфные и множественные концы); повтор связи — возврат к её узлу; `entity()`.
- Фильтры: id, список id, строка ответа, `or(…)`, объект любой глубины с 18 операторами 0.21 и
  приведением по типу листа из JSON Schema, роли концов (`{ Customer: id }`, `{ Customer: null }`).
- Модификаторы `limit`, `offset`, `sort`, `after` и `cursorOf`, `asOf` (по журналу, в том числе с
  `deep`), `withDeleted`, `deep(max)` с `$depth` (фильтр, теги и владелец — на каждом уровне),
  `exact`, `alias`, `tags`, `owner`; терминалы `rows`, `first`, `ids`, `count`, `paths`,
  `versions`, `sum`, `avg`, `min`, `max`, `countBy`; строки ответа несут `rev`.
- Функции владельца `find_ids()`, `find_hop()`, `find_deep()` (`lib/sql/70-read.sql`): поиск id по
  индексам GIN без RLS с тем же условием видимости, что у политик (`row_visible()`); строки
  читаются по первичному ключу под RLS. Три шага с фильтрами на 2,2 млн строк
  (`bench/chain-read.mjs`): узкий запрос — 23,6 мс против 18,8 мс у владельца без RLS, широкий
  (14 285 строк) — 3,09 с против 2,93 с; на точке А прототип давал 21,7 с (решение 5).
- Типы по моделям: `connect({ models })` → `TypedDb` (шаги по именам и алиасам, `RowOf`, `FilterOf`).
- `onQuery` и `slowMs` в `connect()`; охранники снесённого API (`run`, `account`, `reloadSchema`,
  фасады таблиц, `watch(cb)`, `db.auth.sessions`, `db.acl.reload`, `compact`, `uuidv7`,
  `LETOPIS_NS`, опции `partition`, `enforceAccount`, `enforceAcl`, `container`, `image`,
  `dataDir`, `redisPort`, `version`) — ошибка `removed` с версией и заменой.
- Список методов цепочки `RESERVED_CLASS_NAMES` — единственный источник: установщик подставляет его
  в `reserved_names()`, `check-docs` сверяет с Proxy и README §3.

### Changed — этап 3
- `count()` и агрегаты считают сущности последнего шага, а не пути; число путей — `count({ paths: true })`;
  `run()` → `paths()`.
- Строки `Class` других арендаторов больше не видны (политика: только системные и свои).
- Надгробие строки, перенесённой `reclass()`, записывается видом `delete` (`moved` — новый id):
  по нему срез `asOf` отличает удалённый id.
- Транзакции библиотеки выставляют `TimeZone = UTC`: время в строках ответа не зависит от сервера;
  пул, который создаёт сам `connect()`, разбирает `timestamptz` строкой (микросекунды), как в 0.21.
- `db.schema` — имя схемы установки (в 0.21 — фасад таблицы `Schema`).

### Added — этап 4 (цепочки: запись и загрузчик)
- Глаголы записи — звенья плана одной транзакцией: `create`, `update(patch, { rev })`, `upsert` (`$upsert`),
  `delete()` (превью `$action`) и `delete({ confirm })`, `anonymize`, `reclass`; продолжение от результата, fan-out,
  self-update; слоты `.Роль.set/unset/add/remove` (функция базы `links_patch`).
- Приращение `inc(n, { start })` — маркер `Symbol.for('letopis.inc')`; строгий режим `{ rev }`; правило числа
  затронутых строк (`target_not_found`, `conflict`, `acl_denied`); коды `exists`, `no_key`, `rev_ambiguous`.
- `db.begin()` — явная транзакция: сломанная транзакция, проверка ответа на `COMMIT` (`tx_rolled_back`), `lock()`,
  `commit_unknown`; `forUpdate()` (`tx_required`, `lock_unsupported`); `db.batch()` со склейкой вставок и upsert;
  `db.as(аккаунт, { owner })`.
- Загрузчик `db.load()` и `letopis load`: проверки в коде, `COPY` от владельца, запрос по целям вне загрузки,
  `duplicates`, `existing` (воскрешение удалённых), `commitEvery`, режим истории, `verify`; коды `admin_required`,
  `class_not_loadable`, в отчёте — `duplicate`, `exists`, `deleted`.
- Метасхема `Class`: `fields.anyOf` и `fields.oneOf` — условия по нескольким полям (потомок заменяет целиком).
- Превью удаления `delete_preview()` — то же правило `ref_action()`, что у триггера удаления.
- Тесты `chain-write`, `tx`, `load`, `balance` (обрыв связи — TCP-прокси `test/_proxy.ts`).

### Changed — этап 4
- Решение 2 точки А: строковые триггеры только разбирают концы (`links_shape`); цели проверяет и блокирует
  `targets_bad()` в триггере после оператора — один раз на цель; журнал пишут триггеры после оператора
  `entity_ai`/`entity_au` одной вставкой; надгробия каскада — одной вставкой на уровень; `class_row` — по индексу
  `entity_class_name` без v5. Вставка пачкой: 776 → 328 мкс на строку (цель ≤ 400), каскад: 230 → 98 мкс на
  строку; загрузчик не замедлился. Ревизия движка 2.
- `runTx` — на зарезервированном соединении со своими `begin`/`commit`: после гибели серверного процесса
  postgres.js 3.4 ронял процесс необработанным `TypeError` (rollback и возврат в пул закрытого соединения).
- Поток `COPY` загрузчика перехватывает ошибку сервера, которую postgres.js 3.4 терял после конца потока.

### Added — этап 5 (доступ)
- Права ACL в базе: правила-строки `Resource` (группа `ACCOUNT` по категориям аккаунта или ролям членства, эндпоинт `API`, объект строк `READ`/`WRITE`/`DELETE` с маской класса и условием на колонки) и `rule` (группа → объект, `allow`/`deny`, вес) — семантика `decide` 0.21; план прав `acl_plan()` один раз на запрос, политики RLS на `entity` (select, insert, update, delete) и `log`, та же видимость в `find_*()`, превью удаления, проверке целей.
- Правила арендатора действуют на его строки, правила System — везде; роли членства — только в правилах своего арендатора; права `auth.*` и `letopis.*` — только по правилам System.
- Подписанный пропуск прав `letopis.acl` (`acl_token()`): библиотека кэширует план прав актора и передаёт его в каждой транзакции; счётчик изменений прав `acl_bump()` делает устаревший пропуск недействительным.
- Членство `member` (концы `User`, `Tenant`, ключ `[User, Tenant]`, роли), `auth.switch`, `letopis.tenant`, `db.as(аккаунт, { tenant, owner })`; выход из членства переводит владение строками арендатору.
- Имперсонация в `ctx()`: `letopis.account` — только при праве `auth.impersonate`; в журнале `author` — пользователь, `agent` — сервис.
- Креды и сессии в `secret` (`80-auth.sql`, `db.auth`): пароль (scrypt в Node, хэш — только сервису с правом), ключ API, ключ + секрет, OTP, TOTP (RFC 6238 на pgcrypto), внешние identity; недавний вход для своих кредов; гашение сессий со сигналом `session:<начало хэша>`; `sessionFor`, `refresh`, `revoke`, `revokeAll`, `tenants`; `totpCode`, `hashPassword`, `verifyHash`.
- `db.acl.check(endpoint)`, `db.acl.checkData(class, op)`.
- Системный сид: классы `member`, `Resource`, `rule`, общие группы, права сервиса и администратора; `sys_grant_all()` для обвязки и первичной настройки арендатора.
- Загрузчик: `load({ as })` — права пользователя, условия ACL, видимость целей, владелец по `ownerDefault`.
- Тесты: `acl`, `acl-parity` (1000 наборов против 0.21), `auth`, `impersonation`, `member`, `system-classes`, `access-rest`; бенч `acl-cost`.

### Changed — этап 5
- Права включены всегда и по умолчанию запрещают; тестовая обвязка выдаёт тестовым арендаторам «аутентифицированным можно всё».
- Аккаунты лежат только в арендаторе System; их категории правит системный администратор (член System с ролью `admin`).
- `db.as()` асинхронный: `await db.as(аккаунт, { tenant, owner })`.
- Явный владелец строки — существующий аккаунт, разрешение — по условию ACL (нарушение — `acl_denied`); несуществующий — `target_not_found`.
- Каскад удаления требует права `DELETE` на каждую удаляемую строку, снятие конца — `WRITE`; цель ссылки должна быть видна актору.
- `issue_session(аккаунт, ttl, способы)`; ревизия движка 3 (индекс `entity_owner`).

### Security — второе ревью безопасности (этап 5)
- Креды System, сервисов и системных администраторов меняет только сам аккаунт или системный администратор (`auth_guard`): сервис больше не привяжет себе вход под ними.
- Свой кред аккаунт не подтверждает; недавний вход — только интерактивный, при включённом TOTP — с пройденным TOTP.
- Вход по одноразовому коду и проверка TOTP — только сервису с правом (счётчики попыток транзакционные); лимит попыток OTP задаёт выпуск (1–10); окно TOTP — не шире шага, пять неудач — блокировка на 5 минут; продление сессии — не дольше выданного срока.
- Вес правила арендатора — не больше 999: административные запреты System (вес от 1000) он не перевесит.
- Строки прав не получаются сменой класса; служебная строка ключа подписи исключена из функций кредов; хэш выдаётся только для видов «логин/пароль».

### Changed — доводка контрольной точки Б
- Ревизия движка 5: индекс журнала `log_ends` (GIN по целям ссылок); срез `asOf` и withDeleted по переходу, `deep` на дату и условие на концы ищут в журнале от версий, ссылавшихся на источник (`log_refs_at`), а не перебором всех версий класса — на полигоне salon срез записей мастера 3,37 с → 0,22 с. Обновление установки — `up({ upgrade: true })` (строит индекс).
- Транзакция записи: чтение `letopis.changed` и `COMMIT` — одним конвейером (минус круг до базы на запись).

### Added — этап 7 (импорт из 0.21 и бенч)
- `letopis import --from <строка 0.21> --from-schema v1.x` (`src/import.ts`): Schema → строки `Class` в System (fastest-validator → JSON Schema, концы — роли по классу цели, союз потомков — полиморфный конец, корни `Entity` и `link` опущены, метаданные → `meta`), Entity → загрузчик в режиме истории (надгробия, воскрешение, теги, владелец), Account → строки `Account`, Credential → `secret` как есть, Resource и Rule → System; id — v5 от ключа или от старого id; `--tenant`, `--keyless`, `--rename`, `--update`, `--commit-every`; проверки до первой записи, отчёт со счётчиками и `verify()`.
- Загрузчик: `$tags` и `$owner` строки (владелец сверяется запросом в конце); `existing: 'skip'` в режиме истории.
- Фикстура настоящей 0.21 (`test/fixtures/v021.sql`, генератор `gen-v021.mjs`), тест `import`; `npm run test:import-salon` — полный импорт полигона salon; полигоны 1.0 загрузчиком (`bench/polygons.mjs`) и бенч против 0.21 (`bench/compare.bench.mjs`).

### Added — этап 6 (время, хранение, события, кэш, эксплуатация)
- История: `versions({ follow: true })` через смену id (`reclass`, `rekey`, колонка `moved`, индекс `log_moved`); глаголы `restore()` (последний снимок удалённого, перепроверка по текущему описанию, id прежний) и `purge({ confirm })` (только удалённые, запись `purge` под номером 1); `db.trimHistory(цель, момент)` — обрезка с записью `trim` (время версии 1, стык по хэшу).
- Смена ключа: глагол `rekey(patch)` и `db.rekeyClass(класс, ключ)` — новые id, перевод ссылок, рекурсия по связям с концом в ключе.
- Политика хранения истории (§2.11): `history: { all, daily, weekly, monthly, yearly, tz }` у класса и `up({ history })`; прореживание в `maintain()` пачками; законные пропуски в `verify()`.
- `db.verify({ data })` и `letopis verify`: законные разрывы (`purge`, `trim`, `reset`, прореживание), проверка данных, концов, арендаторов, владельцев и id всех строк; якорь.
- `db.maintain()` (сессии, коды, прореживание, очередь сигналов) под advisory-блокировкой, `connect({ maintain })`, `letopis maintain`.
- `db.reset({ level: 'sessions' | 'tenant' | 'all', confirm, tenant })` с флагом `allowReset`, правом `letopis.reset`, подтверждением; `all` — сид и новый ключ сервиса.
- `db.auth.purgeAccount()` — удаление аккаунта с предохранителями 0.21 и переходом владения.
- Подписка `db.watch({ from, classes })` по курсору (tx, seq) ниже горизонта, `cursor_expired`, `lag()`.
- Кэш результатов `.cache({ ttl })` и пометка класса `cache`; `db.cache.clear()`, `stats()`; `connect({ cache, listen })`.
- `up()` — оркестратор без Docker: ожидание и создание базы, PostgreSQL 18+ и UTF8, `fresh`, `upgrade` с миграциями `sql/migrate/`, свои сиды и ключ сервиса, `ANALYZE` без статистики; `up({ pglite })` — PGlite для разработки (решение 6 точки А; необязательные peer-зависимости `@electric-sql/pglite`, `@electric-sql/pglite-socket`); `db/apply.mjs`.
- `db.describe()`, `describeText()`, `letopis describe`; коды ошибок `not_deleted`, `reset_disabled`, `confirm_mismatch`; каталог ошибок в README §12.
- Тесты: `time`, `rekey`, `reset`, `verify`, `retention`, `watch`, `cache`, `maintain`, `up`, `telemetry`, `scenario-salon`; строки этапа 6 в `hash`, `load`, `balance`.

### Changed — этап 6
- Ревизия движка 4. `verify(p_data)` перенесён в `90-time.sql`; системный сид — функция `seed_system()`.
- Воскрешение, `restore`, `purge` и обрезка берут последнюю запись журнала id `for update`.
- Загрузчик в режиме истории пишет волну одной вставкой `insert … returning hash` (4000 волн — 6 с вместо 400 с).
- `acl_bump()` сохраняет остальные ключи служебной строки ключа (курсор прореживания).
- `compact()` — охранник с заменой `db.trimHistory`; `watch(cb)` — охранник с заменой `watch({ from })`.

### Removed
- Режим доверия загрузчика (`trust: true`, `--trust`) — решение владельца на контрольной точке А; охранник `removed`.

## [0.21.0] — 2026-08-23

### Added — no-history классы: `meta.history: false` (DDL_REVISION 2)

Класс, помеченный в `Schema.meta` флагом `history: false`, хранит **одну актуальную строку
на id**: новый AFTER INSERT триггер `entity_collapse` после каждой вставки физически удаляет
более старые версии этого id. Дефолт (`history` отсутствует или `true`) — прежнее поведение,
все версии копятся; фича строго opt-in, существующие схемы и сервисы не затронуты.

Зачем: у мутабельных статус-сущностей (очереди, outbox — статус живёт в `data`) история
версий делает jsonb-фильтры неселективными: GIN по `data` матчит каждую версию, что
когда-либо была в искомом статусе, и сканы растут O(вся история). Под `history:false`
фильтр матчит только актуальные строки — скан остаётся O(активных) при любом росте данных.

Механика:
- `entity_collapse` — AFTER INSERT (как `entity_notify`; collapse по алфавиту раньше —
  один NOTIFY на выжившую строку). In-place UPDATE не годится: Entity — гипертаблица по
  `updated` (перенос между чанками), а `entity_notify` слушает только INSERT.
- DELETE старых версий идёт под `letopis.purge='on'` (save+restore флага):
  `entity_delete` пропущен — без tombstone и каскада. Advisory-lock тем же ключом,
  что `entity_delete`/`purge`, сериализует конкурентные вставки одного id.
- `.delete()` под no-history оставляет один tombstone (его `updated` строго больше),
  `purge()` работает как прежде.
- Новая серверная функция `compact(partition, class) → bigint` — разовая чистка УЖЕ
  накопленной истории при переводе класса на `history:false` (оставить последнюю версию
  каждого id, вернуть число удалённых). Идемпотентна. После вызова — `ANALYZE "Entity"`.
- `ClassDef.history` в реестре; `.versions()`/`.asOf()` по no-history классу предупреждают
  в console.warn (один раз на класс+метод за процесс) — результат не отражает историю.

Накат на существующие схемы: `up({ upgrade: true })` или `node db/apply.mjs --upgrade`
(файл идемпотентен, данные целы); до наката `connect()` предупредит о ревизии (1 → 2).

- `test/no-history.test.ts` — 7 сцен: реестр, схлопывание, соседний history-класс,
  NOTIFY, tombstone, `compact()`, warning; суммарно 205 тестов.

## [0.20.3] — 2026-07-31

### Fixed — релиз доезжает до npm

0.20.2 опубликовался на GitHub, но в npm **не уехал**: шаг заметок падал, а из-за `set -e`
вместе с ним пропускался `npm publish`.

Причина оказалась не в правах, а в том, откуда GitHub берёт workflow: для события `release`
файл читается **из коммита, на который указывает тег**, а не из `main`. Тег `v0.20.2` был
создан до правки, поэтому все перевыпуски крутили старую версию шага — тот, что ходил в PR-API
и получал `Resource not accessible by integration`. Исправление доехало только с новым тегом.

Сам шаг переписан: тело релиза берётся из `lib/CHANGELOG.md` тем же `scripts/release-notes.mjs`,
которым собирается описание релизного PR. Зависимости от PR-API нет, из прав нужен только
`contents: write`. Релиз 0.20.2 удалён как не дошедший до npm — его содержимое здесь, ниже.

## [0.20.2] — 2026-07-31

### Changed — заметки релиза перестали дублироваться

Тело GitHub Release собиралось `git-cliff`-ом, то есть из заголовков коммитов — вместо
осмысленного описания. Теперь текст живёт в одном месте и переиспользуется по цепочке:

```
lib/CHANGELOG.md (руками) → описание PR → тело релиза → npm
```

- `release.yml` при публикации ставит в тело релиза **описание релизного PR** `dev→main`. PR
  находится по коммиту, на который указывает тег; не нашёлся или пуст — тело не трогается.
- Новый `lib/scripts/release-notes.mjs` печатает секцию `## [x.y.z]` **текущей** версии пакета —
  это и есть тело PR:
  `gh pr create … --body "$(cd lib && node scripts/release-notes.mjs)"`.
  Версия берётся из `package.json`, а не из аргумента: иначе можно выпустить заметки одной
  версии под тегом другой. Нет записи для версии — exit 1 с той же подсказкой, что у `check:docs`.
- `git-cliff` и `cliff.toml` удалены. После перехода на заметки из PR от них оставались только
  аннотация тега и подсказка про bump: первое даёт обычный `git log`, второе избыточно —
  забытый бамп и так виден (тег такой версии уже есть → шаг пропускается → релиза нет).
  Побочно: в job, который делает `npm publish`, больше нет стороннего экшена; из workflow
  осталось только first-party (`actions/checkout`, `actions/setup-node`).

- `release.yml` берёт тело релиза **тем же скриптом из CHANGELOG**, а не через PR-API. Первая
  попытка читала описание PR (`gh pr list/view`) и падала `Resource not accessible by
  integration` — GITHUB_TOKEN на release-событии не получает доступ к PR-API этого репозитория,
  и `pull-requests: read` не помог. Из-за `set -e` падал весь job, то есть `npm publish`
  пропускался. Теперь зависимости от PR нет: чекаут стоит на теге, значит CHANGELOG и
  package.json — ровно той версии, что публикуется; из прав нужен только `contents: write`.

Тег остался **аннотированным** — в сообщении список коммитов от предыдущего тега
(`git log --no-merges --pretty='- %s'`), так что `git show <tag>` показывает состав версии.
Шагов в workflow стало меньше: `tag` 3 (было 6), `release` 6 (было 8).

## [0.20.1] — 2026-07-31

### Fixed — движок схемы больше не отстаёт молча

`ddl.sql` растёт аддитивно внутри одной версии движка (в 0.19.0 так появились
`purge`/`purge_closure`/`purge_account`), а существующая схема этих правок **не получала**:
приложение обновляло пакет и падало сырым
`PostgresError: function "v1.booking".purge(...) does not exist`. Обнаружено смоук-тестом
опубликованного пакета на схеме, накатанной до 0.19.0.

- Последняя строка `ddl.sql` штампует метку `COMMENT ON SCHEMA … IS 'letopis ddl_revision=N'`
  (последней — чтобы метка не встала при частично применённом файле). `connect()` сверяет её
  с новой константой `DDL_REVISION` и **один раз на схему за процесс** предупреждает, называя
  команду апгрейда. Предупреждение, а не отказ: правки аддитивны.
- Апгрейд движка на месте: `up({ upgrade: true })` и `node db/apply.mjs … --upgrade`
  перекатывают **только** `ddl.sql` (сиды не трогаются). Безопасно, потому что файл
  идемпотентен — `CREATE OR REPLACE` у функций, `DROP IF EXISTS` + `CREATE` у триггеров,
  `IF NOT EXISTS` у таблиц/индексов. Механизм существовал, но был недостижим: `applySchema`
  при существующей схеме молча выходил.
- Ревизия ≠ версия схемы: несовместимая правка структуры таблиц по-прежнему означает смену
  `version` в имени схемы (`v1` → `v2`). README § 10.8a, грабля #18 в шпаргалке.

### Fixed — под `enforceAcl` каждый `db.as()` делал три SELECT вместо одного

Словарь `Resource`/`Rule` одинаков для всех субъектов, но снимался на каждый scope — то есть
в вебе (scope на HTTP-запрос) два лишних запроса к БД на каждый запрос приложения. Теперь
снимок берётся один раз на подключение и переиспользуется; per-scope остались чтение своего
аккаунта и компиляция энфорсера (один энфорсер = один субъект — иначе memo отдаст чужое
решение). Снимок сбрасывает `db.reloadSchema()`. Провал чтения не кэшируется.

### Added — проверки и воспроизводимость

- `check:docs` — десятая проверка: маркер `-- DDL_REVISION:` в `ddl.sql`, штамп `COMMENT` и
  константа в `types.ts` обязаны совпадать, а штамп — быть последним выражением файла.
- `release.yml` — смоук **артефакта** после публикации: пакет ставится из реестра в чистую
  папку, проверяются ESM-импорт, ключевые экспорты и наличие `dist`/`sql`/`scripts` в тарболе.
  Тесты гоняют `lib/src`, а в npm уезжает сборка — сломанные `exports`/`files` иначе
  обнаружил бы первый пользователь.
- `bench/tenants-seed.mjs` + `bench/isolation.bench.mjs` — многоарендаторный полигон
  (10 аккаунтов, перекос 50 %…0.3 %, 1 млн строк) и цена изоляции. Таблица README § 10.6
  была измерена временным скриптом; попутно из неё убрана колонка «без сужения» — это форма
  SQL, которой в публичном API нет.
- Тайминги README § 11 перенесены с проанализированного полигона точным сопоставлением по
  коду вызова (151 из 208; остальные — иллюстративные фрагменты, у них добавлена оговорка).
- Тесты: 198 (было 193 на 0.20.0). Новые — ревизия движка и апгрейд, `ANALYZE` при накате,
  кэш словаря ACL. Каждый проверен негативно.

### Changed — на каждое событие ровно одно действие в Actions

Тесты гонялись трижды на одном и том же коммите: прогон от push в `dev`, второй от
`pull_request` при открытии релизного PR и третий от push в `main` при merge. Причём на merge
`ci` и `tag` стартовали **одновременно** — тег мог встать раньше, чем закончатся тесты.

Контур приведён к одному действию на событие:

```
push dev            →  ci  (typecheck + check:docs + 198 тестов)
merge dev→main      →  tag (аннотированный тег из lib/package.json)
publish Release     →  release (описание из PR + npm publish + смоук артефакта)
```

- `ci.yml` — только `push: dev`. Ни `pull_request`, ни `push: main`: релизный PR и сам merge
  несут ТОТ ЖЕ коммит, что уже проверен на `dev` (ветка всегда пушится до PR). `concurrency` —
  быстрые последовательные пуши в `dev` отменяют предыдущий прогон.
- `tag.yml` — `push: main`, тегирует сразу: ждать нечего, тесты прошли на `dev`.
- убраны шаги `npm run build` + `npm pack` с выгрузкой артефакта: тарбол никто не забирал —
  `release.yml` публикует сам (`prepublishOnly` гоняет typecheck + build), а результат
  проверяется смоуком уже из реестра; компиляция дублировала шаг Typecheck. CI — 7 шагов.

**Остаётся настройкой репозитория:** branch protection на `main` с обязательной проверкой
`test`. Без неё запрет «не мерджить на красном» держится на дисциплине: у PR своей проверки
нет, гарантию даёт зелёный прогон того же SHA на `dev`.

### Changed — флоу релиза: тег с историей, заметки из PR, без сторонних экшенов

`tag.yml` ставит **аннотированный** тег: в сообщении — список коммитов от предыдущего тега,
поэтому `git show <tag>` и GitHub → Tags показывают состав версии без GitHub Release.

`release.yml` при публикации ставит в тело релиза **описание релизного PR** `dev→main`: оно
писалось осмысленно (что и почему, с замерами), в отличие от списка заголовков коммитов. PR
находится по коммиту, на который указывает тег; если PR не нашёлся или пуст — тело не трогается.

Источник версии — `lib/package.json`: тег обязан равняться тому, что уедет в npm. Забытый бамп
виден сразу — тег такой версии уже существует, шаг пропускается, релиза нет.

`git-cliff` и `cliff.toml` (заводились по образцу VP) удалены: после перехода на заметки из PR
от них оставались только аннотация тега и подсказка про bump — первое даёт обычный `git log`,
второе избыточно. Побочно ушла и зависимость от стороннего экшена в job, который публикует в npm.

## [0.20.0] — 2026-07-29

### Fixed — `ANALYZE` при накате схемы: чтения были медленнее на порядок

`up()` и `db/apply.mjs` теперь вызывают `ANALYZE "<схема>"."Entity"` после наката DDL и сидов.

`Entity` — гипертаблица: строки лежат в чанках, у родительской таблицы своих строк нет. Пока
`ANALYZE` по ней не прошёл, планировщик берёт дефолт «200 уникальных `id`». Ядро всех чтений
либы — semi-join с подзапросом кандидатов (`e.id IN (SELECT c.id FROM Entity c WHERE …)`), и на
такой оценке он выбирает `Nested Loop` вместо `Merge Semi Join`, с уходом хеша и сортировки на
диск. Замерено на полигоне 980k строк:

| Сцена | без статистики | после `ANALYZE` | |
|---|---|---|---|
| `count()` класса под изоляцией арендатора | 57.6 s | 3.2 s | ×18 |
| фильтр `rows` limit 100 по 440k | 1371 ms | 11 ms | ×126 |
| `count()` класса без фильтра | 2981 ms | 1373 ms | ×2.2 |

Тайминги README §14 и §9.2 перемерены на проанализированной базе. Своя массовая вставка
(`COPY`, миграция, генератор) требует `ANALYZE` вручную — это отдельная грабля в
`AGENT-CHEATSHEET.md` (#17) и новая секция README §14.1.

Заодно вычищен доковый дрейф в §14: строка «обход `запись→Мастер` по всему классу» показывала
≈6 с с версии 0.17.0, где полигон был 250 000 записей / 613 тыс. строк, и переезд на
440 006 / 980 328 её не обновил — настоящее значение ≈30 с. Стоимость этой сцены = `строки
внешнего шага × чанки` (одна проба — 0.924 мс / 80 буферов при 13 чанках), потому что
forward-hop идёт коррелированным `JOIN LATERAL` с пробой по всем чанкам. Первое объяснение
в §14 («планировщик недооценивает внешнюю сторону и не ставит `Memoize`») **снято как
неверное**: подстановка класса литералом и `SET enable_nestloop = off` план не меняют, дело в
самой форме — корреляция внутри подзапроса с `DISTINCT ON` не раскоррелируется и не
мемоизируется. Некоррелированный join измерен и хуже в 18 раз (561 с), так что форма
оставлена как есть; лечится стороной старта цепочки — `db.запись(id).Мастер()` 7.5 мс и
`db.Мастер(id).запись()` 11.7 мс против 30 с у обхода всего класса.

Попутно исправлен `bench/acl.bench.mjs`: его колонки были несравнимы — `base` шёл без изоляции
арендатора, а ACL-хендлы с ней, из-за чего бенч приписывал авторизации до 18× чужой цены.
Теперь все три режима с `enforceAccount: false`, и видно настоящее: **ACL бесплатен на всех
сценах** (отличия в пределах шума). Цена изоляции измеряется отдельно и зависит от доли
арендатора в классе — на 10-арендаторном полигоне она ускоряет чтение до 27× (README §10.6).

### BREAKING — арендатор стал свойством ВЫЗОВА: `db.as(account)`, опции `connect({ account })` больше нет

Из `ConnectOpts` **удалены `account` и `owner`**. Аккаунт на подключении — это модель
«одно соединение = один тенант», а для веб-приложения она неверна: пул общий, арендатор
меняется от запроса к запросу. Теперь подключение безличное, а идентичность даёт хендл:

```ts
const db = await connect({ dsn, schema })     // было: connect({ …, account: X })
const t  = await db.as(accountId)             // стало: имя вызова, хендл того же пула
await t.Клиент().rows()
```

`db.as(account, { owner? })` клонирует контекст на **том же пуле** (нового соединения не
открывает, SQL не шлёт), поэтому его нормально создавать на каждый HTTP-запрос. `close()`
по-прежнему один на пул. Батчи с корня в scope не наследуются: очередь планов, общая для
разных арендаторов, была бы утечкой записи.

Под `enforceAcl` **правила компилятся под субъекта scope** — у каждого `db.as()` свой
энфорсер. Это не оптимизация, а требование корректности: ключ memo в `acl.ts` — «класс +
операция», без аккаунта, так что переиспользование одного энфорсера двумя арендаторами
отдало бы второму решения первого. Закреплено тестом (`acl.test.ts`, «memo энфорсера не
течёт между scope одного пула»); проверено негативно — с общим энфорсером тест падает.

`enforceAccount` — **`true`** по умолчанию: чтения фильтруются по `account` scope-хендла,
записи к нему пришпилены. Забыть флаг было слишком легко, а цена забывчивости — чужие
строки в выдаче без всякой ошибки. Теперь и забыть `db.as()` нельзя: с безличного корня
чтение/запись бросают

```
letopis: enforceAccount is on — call db.as(account) to name the tenant of this call,
or connect({ enforceAccount: false }) for admin access
```

Админским и сервисным подключениям (миграции, отчёты по всем арендаторам, дев-скрипты)
нужен явный `connect({ …, enforceAccount: false })` — там колонку `account` закрывает
System-аккаунт схемы, как раньше.

Смысл модификатора `.account()` не изменился: это точечный фильтр/значение одного шага;
на scope-хендле чужое значение — ошибка `pinned`.

`enforceAcl` остаётся **`false`** (opt-in): включённый по умолчанию deny-by-default без
настроенных `Resource`/`Rule` давал бы пустые выборки. Вместо смены дефолта `connect()`
печатает предупреждение один раз на процесс: авторизация не проверяется — это должно быть
шумно, а не молча.

**Миграция.** `connect({ …, account: X })` → `(await connect({ … })).as(X)`;
`connect({ …, account: X, owner: Y })` → `.as(X, { owner: Y })`; подключения, которые
работали без `account` и должны видеть всё, — `connect({ …, enforceAccount: false })`.
`accounts.purge(id)` требует scoped-хендла: `(await db.as(caller)).accounts.purge(id)`.

### BREAKING — снят охранник `.link()`

`case 'link'` в цепочке удалён. Он затенял **реальный класс схемы**: в демо-домене `link`
(алиас `связь`) — абстрактный корень всех связок, и `db.Клиент(c).link()` падал
migration-ошибкой вместо обхода, хотя `db.link()` с корня работал. Теперь имя `link`
резолвится как класс на всех уровнях; зарезервированных имён 52 (`link` ушло, `as` пришло).
Совместимость со снесённым в 0.15.0 методом `.link()` принесена в жертву достижимости
класса — при обращении к нему теперь будет обычная ошибка пути, а не подсказка миграции.
Остальные migration-охранники (`execute()`, `set(data)`, слот `.delete()`,
`batch.execute()`) не тронуты: они не затеняют классов.

### Added — тест паритета клиент ↔ триггер БД

`test/parity.test.ts`: правило концов связей реализовано дважды — в plpgsql
(`entity_check`) и в TypeScript (`write.validate`), и до сих пор ничто не проверяло, что
реализации не разошлись. Теперь каждый кейс исполняется двумя путями (через либу и голым
`INSERT` в `Entity`), и утверждается одинаковое решение: abstract-класс, неизвестный
класс, отсутствующий обязательный конец, посторонняя связь, ключ `links` не-класс,
союз ролей, отсутствие optional-конца. Тест не привязан к схеме потребителя — проверяется
само правило, одно для всех схем.

Отдельным кейсом закреплена **известная асимметрия**: валидация данных по `attributes`
живёт только в либе (fastest-validator нельзя запустить в plpgsql), поэтому голый SQL
структурный мусор в `data` принимает. Если это изменится — тест упадёт и потребует
поправить README §2.

### BREAKING — чтение стало полиморфным по иерархии классов

Шаг цепочки по родительскому классу теперь отдаёт **объединение с потомками любой глубины**
(как и права ACL наследуются по иерархии). Раньше фильтр шёл по точной колонке `class`,
поэтому abstract-классы молча возвращали пусто, а родитель не видел потомков:

- `db.Контрагент()` (`Person`, abstract): было `0` → стало `Мастер` + `Клиент`;
- `db.связь()` (`link`, abstract): было `0` → стало все классы-связки;
- `db.окно()` (`slot`, конкретный, потомок `booking`): в демо-полигоне было `54 005` →
  стало `494 008`.

**Что нужно проверить в своём коде.** Если наследование у вас — переиспользование
`attributes`, а не «is-a» для выборки, добавьте **`.exact()`** на шаг: он возвращает
одиночный класс. Ровно этот случай в демо-домене — `запись` наследует `окно` (интервал и
правило v5-id), но смена ≠ бронь, поэтому «смены мастера» теперь
`db.Мастер(id).окно().exact()`. На классе без потомков `.exact()` — no-op.

- **Идентичность сущности в полиморфной выборке — пара `(class, id)`**: `DISTINCT ON`,
  подзапрос кандидатов и join истории в `versions()` переведены на неё; `Row.class`
  показывает конкретный класс строки.
- **Ключи `Entity.links` конкретны**, поэтому обходы (forward/reverse/`deep`) берут ключ
  из колонки `class` строки, а не из литерала родителя.
- **ACL решается по конкретному классу каждой строки.** `deny` на потомке больше не
  обходится шагом по родителю: запрещённые классы выпадают из выборки, у каждого
  разрешённого действует его собственный row-предикат; отказ шага целиком — только если
  запрещено всё семейство. Покрыто `test/acl.test.ts` (2 новых теста).
- **Запись полиморфной не бывает**: `create()` пишет строго в свой класс (в abstract —
  `class "X" is abstract`); `update()`/`delete()`/`purge()` работают со строками в их
  собственных классах.
- `exact` добавлено в зарезервированные имена классов (52).

Ревизия документации на пригодность для ИИ-агента: устранён дрейф между доками и кодом,
добавлен агентский слой и автопроверки, чтобы дрейф не возвращался.

### Fixed — кодоген `scripts/gen-types.mjs` выдавал мёртвый API

- Фасад `TypedChain` содержал **`execute()`** (снесён в 0.11.0) и **старый глагол записи
  `set(data)`** (снесён в 0.16.0) — оба бросают в рантайме; не было `run`/`create`/`update`/
  `purge`/`withDeleted`/`deep`/агрегаций/слотов. Индекс-сигнатура `[className: string]: unknown`
  глушила любую ошибку компилятора. Слот-сеттер `.Класс.set(target)` — жив, он ни при чём.
- `attributes` **не наследовались** по `ancestors`: `StaffData` шёл без `name`/`phone`
  от `Person`, т.е. сгенерированные типы отвергали код из README §15.
- Теперь: полная поверхность `ChainCore`, шаги по классам типизированы (опечатка в имени
  класса — ошибка компиляции), слоты выведены из `Schema.links` (`unset()` только у optional),
  два фасада — `TypedDb` (строгий) и `TypedFullDb` (+ `begin`/`batch`/`auth`/`acl`/таблицы).
- Гвард: `test/wave2.test.ts` проверяет форму фасада, отсутствие снесённых имён и
  **компилирует** сгенерированный `.d.ts` (валидный код проходит, `set()`/`execute()`/
  опечатки — ошибка `tsc`).

### Added — зарезервированные имена классов

- **52 имени** разбирается Proxy до резолва класса, причём в двух формах: `case`-метки
  switch'ей (`count`, `sort`, `account`, `as`, `set`, `size`, …) **и** ранние `if (prop === …)`
  — гашение `then` во всех трёх Proxy и фасады корня `db` (`schema`, `auth`, `acl`, `accounts`,
  `credentials`, `resources`, `rules`). Класс с таким `id`/`alias` недостижим как шаг под этим
  именем; раньше это нигде не было записано, хотя коллизия живёт в самом демо-сиде (класс `link`).
- `RESERVED_CLASS_NAMES` / `reservedNamesOf()` в `types.ts`; `db.schema.define()` **отказывает**
  на таком имени; `loadRegistry` предупреждает (один раз на схему+класс за процесс, не throw —
  иначе демо-сид ронял бы `up()`); `gen-types` не выдаёт таких шагов; таблица в README §3.

### Added — агентский слой и автопроверки

- **`scripts/check-docs.mjs`** (`npm run check:docs`, шаг в CI после typecheck) — 8 проверок:
  версия ↔ CHANGELOG, мёртвые ссылки, список тестов в README §16, счётчики классов в сидах,
  codescribe-целостность (парность маркеров, `M-*` ↔ файл, `M-*` → `V-M-*`), актуальность
  `docs/api-contract.json`, зарезервированные имена (код ↔ константа ↔ README), синтаксис и
  импорты `bench/*.mjs`. БД не нужна.
- **`scripts/gen-api-contract.mjs`** → `docs/api-contract.json`: машиночитаемый контракт
  (экспорты, поверхность цепочки, снесённые имена с версией и заменой, каталог ошибок,
  зарезервированные имена). Генерируется из исходников, `--check` падает при устаревании.
- Корневой `README.md`, `AGENT-CHEATSHEET.md` (рабочий цикл + 18 граблей), `LICENSE` (MIT),
  `engines: node >= 20`, таблица статусов корневых доков в `AGENTS.md`.
- Шпаргалка проверена двумя приёмочными прогонами «агент видит только её»: первый дал
  3 падения рантайма и 4 пробела, после правок второй прошёл сценарий с первого раза без
  ошибок и догадок. Закрыто по итогам: шаблон сида с маркером `<SCHEMA-NAME>` и точными
  колонками (`Account.categories text[]`, а не `category` — было написано неверно), форма
  `Row` (атрибуты в `row.data`, иначе молчаливый `undefined`), определение LINK-класса и его
  концов, таблица фасадов `db`, `fastest-validator` как язык `attributes`, партиция
  по умолчанию, идемпотентность `up()` по docker-пробе и по схеме, радиус `fresh: true`
  (только `DROP SCHEMA` целевой схемы), `versions()` сам включает tombstone, ключи `Path`
  (имя как в цепочке; порядок не совпадает с обходом), форма `ClassDef` в `db.registry`,
  замыкание в результате `delete`/`purge`.
- `lib/README.md` §11.1a: `opts.dsn` — docker-шаги решает живая проба postgres, а не имя
  хоста (прежняя формулировка «хост не localhost» была неточной).

### Fixed — противоречия и устаревшие факты в документации

- Утверждение «реестр классов фиксируется до нового `connect()`» противоречило
  `db.reloadSchema()` — исправлено в README (§11.1, §11.10, §9.2), `acl.ts`, `types.ts`;
  добавлена таблица «`db.reloadSchema()` vs `db.acl.reload()` — разные подсистемы».
- JSDoc точки входа `index.ts` показывал `schema: 'booking'` (нужно полное `'v1.booking'`)
  и несуществующий алиас `Сотрудник`.
- `AGENTS.md` / `requirements.xml` / `verification-plan.xml` заявляли отсутствие юнит-теста
  M-ACL — `test/acl.test.ts` существовал раньше, чем эти доки.
- Формат имени схемы `<schema>.v<version>` → `v<version>.<schema>`; 5 живых ссылок на
  снесённый `SALON.md`; `wave5` в списке тестов; «19 классов» в заголовке сида при 20 INSERT-ах;
  устаревшие LOC и дублированный semver убраны (нечему дрейфовать); `RESEARCH.md` помечен
  HISTORICAL; ранние дизайн-файлы `schema.booking.md` / `.json` удалены — они описывали
  13 HUB + 11 LINK и класс `Contragent`, которых в реальном сиде нет, и могли быть приняты
  за схему проекта (истина — `lib/sql/seed.booking.sql`).
- README: `npm install letopis`, разведены semver пакета и `opts.version` (версия DDL-схемы),
  `####`-блоки для `uuidv5`/`uuidv7`/`LETOPIS_NS` с формулой v5-id как публичным контрактом,
  предупреждения про `seeds` по умолчанию и про `.purge()` на живой сущности (`[]`, не ошибка).

### Changed

- `connect()` на схему без таблицы `Schema` даёт адресную ошибку со списком схем letopis
  этой БД вместо сырой `42P01` (типовая ошибка — базовое имя вместо `vN.имя`).
- `prepublishOnly` = `typecheck && check:docs && build`; `LICENSE` включён в `files`.

## [0.19.0] — 2026-07-14

### Added — физический purge (hard-erase) + живой подхват правок схемы

- **`.purge({ confirm })`** — необратимый физический снос уже логически удалённой (tombstone)
  сущности + всего поддерева по `links` (все версии). Двухфазно: живую не трогает (сначала
  `.delete()`); без `confirm` — dry-превью замыкания. Внутри — серверная `purge()`:
  `SET LOCAL letopis.purge='on'` отключает append-only-триггер через `WHEN`-условие → плоский
  `DELETE` (детерминированно, без `TM_SelfModified`).
- **`.withDeleted()`** — включить удалённые (tombstone) в выдачу последнего шага; снимает ТОЛЬКО
  фильтр `deleted`, изоляция арендатора (`enforceAccount`) и ACL (`enforceAcl`) действуют.
- **`db.accounts.purge(id)`** — полный офбординг тенанта: физ. снос всех Entity (`account|owner`)
  + сам Account (Credential — FK-каскад). Гарды: только Owner/System, не последний Owner, не свой аккаунт.
- **`db.reloadSchema()` / `db.schema.define(def)`** — правка определений классов простым SQL в
  таблице `Schema` подхватывается без реконнекта (пересборка registry + ACL-резолвера).

### Changed — DDL (требует наката `ddl.sql` на существующие схемы)

- `entity_delete` получил `WHEN (current_setting('letopis.purge', true) IS DISTINCT FROM 'on')` —
  обычный путь (tombstone + каскад) неизменен; под флагом триггер пропускается для физ-сноса.
- Новые серверные функции: `purge_closure(partition,class,ids[])`,
  `purge(partition,class,id[,dry]) RETURNS SETOF Entity`, `purge_account(id)`.

### Notes

- Голый повторный `DELETE` надгробия БЕЗ флага остаётся no-op (safety-инвариант жив).
- Тесты: новый `test/wave5.test.ts` (13 кейсов P1/P2) — весь набор 181/181 зелёный.

## [0.18.1] — 2026-07-13

### Fixed — упаковка: CLI-скрипты в npm-пакете

- **`package.json` `files` += `"scripts"`**: `scripts/schema-sync.mjs` (миграция классов)
  и `scripts/gen-types.mjs` (TS-типы из Schema) теперь входят в npm-тарбол — раньше
  документировались в README, но в пакет не попадали (жили только в git-репо). Проверено
  `npm pack --dry-run`. Оба скрипта самодостаточны (зависимости `postgres` +
  `fastest-validator`, `tsx` не нужен). Корневые `db/apply.mjs` / `db/policies.mjs`
  остаются repo-only (лежат выше пакета `lib/`) — в README помечены как таковые, накат
  в установке делает `up()`.

### Added — README: обзор фич + инструкция «своя схема с нуля»

- **Блок «Возможности»** в начале README — сгруппированный обзор всех возможностей
  библиотеки (хранилище, схема, чтение, запись, история, auth/ACL, эксплуатация) со
  ссылками на разделы.
- **§1.1 «Своя схема с нуля + всё в контейнере одной командой»**: пошаговая инструкция —
  сид домена (System-аккаунт + классы) → `up({ seeds })` (контейнер + база + схема +
  connect) → первые данные; гейты (`has no classes`, `Entity.account NOT NULL`),
  изолированное окружение, prod / managed-PG путь.
- **§3.4 «Примеры схем из таблицы Schema»**: DDL таблицы `Schema`, формат строки-класса,
  4 разобранных примера (вложенный object, наследуемый v5-id, союз + optional, record /
  мультивалюта) и таблица всех 20 классов демо-домена booking с типовым вызовом.

## [0.18.0] — 2026-07-13

### Added — генератор id берёт default поля из Schema

- **`v5Id` подставляет default необязательного from-поля** (`lib/src/write.ts`): если
  поле из `attributes.id.from` не передано в `create`, id считается из его `default`
  (объект-правило `{default}` или DSL `'…|default:X'`). Раньше отсутствие from-поля
  роняло `needs scalar data field`. Теперь необязательное поле участвует в
  детерминированном id прозрачно — единственная правка ядра библиотеки в этом релизе.

### Changed — цена каталога: отдельный класс `цена` (варианты + мультивалюта)

Демо-домен booking: у `Элемент` (Услуга/Товар/Комплекс) убрано скалярное поле `price`;
цена вынесена в новый LINK-класс.

- **`price·цена` (LINK)** `[ {Услуга|Товар|Комплекс} ]`: `note` (string, default
  `'базовая'`) + `amounts` (record<валюта, число>, валюта — enum RUB/USD/EUR/AED).
  `id = v5(элемент, note)`. У элемента несколько вариантов цены «по пожеланиям
  клиента» (базовая / с дизайном / …), каждый — своя строка.
- **Зачем не поле-массив:** массив в `data` при `update` заменяется целиком (точечно
  не поправить, гонки теряют правки, по цене не искать). Отдельные строки-варианты +
  record внутри дают точечную правку одной валюты (record мержится по ключам), поиск
  (`db.цена({amounts:{RUB:lte(2000)}}).Услуга()`), историю и версии каждого варианта.
- **v5-default в деле:** `db.Услуга(s).цена().create({amounts:{RUB:1500}})` без `note`
  → `note='базовая'`, id детерминирован; повтор без note → та же строка (идемпотентно),
  `amounts` домерживается точечно.
- Тесты/бенчи/полигоны/доки переведены на класс `цена`; `idgen.test.ts` — новый кейс
  «v5 берёт default из Schema».
- **Единый демо-полигон `v1.salondemo`** (`bench/salon-seed.mjs`): тесты быстродействия,
  API Reference (`bench/api-reference-demo.mjs`) и статья (`bench/salon-article-demo.mjs`,
  `bench/article-demo.mjs`) читают ОДИН полигон (~980k строк), мутируя лишь свои демо-сущности
  (непересекающиеся префиксы `00000900`/`00000000-09xx`/`00000902`); `v1.article` упразднён.

### Fixed — keyset-пагинация стабильна при неуникальном sort-поле

- **`orderExpr` добавляет `id` вторым ключом `ORDER BY`** (`lib/src/sql.ts`) тем же
  направлением, что кортеж `(sortExpr, id)` в `.after()`. Раньше внешний `ORDER BY`
  сортировал только по sort-полю: при неуникальных значениях (тысячи записей с одним
  `updated`) страницы keyset перекрывались. Теперь `.sort()+.after()` даёт непересекающиеся
  страницы на любом поле (id — стабильный tiebreaker); подтверждено на 440k записей с
  совпадающим `updated`. Вторая (и последняя) правка ядра в релизе.

### Changed — полигон-витрина: выразительный `salon-seed`

- **`bench/salon-seed.mjs` обогащён** ради наглядности API Reference/статьи: папки —
  дерево 3 уровней (Каталог→Мужской/Женский зал→Борода и усы→Уход) вместо плоского
  списка; навыки — каждый мастер умеет 2–5 РАЗНЫХ услуг (~1260 осмысленных вместо ~3000
  вырожденных на одну услугу); цены комплексов с разбросом по оргу (топ прайса различим);
  клиентам розданы теги `vip`/`telegram` (`has/hasAny/hasAll` = 400/800/100); части услуг
  дан явный `description: null` (`isNull()` ≠ `exists(false)`).
- **§11 API Reference и SALON.md перегнаны построчно** под обогащённый полигон: имена
  сущностей, числа-результаты и тайминги сняты живым прогоном воспроизводителей; keyset-
  пример показывает пересечение страниц 0.

## [0.17.0] — 2026-07-12

### Changed — BREAKING: демо-домен booking переделан (позитивная доступность)

Библиотека не изменилась — переделан демо-домен booking (19 классов вместо 16;
источник правды — сид `lib/sql/seed.booking.sql`) и всё, что на нём стоит:
тесты, бенчи, полигоны, доки. Промежуточные дизайн-файлы `schema.booking.v2.*`
удалены из корня; `gen-seed.mjs` упразднён (сид редактируется напрямую).

- **Новые HUB**: `Person·Контрагент` (абстракт: `name`+`phone`, наследуют
  Мастер/Клиент), `Location·Локация`, `Element·Элемент` (абстрактная каталожная
  единица: `name`/`price` + правило `id = v5(Org, name)` объявлены ОДИН раз,
  наследуются Услугой/Товаром/Комплексом), `Product·Товар`.
- **Смена категории**: Окно и Запись из HUB стали LINK:
  - `slot·окно [Staff, Location, Schedule] {start_datetime, end_datetime}` —
    интервал доступности мастера (смена), `id = v5(Staff, start_datetime)`;
  - `booking·запись` — **наследник окна** (`ancestor: slot`): интервал и
    v5-правило id приходят по наследству, свои концы — предмет-союз
    `Service|Product|Complex` + `Customer?`. Двойная бронь мертва самим id
    записи; окно и запись на одно время сосуществуют (classId в формуле).
- **Инверсия модели доступности**: негативная (Slot-сетка + busy off/hold/booking
  + shift-ростер) → **позитивная** (окно есть = мастер доступен; свободно =
  внутри окна и нет пересекающейся записи). Классы `busy`, `shift`, `item`,
  HUB `Slot`/`Booking` — удалены.
- **Запись самодостаточна**: сама несёт интервал (длинная услуга = один интервал,
  мульти-окна не нужны), предмет и клиента. «4 руки» = две записи. Перенос =
  пересоздание (id жёстко держит пару мастер+старт). Отмена = tombstone-delete;
  повторная бронь пары воскрешает id с историей. Статусы
  (created/…/no_show), source, total, qty и снимок цены — удалены: история —
  версии, цена — из предмета (`asOf` для задним числом).
- **Каталог**: принадлежность папке — LINK `content·содержимое [Folder, союз]`
  (M:N + order) вместо Folder-конца; состав комплекса `compo·состав` принимает
  союз `Service|Product`; вложенность папок осталась HUB-концом `Folder⤴`.
  `skill·навык` сужен до `[Staff, Service]` (+`level`) — умение комплекса
  вычислимо по составу. Новый `address·адрес [Staff, Location]`.
- **Упрощения атрибутов**: `price` — число (record по валютам удалён),
  `Schedule {name, year, month}` (месячная модель), у Мастера/Клиента общие
  поля уехали в Контрагента; `Complex` переопределяет унаследованный `price`
  в `optional` (демонстрация «замена правила целиком»).
- Тесты переписаны под модель (**167 тестов**, было 165): `idgen.test.ts` —
  наследование v5-правила через два уровня (booking→slot→link, DeluxeBooking),
  v5 из пары концов (адрес) и конца+поля (запись); `real-life.test.ts` — сцены
  переноса-пересоздания, воскрешения id, no-show пометкой; `salon.test.ts` —
  21 акт на новой модели; has/hasAny/hasAll переехали на колонку tags
  (массивов в data демо-схемы больше нет).
- Полигон `v1.salondemo` (~1M строк) пересеян генератором
  новой модели; SALON.md, README §3, TESTPLAN.md — перегнаны с живых прогонов.

## [0.16.0] — 2026-07-12

### Changed — BREAKING: глаголы записи create/update, слот unset, id считает Schema

- **`set()` разбит на `create()` / `update()`** — мина «`Класс()` → INSERT,
  `Класс({})` → UPDATE всех» мертва, намерение всегда явное:
  - **`create(data?)`** — INSERT; известный id (шаг `Класс(id)`, `data.id` или
    вычисленный v5) уже существует → новая версия (идемпотентный create,
    REST-PUT семантика). Фильтр-объект перед create — ошибка ПОСТРОЕНИЯ
    (`create() takes no filter`); create на pivot-шаге — ошибка.
  - **`update(data?)`** — новая версия КАЖДОГО найденного путём;
    `Класс()` ≡ `Класс({})` — «все в границах контекста»; не найдено → `[]`,
    update НИКОГДА не создаёт.
  - `set()` бросает подсказку `set() split into create()/update() (0.16.0)`.
- **Слот-снятие переименовано: `.Класс.delete()` → `.Класс.unset()`** — развели
  «удалить сущность» (`delete()`) и «снять конец связи» (`unset()`); старое имя
  бросает подсказку. Слот теперь требует глагол записи ПЕРЕД собой:
  `…create(…).Класс.set(x)` / `…update(…).Класс.unset()`; слот без операции —
  ошибка `link slot needs a write` (раньше слот молча создавал `set({})`).
- **Генерация id по Schema** — `attributes.id`:
  - `"uuid"` / `{type:'uuid'}` → **v4** (random, как раньше — дефолт);
  - `{type:'uuid', generate: 7}` → **v7** (unix-время в старших битах — вставки
    ложатся в хвост btree-индекса);
  - `{type:'uuid', generate: 5, from:[…]}` → **v5, детерминированный**:
    `uuidv5("pgSchema:partition:класс:значения from")`; `from` — имена
    ОБЯЗАТЕЛЬНЫХ концов `Schema.links` (класс или полное имя союза
    `'Service|Complex'`; значение — id конца) и/или скалярных полей `data`.
    Явный id у v5-класса запрещён (`computes id`). Свойства: **create
    идемпотентен** (та же комбинация → та же сущность, дубль невозможен даже в
    гонке — двойная бронь мертва на уровне схемы) и **id известен ДО создания**
    (формула открыта; namespace letopis `c7a2f9d4-3b61-4e8a-9f05-8d2c1e6b7a90`).
  - Батч: multi-VALUES-склейка для v5-классов отключена (id нужны концы) —
    такие планы исполняются поштучно, семантика та же.
- **Наследование attributes по иерархии Schema**: при загрузке реестра attributes
  класса собираются по цепочке `ancestor` — потомок ПОВЕРХ предка, переопределение
  поля = замена правила целиком (не слияние). Правило `id` (генерация) наследуется
  так же; `links` НЕ наследуются (концы объявляются каждым классом). Валидатор и
  fieldTypes компилируются из слитых attributes.
- **Демо-схема booking целиком на generate** — с наследованием: `Entity` и `link`
  объявляют дефолт `{generate: 7}`, v7-классы (Org/Staff/Folder/Customer/Schedule/
  Booking/item) наследуют его без собственного правила; v5-классы переопределяют:
  `busy ← v5(Slot, Staff)`; `skill ← v5(Staff, Service|Complex)`;
  `shift ← v5(Schedule, Staff)`; `compo ← v5(Complex, Service)`;
  `Slot ← v5(Schedule, data.start)`; `Service`/`Complex` ← `v5(Org, data.name)`
  (имя уникально в организации). Полигон `v1.salondemo` обновлён
  на месте (UPDATE Schema; данные нетронуты).
- Тесты мигрированы (все `set`→`create`/`update`, слот `.delete`→`.unset`,
  фикс-id v5-классов → вычисляемые); новый **`test/idgen.test.ts`** — генерация
  id на боевых классах Schema (v4/v7/v5 из поля и концов, гонка без локов,
  наследование attributes/id-правила, схема-гарды). SALON.md и демо-полигон
  перегнаны на 0.16.0. Итого **165 тестов**.

## [0.15.0] — 2026-07-12

### Changed — BREAKING: единый закон пути, слоты связей, pivot, entity()
- **Один закон навигации для чтения И записи**: цепочка всегда подчиняется переходам
  `Schema.links`; недопустимый переход — ошибка СИНХРОННО при построении (не в терминале).
  Мультиродительский «контекст-сбор» через невалидные HUB→HUB прыжки удалён.
- **Слоты связей** вместо `.link()`: конец связки задаётся `.Класс.set(target)` ПОСЛЕ
  `.set(данные)` — свойство-класс БЕЗ вызова. Владелец создаваемой связки — из валидного
  пути, прочие концы — слотами. `target` = id | Row | **вложенная цепочка** (исполняется в
  той же транзакции, обязана дать ровно одну сущность класса конца — «создать И привязать»).
  `.Класс.delete()` снимает optional-конец; союз-конец `[A|B]` замещается слотом целиком.
  **`.link()` УДАЛЁН** (бросает подсказку).
- **pivot**: повтор LINK-класса в пути — возврат к тому же узлу (ветвление к другому концу
  + дофильтровка AND). `db.Запись(з).позиция().Услуга(у).позиция().Сотрудник(вася)` —
  «позиции записи з с услугой у у мастера вася» одной цепочкой.
- **`entity(x)`** (Chain и db): вставить узел-переменную/паттерн (`db.позиция()`) или Row в
  путь; та же переменная повторно — явный pivot; `db.entity(row).…` — старт с готовой строки.
- Тесты мигрированы на слоты; **`test/salon.test.ts`** — тест-план «работа салона»
  (21 акт), покрывающий ВСЕ 145 публичных точек API + матрица покрытия. Итого 153 теста.

## [0.14.0] — 2026-07-12

### Changed — Schema.links v2: концы связей объектами
- **Конец связи — объект**: `{"class":"Org","cardinality":1}` /
  `{"classes":["Service","Complex"],"cardinality":1}` (союз ролей) /
  `{"class":"Staff","optional":true,…}`. `'Entity'`-полиморф в новых схемах не
  используется — классы концов называются явно. **Колонка `Schema.links` — `jsonb`**
  (настоящий массив объектов; в новых схемах). Старые схемы с `text[]` читаются тем же
  кодом по прежним правилам (legacy-строки `'Org'`, `'Entity'`-полиморф).
- **Валидация строгая на двух уровнях** (либа `write.ts` + БД-триггер
  `entity_check`): жадный матчинг ключей `Entity.links` по порядку объявления
  концов; обязательный конец без ключа → `requires end "Service|Complex"`;
  связь вне концов → `has stray link(s)` (раньше лишние молчали). Голый SQL
  мимо либы ловится триггером так же.
- **Демо-домен уточнён**: `позиция = [Запись, {Услуга|Комплекс}, Сотрудник?]` —
  три конца, владелец строго Запись; состав комплекса — новый LINK-класс
  **`compo`/«состав» = [Комплекс, Услуга]** (раньше ездил на позиции);
  `навык = [Сотрудник, {Услуга|Комплекс}]`; `занятость = [Сотрудник, Окно, Запись?]`
  (третий конец легализован — раньше жил контрабандой); `Запись = [Клиент?]`
  (ручная бронь без клиента). `cardinality` — зарезервировано, пока не проверяется.
- Демо-полигон мигрирован НА МЕСТЕ (ALTER links → jsonb + apply поверх):
  данные Entity нетронуты (1 112 952), схема идентична booking.
- `lib/scripts/gen-seed.mjs` — сид Schema теперь реально генерится из
  `schema.booking.v2.json` (комментарий «файл сгенерирован» стал правдой);
  `schema-sync` сравнивает концы канонически (объект ⇔ JSON-текст в text[]).

## [0.13.0] — 2026-07-11

### Added — `up()`: одна точка входа
- **`up(opts): Promise<EntityDb>`** — от пустой машины до готового `db` одной функцией:
  probe `dsn` (живой postgres — docker пропускается: CI-сервисы, внешние БД) → docker
  ensure через CLI (`inspect`/`build` из пакованного Dockerfile/`run`/`start`) → ожидание
  готовности PG + Redis → автосоздание базы из `dsn` (3D000) → версионная схема
  `"v<version>.<schema>"` из шаблонов пакета (маркер `"<SCHEMA-NAME>"`) → сквозной
  `connect()`. Идемпотентно на каждом шаге; `fresh: true` — дроп схемы и накат заново;
  `seeds: string[] | false` — свои сиды вместо демо. Живые тайминги: с нуля
  (build+initdb+apply) 7.4 s, `docker start` 1.2 s, всё готово ~110 ms.
- **Данные PG — на хосте**: контейнер поднимается с named volume **`letopis-pgdata`**
  (кроссплатформенно, переживает пересоздание контейнера; физически — внутри
  docker-диска WSL2/ext4), `dataDir: '/path'` — bind mount папки (на Windows/NTFS —
  на свой риск). Redis без персиста — сессии эфемерны.
- SQL-шаблоны и Dockerfile теперь **пакуются в npm** (`lib/sql/`, `lib/docker/`,
  `files += sql, docker`) — `up()` работает у любого потребителя пакета из коробки.

### Changed
- Dev-контейнер переименован: образ `clockz-db` → **`letopis-db`**, контейнер
  `clockz-timescale` → **`letopis-timescale`** (данные перенесены дампом, демо-полигон
  1 112 952 строк цел).
- Шаблоны переехали `db/*.sql` → `lib/sql/`, докер-файлы `db/docker/` → `lib/docker/`;
  `db/apply.mjs` остался CLI-обёрткой и читает шаблоны из `lib/sql/`.

## [0.12.0] — 2026-07-11

### Changed — BREAKING: шаблон SQL + версия движка в имени схемы
- **SQL-шаблоны (`db/ddl.sql`, сиды) держат маркер `"<SCHEMA-NAME>"`** вместо реального
  имени: подстановка тотальная и безопасна by construction — jsonb-литералы (`'booking'`
  в enum, ключи settings) совпасть с маркером не могут (старый text-replace по живому
  имени уже кусался).
- **`db/apply.mjs`: обязательный `--version=N`** (целое ≥ 1, версия ДВИЖКА — бамп руками
  при breaking-изменении DDL); итоговая PG-схема — **`vN.<имя>`**: `--schema=booking
  --version=1` → `"v1.booking"` (точка в имени — валидный идентификатор в кавычках;
  v1 и v2 живут в БД рядом). `--schema` принимает базовое имя без точек.
- **`connect({ schema })` принимает ПОЛНОЕ имя** (`'v1.booking'`) — либа префикс не
  достраивает и о версиях не знает. Канал `pg_notify`/LISTEN = полное имя схемы
  (`pg_notify('v1.booking', …)` — строковый литерал; LISTEN-идентификатор postgres.js
  кавычит сам).
- Все тестовые/бенч-схемы переехали: `v1.booking`, `v1.acl`, `v1.depth`,
  `v1.plan`, `v1.wave4`, `v1.bench`; безверсионные дропнуты.

## [0.11.0] — 2026-07-11

### Changed — BREAKING: цепочка = план, операции = звенья
- **`.set(data?)` / `.delete(opts?)` / `.anonymize(fields)` возвращают ЦЕПОЧКУ** (Chain),
  а не исполняются сами: операция применяется к шагу, к которому приклеена точкой;
  **исполняет терминал** (`rows/first/ids/count/run/versions/агрегации`) — весь план
  **одной транзакцией** (deny/валидация любого сегмента откатывает всё). Голый
  `await …set(…)` без терминала больше НЕ пишет (цепочка не thenable). Миграция:
  `await db.X(id).set({…})` → `await db.X(id).set({…}).rows()`.
- **Продолжение цепочки — от результата операции** (fan-out по строкам):
  `db.Клиент({vip: true}).set({bonus: 500}).Запись().delete({confirm: true}).rows()` —
  обновить всех vip и снести записи каждого. Повторная операция без шага — к тем же
  строкам: `X(id).set({a}).set({b}).rows()` — две версии подряд.
- **`execute()` → `run()`** (пути; то же у батча: `batch.execute()` → `batch.run()`);
  старые имена бросают понятную ошибку.
- **`delete({ confirm: true })` — удалить; БЕЗ confirm — превью**: терминал возвращает
  кандидатов (цели + каскад), БД не тронута.
- **Пост-довесы связей удалены** (`set({}).Окно(w)`, z-форма, тип `SetChain`): имя класса
  после операции — переход-шаг. Связи — контекст-шагами до операции; для значения связи
  БЕЗ участия в фильтре целей — новый модификатор **`.link(Класс, target)`**:
  `tr.Запись(b).позиция({}).link('Сотрудник', новый).set({}).rows()`.
- Ошибки записи (ValidationError, abstract, context step, acl) летят из терминала (async).
- В батче `await …set(…)` больше не возвращает номер очереди (план в очереди; Chain).
- Модификатор шага сразу после операции — ошибка `step modifier after set()`.

## [0.10.0] — 2026-07-11

### Added
- **ACL по Resource/Rule** (формат согласован повторно, закрыт последний гэп RESEARCH.md):
  - `db.acl.check(account, endpoint)` — legacy-семантика 1:1: субъект-группы по
    `Account.categories` (`{A,B}` / `!{A,B}` / NULL), маски эндпоинтов (`*`, `{a,b}`),
    победа ровно одного правила (max weight, при равенстве deny), без правил — deny.
  - **Операции над данными = категории ресурсов `READ`/`WRITE`/`DELETE`**; pattern —
    **шаблон строки Entity**: реальные колонки (`class`, `owner`, `account`, `tags`,
    `data`, `links`…) с литералами или `"$account"` (подставляется динамически);
    `class`-маска действует на потомков (lineage). Никаких выдуманных полей.
  - `db.acl.checkData(account, class, op)` → `{allow, filter?}` — filter = остаточный
    шаблон строк победившего правила с подставленным `$account`.
  - **`connect({ account, enforceAcl: true })`**: READ на каждый шаг цепочки, WRITE на
    `set()`/anonymize/батчи, DELETE на цели и все классы каскадного замыкания (deny
    откатывает транзакцию). **Предикат вливается в SQL до сортировки/лимита** — пагинация,
    count, keyset честные. INSERT пришпиливает `$account`-колонки; upsert по явному id
    НЕ перехватывает существующую недоступную сущность. `watch()` отдаёт события только
    безусловных allow-классов. Deny-by-default; правила фиксируются на connect.
  - `bench/acl.bench.mjs` (1.1M): безусловное правило — бесплатно; предикат в worst-case
    (100% строк) +33–99% на full-scan; в реальности предикат сужает выборку — дешевле базы.
  - `test/acl.test.ts` — 9 сцен; суммарно 114 тестов. Сид не менялся.

## [0.9.0] — 2026-07-11

### Added
- **OTP** в `db.auth` (node:crypto, без зависимостей):
  - **TOTP** (RFC 6238, authenticator-приложения): `enrollTotp` (секрет base32 + otpauth-URI
    для QR; re-enroll сбрасывает), `verifyTotp` (окно ±1 шаг, replay принятого шага отбит
    через `meta.lastStep`, первая успешная проверка активирует фактор), `totpEnabled`;
    хелпер `totpCode(secret, atMs?)` экспортирован (тесты/серверная генерация).
  - **Одноразовые коды** (email/SMS/сброс — доставка на приложении): `issueOtp` (в БД
    только sha256 + expires + attempts; повторный выпуск затирает старый код),
    `verifyOtp` (успех сжигает код; 5 неудач сжигают; истёкший TTL сжигает).
- `test/auth.test.ts`: +2 сцены (TOTP: enroll/verify/replay/окно/re-enroll; OTP:
  одноразовость/лимит/TTL/перевыпуск); суммарно 105 тестов.

## [0.8.0] — 2026-07-11

### Added
- **Устойчивость к сбоям** (§ 10.12 README):
  - transient-ошибки PG (deadlock `40P01`, serialization `40001`) ретраятся там, где
    повтор безопасен: чтения в автокоммите (до 3 попыток, backoff 40–160 ms), `insertOne`
    (плюс прежний 23505), внутренние транзакции delete-каскада и батчей — повтор целиком;
  - внутри `db.begin()` повтор невозможен (транзакция aborted) — ошибка уходит сразу
    с подсказкой `retry the whole db.begin() block`; `tr.lock()` при deadlock — та же подсказка;
  - ретрай 23505/transient в `insertOne` больше не срабатывает внутри транзакции
    (раньше повтор в aborted-транзакции маскировал исходную ошибку кодом 25P02).
- **`watch(…, { onReconnect })`** — LISTEN-соединение и так переживает обрывы
  (postgres.js: reconnect + повторный LISTEN), но NOTIFY за время разрыва потеряны;
  `onReconnect` зовётся после каждого восстановления — точка дочитать пропущенное.
  Типы `WatchEvent`/`WatchOpts` экспортированы.
- `test/resilience.test.ts` — юнит-ретраи, настоящий deadlock двух транзакций
  (встречные `lock()`), обрыв LISTEN через `pg_terminate_backend` (reconnect ~0.4 s);
  суммарно 103 теста.

## [0.7.0] — 2026-07-10

### Added
- **`db.auth`** — вход по таблице Credential, на аккаунт много способов:
  - пароль (`setPassword`/`verifyPassword`) — scrypt из node:crypto (без зависимостей),
    формат `scrypt$N$r$p$salt$hash`; время ответа выровнено dummy-verify;
  - api-ключ (`issueApiKey`/`verifyApiKey`) — `lts_<48hex>` показывается один раз,
    в БД только sha256 (legacy хранил открыто — исправлено);
  - ключ-секрет (`issueKeySecret`/`verifyKeySecret`) — key открытый id, secret хэшем;
  - внешние identity (`link`/`lookup`) — oauth/sso/telegram: токен проверяет приложение;
  - все verify: кред жив + `confirmed` (отключаемо `requireConfirmed:false`) + аккаунт `enabled`.
- **Сессии в Redis**: `db.auth.sessions(store)` → `start/check/revoke/revokeAll`;
  клиент инжектируется (интерфейс `SessionStore`, ioredis подходит как есть; в prod-зависимости
  не входит); в Redis — sha256 токена, не сам токен.
- `credential_identity_udx` — один живой кред на `(category, identifier)` во всей схеме:
  вход по identifier однозначен; мягко удалённый identifier освобождается.
- Dev-контейнер `db/docker/Dockerfile`: TimescaleDB + Redis в одном контейнере
  (порты 15432/16379); CI — сервис redis:7.
- `test/auth.test.ts` — 7 сцен, включая живой Redis (expire/revoke); суммарно 98 тестов.

### Fixed
- CI: артефакт пакета собирался по паттерну `entity-chain-*.tgz` и был пуст после
  переименования пакета — теперь `letopis-*.tgz`.
- `bench/article-demo.mjs`: битый относительный импорт `./src/index.js` → `../src/index.js`.

## [0.6.0] — 2026-07-10

### Added
- **data-пути любой глубины** во всём API: containment-фильтры, операторы (включая
  `exists`/`has*` на вложенных ключах), `.sort()`, `.after()`/`cursorOf()`,
  `.sum/.avg/.min/.max/.countBy`. Тип листа (и SQL-каст) берётся из вложенных
  `{type:'object', props:{…}}` схемы — новый `FieldType 'object'`.
- Пример в booking-схеме: `Org.settings.booking.deposit.{amount,currency}` (лист глубины 4),
  строгая валидация и default-ы на каждом уровне; deep-merge обновляет один вложенный лист,
  не трогая соседей (покрыто тестом).
- Наследование классов 3+ уровней покрыто тестом lineage (`Vehicle → Car → SportsCar`).
- `gen-types`: `{type:'object', props}` → вложенные TS-литералы.
- `test/depth.test.ts` — 5 сцен глубины; суммарно 91 тест.

## [0.5.1] — 2026-07-10

### Fixed
- `.sort('data.price.RUB')` — сортировка по вложенному record-пути молча давала ORDER BY NULL
  (ключ с точкой вместо пути); теперь строится `data->'price'->>'RUB'` с кастом по типу листа.
  Тот же путь понимают `.after()` и `cursorOf()`. Дефект пойман живым прогоном примеров статьи.
- `.min()/.max()` возвращали numeric строкой (`"800"`); для number-полей по Schema — число.

## [0.5.0] — 2026-07-10

### Changed
- **Пакет переименован: `entity-chain` → `letopis`** (летопись — append-only хроника; история
  священна). Первая публикация в npm. Префикс сообщений об ошибках теперь `letopis:`.
  API не менялся.

### Added
- Лицензия MIT, keywords, `ARTICLE.md` — статья о проекте.

## [0.4.1] — 2026-07-10

### Changed
- **Hypertable — только временная размерность** `updated` (чанки 30 дней): hash-размерности
  partition/class/id убраны. Бенчмарк на 1.1M строк (год истории): точечный доступ равен
  PK-btree, простые фильтры теряют 10–20%, зато LATERAL-цепочки быстрее в ×2…×140
  (3-хоповый count: 1 с против 150 с) и 14 чанков/год вместо 93. Существующие БД:
  пересоздание таблицы (размерность из hypertable не удаляется).

### Added
- `bench/dimensions.bench.mjs` — сравнение вариантов партиционирования на одинаковых данных
  (>1.1M строк, реплика сквозных операций API, p50/p95 + чанки + planning time);
  результаты — `bench/dimensions.results.json`.

## [0.4.0] — 2026-07-10

### Added
- `db/policies.mjs` — политики хранения Timescale: сжатие чанков старше N (`segmentby` по сущности,
  история не теряется) + опциональный retention (осознанный drop). Чтение сжатых чанков покрыто тестом.
- `scripts/schema-sync.mjs` — diff JSON-файла классов и таблицы Schema + отчёт совместимости:
  живые строки прогоняются новой строгой валидацией ДО применения; `--apply` применяет
  (lineage пересчитывает триггер).
- `connect({ onQuery, slowMs })` — наблюдаемость: событие `{mode, classes, ms, rows, slow}`
  на каждый запрос цепочки; `slowMs` без хука — `console.warn`.
- `test/api-full.test.ts` — сквозной тест ВСЕХ публичных методов API (15 групп; суммарно 86 тестов).

### Fixed
- `db/apply.mjs` заменял строку `"booking"` внутри jsonb-сидов (enum `busy.kind` получал имя
  целевой схемы) — теперь заменяются только идентификаторы схемы. Баг найден schema-sync-ом.

## [0.3.0] — 2026-07-10

### Added
- `.asOf(t)` — чтение «как было на момент», `.versions()` — полная история сущности.
- `.after(cursor)` + `cursorOf()` — keyset-пагинация (стабильная на объёме).
- `scripts/gen-types.mjs` — TS-типы классов и `TypedDb` из таблицы Schema.
- `connect({enforceAccount})` — жёсткая изоляция арендатора (чтение и запись).
- `.anonymize(fields)` — GDPR-затирание string-полей + тег `anonymized` (история сохраняется).
- Операторы `or(...)`/`not(...)`; агрегации `.sum/.avg/.min/.max/.countBy` (считает БД).
- `.deep(max)` — рекурсивный обход детей (self-hop) одним запросом, `$depth` в Row.
- `db.watch()` — realtime-события версий (триггер `entity_notify` → LISTEN/NOTIFY).

### Fixed
- timestamptz возвращается строкой: JS Date терял микросекунды (ломал asOf/cursorOf по updated).
- Канал `entity_notify` — литерал схемы (на чанках hypertable `TG_TABLE_SCHEMA` — служебный).

## [0.2.0] — 2026-07-10

### Added
- `db/apply.mjs` — применение движка в любую PG-схему одной командой (замена sed-подхода).
- CI (GitHub Actions): typecheck + 59 тестов против живого timescaledb + сборка npm-пакета артефактом.
- `test/real-life.test.ts` — 16 сцен «дня салона»: 4 руки, гонки, переносы, отмены, no-show, walk-in, отчёты.
- `RESEARCH.md` — обзор 30+ аналогов и gap-анализ.

### Fixed
- `Класс()` без аргумента = INSERT, `Класс({})` = UPDATE всех в контексте (раньше оба означали INSERT — массовые обновления связей молча создавали строки-сироты).
- Связи, довешенные после `set()`, больше не участвуют в фильтре поиска целей (только значения записи).

## [0.1.0] — 2026-07-09

Первый срез: append-only движок (Entity/Schema + триггеры CRUD/lineage, FK), dot-цепочки
(чтение путями, set-билдер с контекст-связями, deep-merge, строгая валидация), транзакции
с advisory-locks, именованные батчи, auth-таблицы, 43 теста.
