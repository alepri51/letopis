# Логирование

## Зачем

Журнал `log` в базе хранит **данные**: какие версии появились, кто и почему их записал. Журнал letopis — про **работу библиотеки**: какие операции шли, сколько строк вернули, сколько заняли, чем кончились удаление и возврат, кто вошёл в квартиру и кого позвали, какая ошибка и с каким ключом. Он нужен, чтобы разобрать «почему не удалилось», «куда делась выдача», «почему не пускает» и «почему медленно», не добавляя `console.log` в каждый вызов.

По умолчанию letopis молчит. Включает журнал опция `log` у `connect(pass)` и `setup()`, переменная окружения `LETOPIS_LOG` или флаг `--log` командной строки.

## Пример: журнал входа, записи, удаления и квартир

<Example id="logging/01-log" />

## Как включить

| Способ | Что делает |
|---|---|
| `connect(pass, { log, logLevel, redact })`, `setup(ADMIN_DSN, 'shop', { log, logLevel, redact })` | события получает ваш логгер: функция `(event) => void` или объект с методами `debug`, `info`, `warn`, `error` (pino, `console`) |
| `LETOPIS_LOG=<уровень>` | если `log` не передан — события пишутся в stderr JSON-строками, одна строка — одно событие; `1` или `true` — уровень `info` |
| `letopis <команда> --log[=уровень]` | то же для командной строки: события — JSON-строками в stderr; `--log` без значения — `info`; без флага действует `LETOPIS_LOG` |

Три способа в одной программе (`npm i letopis pino`; в `package.json` — `"type": "module"`, чтобы работал `await` на верхнем уровне). Пропуск — тот, что отдал `setup()` ([«Установка и подключение»](../install/)):

```ts
import pino from 'pino'
import { connect, type LogEvent } from 'letopis'

const pass = process.env.LETOPIS_PASS!   // пропуск консьержа: setup() → pass

const logger = pino()
const db = await connect(pass, { log: logger, logLevel: 'info' })     // pino: logger.info(event, event.event)
const dev = await connect(pass, { log: console, logLevel: 'debug' })  // разработка: всё, включая SQL
const events: LogEvent[] = []
const mine = await connect(pass, { log: (e) => void events.push(e) }) // своя функция: здесь — в массив
```

- **`logLevel`** — порог: `'debug' | 'info' | 'warn' | 'error' | 'off'`, по умолчанию `'info'`; `'off'` — ничего. Событие ниже порога даже не собирается — на скорость это не влияет. Если `log` передан без `logLevel`, порог берётся из `LETOPIS_LOG` (если там уровень), иначе `info`.
- **Объект-логгер** вызывается как `logger[уровень](event, event.event)`: первым аргументом — само событие, вторым — его имя (у pino оно станет `msg`). Нет метода нужного уровня — пробуется `logger.log`, нет и его — событие пропускается.
- **Логгер не ломает операцию.** Исключение внутри логгера letopis проглатывает (один раз на процесс сообщает о нём в stderr).
- **Наследуется.** Корни квартир, которые открыл консьерж (`db.open`, `db.resume`, `db.accept`, `db.in`, `db.as`), их `begin()`, `transaction()` и `batch()` пишут тем же логгером, с тем же порогом и `redact`; в событиях меняются квартира `tenant` и метка транзакции `tx`.
- **`onQuery` остаётся.** Телеметрия `connect(pass, { onQuery, slowMs })` работает отдельно, а каждый SQL-запрос — ещё и событие `sql` уровня `debug`.
- **Сервер MCP по stdio** (`letopis mcp`) пишет в stdout только протокол: журнал — флагом `--log` в stderr. В своём сервере MCP по stdio не передавайте `log: console` — `console.info` и `console.log` пишут в stdout и ломают протокол.

## Формат события

```ts
{
  ts: '2026-11-03T10:15:02.120Z',   // время события
  level: 'info',                     // debug | info | warn | error
  event: 'delete',                   // имя события — таблица ниже
  op: 'rows',                        // операция: rows, first, create, delete, open, invite…
  ms: 12,                            // длительность
  tenant: '…', account: '…',         // квартира и аккаунт
  tx: 't3',                          // метка транзакции — в begin(), transaction() и батче
  chain: 'Member("…").delete().rows()', // цепочка в читаемом виде
  rows: 3,                           // строк в ответе или затронуто
  code: 'conflict', key: 'write.preview_changed', // у ошибок и предупреждений
  detail: { … },                     // подробности события; секреты замаскированы
  cause: { name, message, code },    // только у error: исходная ошибка
  ctx: { requestId: '…' },           // контекст приложения из me.with(ctx); секреты замаскированы
  db: { detail: '…', hint: '…' },    // только у error, только с logDbDetail: true и порогом debug
  msg: '…',                          // текст ошибки, предупреждения или шага setup()
}
```

Поля без значения в событие не попадают.

## Маскировка секретов

Секреты в журнал не попадают **никогда**: значение поля, в имени которого есть секрет, заменяется на `'***'` в любом месте `detail` — в том числе `password`, `pass`, `passwd`, `pwd`, `passphrase`, `secret`, `token`, `credential`, `api_key` и `apiKey`, `service_key` и `serviceKey`, `hash`, `material`, `totp`, `otp`, `authorization`, `cookie`. Сами ключи жильцов, коды приглашений и одноразовые коды в события не пишутся: у `auth.login` и `auth.fail` — только вид ключа (`detail.method`: `PASSWORD`, `OTP`, `APIKEY`, `invite`…), у `auth.invite` и `auth.credential` — вид, метки и id строки. Строка подключения и пропуск в `detail` (например, у событий `connect` и `setup`) пишутся без пользователя, пароля и параметров — только адрес и база: `postgres://127.0.0.1:5432/letopis`. Если строка подключения попала в текст (сообщение ошибки, SQL), имя пользователя и пароль в нём заменены целиком: `postgres://***@127.0.0.1:5432/letopis`.

Что ещё гарантировано:

- **Значения параметров SQL** не пишутся: у событий `sql` и `raw` — текст запроса с `$1…` и число параметров (`detail.params`).
- **Тексты ошибок PostgreSQL** не пишутся (кроме `DETAIL` и `HINT` при явной опции `logDbDetail: true` — ниже): у ошибки базы (сама ошибка или причина ошибки letopis) в событии только SQLSTATE (`code`, `detail.sqlstate`) и имена объектов схемы — `constraint`, `table`, `column`, `schema`, `datatype`, `routine`. Текст, `DETAIL`, `WHERE`, `HINT` и внутренний запрос остаются у самого объекта ошибки, а в `msg` — «ошибка PostgreSQL 23505 (текст, DETAIL, WHERE и HINT базы в журнал не пишутся — они у самой ошибки)».
- **Ошибка letopis** — `code`, `key` и `msg` по каталогу; значения аргументов в тексте (неверный uuid, значение курсора, текст базы) заменены на `***`, имена классов, полей, ролей, id и `rev` остаются. Данные строк в `detail` (например, предпросмотр в `detail.preview` при `conflict`) — `data: '***'`.

Чего гарантия **не** даёт: значения **фильтров** чтения и правки пишутся в `chain` (`Client({"email":"anna@shop.ru"})`; поля-секреты — `***`), данные записи — только именами полей (`create({name,price})`). Тексты обычных исключений вашего кода внутри `begin()` пишутся как есть (с маскировкой паролей). Свои чувствительные поля — например, email в фильтрах — добавляет `redact`, имена без учёта регистра:

```ts
const db = await connect(pass, { log: logger, redact: ['email', 'phone', 'passport'] })
```

Объект ошибки, который получает приложение (`err.message`, `err.cause`), маскировка не трогает: что из него писать в свой журнал, решаете вы.

## Журнал для приложения: контекст запроса, причина ошибки базы, медленное, здоровье базы

Когда letopis работает внутри сервиса, его события нужно найти в общем журнале рядом с запросом пользователя, понять
причину ошибки базы на dev-стенде, увидеть медленные операции и проверять, жива ли база.

- **`me.with({ requestId })`** — тот же корень квартиры (та же сессия, права и транзакция), но каждое событие его операций,
  включая `sql`, несёт поле `ctx`. `begin()` и `transaction()` внутри наследуют контекст, повторный `with` дополняет его.
  Контекст — простой объект (иначе `invalid_data`, `api.with_ctx`); он копируется: правка объекта после `with` журнал
  не меняет.
- **Свой логгер вида `log(level, event, fields)`** — через переходник: `log: (e) => appLog(e.level, e.event, { ...e })`.
  Ошибки в Sentry отправляет ваш логгер (например, события `error` уровня `error`), сам пакет в Sentry не пишет.
- **`logDbDetail: true`** у `connect()` и `setup()` — `DETAIL` и `HINT` ошибки PostgreSQL полем `db` события `error`,
  только при пороге `debug`. В них бывают значения данных (`Key (email)=(ivan@example.com) already exists`) — опция для
  разработки, не для прода; пароли и ключи в тексте маскируются.
- **`slowMs`** — операции корня (`sql`, `transaction`, `begin`, `load`, `maintain`, `ping` и др.) дольше порога дают
  событие `warning` с ключом `api.slow_op` и полями `op`, `ms`; у цепочек — как раньше.
- **`db.ping({ timeoutMs })` и `me.ping()`** — `select 1` с пределом (по умолчанию 2000 мс): `{ ok: true, ms }`, иначе
  `timeout` или `unavailable` (исходная ошибка — в `cause`). Для `/health` сервиса.

<Example id="logging/02-consumer" />

## Основные события

| Событие | Уровень | Когда | Что в нём |
|---|---|---|---|
| `connect`, `close` | info | `connect(pass)` готов; `close()` консьержа | `ms`; `detail`: дом, адрес базы без учётных данных, пул, режим сигналов, кэш |
| `setup`, `setup.step` | info | `setup()` завершён; шаг `setup()` — то, что без логгера печатается в консоль | `ms`; `detail`: схема, построен ли дом, ревизия, предупреждения; у шага — `msg` |
| `tenant.create`, `tenant.delete` | info | `createTenant()`; `deleteTenant()` | `tenant`; `detail.name`; у удаления — `rows` |
| `auth.invite` | info | выдано приглашение `invite()` | `detail`: вид контакта, роли, id приглашения |
| `auth.login` | info | вход: `open()`, `accept()` | `tenant`; `detail.method` — вид ключа (`invite` у `accept`) |
| `auth.fail` | warn | ключ, токен сессии или токен приглашения не подошёл: `open()`, `resume()`, `accept()` | `detail.method` |
| `auth.logout` | info | `close()` корня жильца гасит его сессию | `tenant` |
| `auth.revoke` | info | отзыв ключа, приглашения, `closeAll()` | `detail`: что отозвано, id |
| `auth.credential` | info | ключ жильца заведён или изменён (`keys.*`), консьерж отдал код почтальону (`requestCode`) | `detail`: действие, вид ключа, id |
| `member.leave`, `account.delete` | info | жилец выписался (`leave()`); удалил свой аккаунт (`deleteAccount()`) | `tenant` |
| `sync` | info | `syncModels()`, `letopis sync` | `ms`; созданные и изменённые классы |
| `read` | debug | терминал чтения | `op`, `chain`, `rows`, `ms`, `tx` |
| `cache.hit`, `cache.miss` | debug | ответ из кэша результатов; промах | `chain`, `rows` |
| `write` | info | глагол записи, план батча | `op`, `chain`, `rows`, `ms`, `tx`; `detail`: классы и id |
| `delete.preview` | debug | `delete()` без `confirm` | `chain`, `rows`; `detail`: сколько `delete`, `unset`, `restrict` |
| `delete` | info | удаление выполнено | `chain`, `rows`, `ms`; `detail.expect` — сколько строк сверено (`false` — без сверки, `all`) |
| `restore` | info | возврат выполнен | `chain`, `rows`, `ms`; `detail`: `expect`, `partial`, `skipped: [{ id, why }]` |
| `tx.begin` | debug | открыта транзакция `begin()` или `transaction()` | `tx` |
| `tx.commit` | info, если в транзакции была запись, иначе debug | зафиксирована транзакция | `tx`, `ms`; `detail.writes` — сколько операций записи; у `transaction()` — всегда info, `detail.raw: true` |
| `tx.rollback` | info | откат | `tx`, `ms`; `detail`: `reason` (`explicit` или `error`), `writes` |
| `tx.retry` | warn | библиотека повторяет транзакцию после конфликта | `tx`; `detail`: попытка и код |
| `watch.start`, `watch.stop` | info | подписка открыта и закрыта | `detail`: откуда, классы подписки; у закрытия — сколько событий отдано и курсор |
| `signal` | debug | получен сигнал базы | `detail` — разобранный сигнал |
| `maintain`, `load` | info | итог `letopis maintain`, `letopis load` (с `--log`) | `detail` — отчёт команды |
| `warning` | warn | любое предупреждение letopis, в том числе медленная операция `api.slow_op` | `key`, `msg`, `detail`; у `api.slow_op` — `op`, `ms` |
| `error` | warn у штатного отказа, иначе error | любая ошибка на выходе из операции | `op`, `chain`, `code`, `key`, `msg`, `ms`, `detail`, `cause` |
| `sql` | debug | каждый SQL-запрос | `ms`, `rows`, `tx`, `ctx`; `detail`: текст (до 2000 знаков) и число параметров |
| `ping` | debug | проверка здоровья `ping()` | `ms` |

**Уровень события `error`.** Имя одно — удобно фильтровать, а уровень зависит от кода. **warn** — штатный отказ, который приложение ожидает и показывает пользователю: `exists`, `conflict`, `target_not_found`, `not_deleted`, `delete_restricted`, `acl_denied`, `tenant_denied`, `no_session`, `auth_failed`, `last_owner`, `duplicate`, `deleted`, `confirmation_required` и `invalid_data` с нарушениями данных (`err.issues`). **error** — всё остальное: ошибка вызова или модели (`invalid_query`, `invalid_class`, `invalid_data` из-за неверной опции, `no_key`, `immutable_key`, `acl_ambiguous`…), базы и связи (`commit_unknown`, `tx_rolled_back`, `internal`, SQLSTATE), исключения не letopis. Порог `logLevel: 'error'` штатные отказы не пропускает, `'warn'` — пропускает.

**Что доказывает фиксацию.** Запись вне явной транзакции — само событие `write`, `delete` или `restore`: оно пишется после `COMMIT`. Внутри `begin()` события несут поле `tx` (метка `b1`, `b2`…) и пишутся, когда оператор выполнен, **до** `COMMIT`; зафиксировано — только если следом пришёл `tx.commit` с тем же `tx`, а `tx.rollback` с ним — запись отменена. `commit_unknown` — исход неизвестен (повтор с ключом, глава [«Транзакции и деньги»](../money/)).

::: details Ещё события
`registry.refresh` (debug — реестр классов перечитан), `session.renew` (сессия консьержа по ключу истекла — ключ обменян на новую), `acl.change` (изменение прав `me.acl`: `grant`, `deny`, `revoke`, `roles`), `acl.check` (debug — проверка или список прав), `raw` (debug — `me.sql`), `lock` (debug — `me.lock()`), `watch.fetch` (debug — подписка прочитала пачку событий), `signal.send` (debug — отправлены накопленные сигналы), `mcp.call` (вызов инструмента MCP). Уровень у них — `info`, если не сказано иное; уровень любого события — в его поле `level`.

Полный каталог событий есть и в самом пакете: `import { LOG_EVENTS } from 'letopis'` — объект «имя события → `{ level, ru }`» (уровень по умолчанию и описание по-русски), например `LOG_EVENTS.delete.level` — `'info'`. Имя события как тип — `LogEventName`.
:::

## Вход, приглашения и квартиры по журналу

События консьержа и корней квартир показывают, кто и как попадал в дом:

- **`auth.invite` → `auth.login` с `detail.method: 'invite'`** — человека позвали, и он принял приглашение; неверный токен или приглашение, которое больше не действует, — `auth.fail` с `method` вида ключа и событие `error` с `code: 'auth_failed'`.
- **`auth.fail` подряд** с одним видом ключа — подбор пароля или забытый ключ API интеграции; ответ на неверный пароль и на неизвестный контакт одинаков, а журнал видит оба.
- **`auth.logout`, `auth.revoke`, `member.leave`, `account.delete`** — выход, отзыв ключа или приглашения, выписка и удаление аккаунта: по ним видно, почему у человека пропал доступ.
- **`tenant.create`, `tenant.delete`** — квартиры появляются и исчезают; удаление квартиры стирает её данные и журнал, а событие остаётся в вашем логе.

## Удаление и возврат по журналу

Удаление и возврат — три события подряд, и по ним видно, что именно произошло:

1. **`delete.preview`** (debug) — что показали человеку: сколько строк удалится, у скольких очистится конец, сколько мешают (`restrict`).
2. **`delete`** (info) — что удалено: `rows` и `detail.expect` — сколько строк сверено с показанным. `expect: false` значит удаление без сверки (`{ all: true }`) — ищите, кто так вызвал. Если подтверждение не прошло, вместо `delete` — событие `error` (уровень warn) с `code: 'conflict'` и `key: 'write.preview_changed'` (состав изменился, ничего не удалено) или `code: 'invalid_query'` и `key: 'write.confirm_without_expect'` (в коде забыли `expect`).
3. **`restore`** (info) — что вернулось: `rows`, `detail.partial` и `detail.skipped` — список `{ id, why }` того, что не вернулось, с причиной (`changed`, `reissued`, `restored`). Так находят «пропавшую» выдачу: она в `skipped` с `why: 'changed'` — вещь после удаления выдавали другому.

Отказы `restore()` без `expect` (`write.restore_without_expect`), `write.restore_stale` и `write.restore_id_taken` приходят событием `error` с ключом — по нему понятно, ошибка ли это в коде или данные действительно изменились. Как устроены сами удаление и возврат — глава [«Удаление и восстановление»](../delete/).

## Подводные камни

- **Без `log` и без `LETOPIS_LOG` журнала нет.** Включайте `info` в работе и `debug` — при разборе: на `debug` пишется каждый SQL-запрос.
- **`LETOPIS_LOG` действует, только если `log` не передан** (и задаёт порог, если `log` передан без `logLevel`).
- **Логгер — у консьержа.** Корни квартир, которые он открывает, пишут его логгером; у корня своей опции `log` нет.
- **Данные строк в журнал не пишутся** — только число строк, цепочка и подробности операции. Но значения фильтров в `chain` пишутся: персональные поля, по которым ищете (email, телефон), добавьте в `redact`.
- **Событие записи внутри `begin()` ещё не значит «записано»** — смотрите `tx.commit` с тем же `tx`.
- **Журнал letopis не заменяет журнал версий.** Кто и что записал — в таблице `log` базы (`versions()`, глава [«История и время»](../history/)); журнал letopis — про то, что делала библиотека в этом процессе.
