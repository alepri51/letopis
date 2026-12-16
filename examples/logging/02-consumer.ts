/**
 * Эталон #37 (16.12.2026, Issue alepri51/letopis#37 «Журнал для потребителя»; источник — запрос платформы данных,
 * форма API — комментарий в задаче до кода, решение владельца о DETAIL — «прими решение сам» → явная опция).
 * Вход: дом примера, Анна в «Ромашке», свой логгер-функция.
 * Ожидаемое:
 * 1. `room.with({ requestId })` — все события его операций (и `begin()` внутри) несут `ctx` с requestId; события
 *    исходного корня — без `ctx`; повторный `with` дополняет контекст; поле-секрет в контексте — `***`; при пороге
 *    `debug` события `sql` его запросов (`me.sql` и цепочки) тоже несут `ctx`; правка объекта приложения после `with` (и вложенного поля)
 *    контекст в журнале не меняет; не простой объект — `invalid_data` (`api.with_ctx`).
 * 2. Логгер вида `log(level, event, fields)` подключается функцией-переходником: вызовы получают уровень и имя события.
 * 3. Ошибка базы (повтор уникального значения): без `logDbDetail` событие `error` без поля `db`; с `logDbDetail` и
 *    порогом `debug` — `db.detail` с «Key (k)=(…) already exists», пароль в тексте замаскирован; с `logDbDetail` и порогом
 *    `info` — без `db`.
 * 4. `slowMs: 100`: `me.sql` с `pg_sleep(0.3)` — событие `warning` с ключом `api.slow_op`, `op: 'sql'`, `ms` > 300;
 *    `me.transaction` с тем же запросом — такое же с `op: 'transaction'`; быстрый `me.sql` — без предупреждения.
 * 5. `db.ping()` и `me.ping()` — `{ ok: true, ms }`; пул из одного соединения занят транзакцией — `ping({ timeoutMs: 200 })`
 *    отказ `timeout` не позже чем за 1 с; роль консьержа без права входа и с оборванными соединениями — `unavailable` с
 *    причиной в `cause` (обрыв соединения или отказ входа 28000 — по тому, что случится первым; код причины в снимок не
 *    пишется).
 * 6. `setup(…, { logDbDetail: true })` принимается и пишет итоговое событие `setup`; `logDbDetail: 'yes'` — отказ
 *    `invalid_data` с ключом `log.bad_db_detail` до работы с базой.
 */
import { setup, type LogEvent } from 'letopis';
import { hub } from 'letopis/model';
import { z } from 'zod';
import { example } from '../_shared/example.ts';

// Модель: заметка с текстом.
const Note = hub('Note', { text: z.string() });

/** Главное из события — без времени, длительности и id: они от запуска к запуску разные. */
const brief = ({ level, event, op, code, key, ctx }: LogEvent) =>
  Object.fromEntries(Object.entries({ level, event, op, code, key, ctx }).filter(([, v]) => v !== undefined));

export default example({
  title: 'Журнал для приложения: контекст запроса, причина ошибки базы, медленное, ping',
  summary:
    'room.with({ requestId }) подмешивает контекст запроса во все события журнала; logDbDetail — DETAIL и HINT ошибки ' +
    'PostgreSQL для разбора на dev; slowMs — предупреждение о медленной операции; db.ping() — дешёвая проверка здоровья ' +
    'базы с пределом времени.',
  models: [Note],
  covers: ['db.with', 'db.ping', 'house.ping', 'connect.logDbDetail', 'setup.logDbDetail', 'connect.slowMs', 'error.unavailable'],
  steps: [
    {
      title: 'Контекст запроса: room.with({ requestId })',
      text:
        '`me.with(ctx)` отдаёт тот же корень квартиры (та же сессия и права), но все события журнала его операций ' +
        'несут поле `ctx` — по нему событие находится в журнале приложения рядом с его запросом. Транзакция `begin()` ' +
        'внутри наследует контекст, повторный `with` дополняет его. Поля-секреты в контексте маскируются, как везде в ' +
        'журнале. Исходный корень остаётся без контекста.',
      run: async ({ connect, pass, annaKey }) => {
        const events: LogEvent[] = [];
        const db = await connect(pass, { log: (e) => void events.push(e), logLevel: 'info' });
        const anna = await db.open(annaKey);
        events.length = 0;
        const me = anna.with({ requestId: 'req-42', token: 'не попадёт в журнал' });
        await me.Note().create({ text: 'из запроса 42' }).rows();
        const tr = await me.with({ step: 'сохранение' }).begin();
        await tr.Note().create({ text: 'в транзакции' }).rows();
        await tr.commit();
        await anna.Note().create({ text: 'без контекста' }).rows();
        const main = events.filter((e) => !e.event.startsWith('tx.') || e.event === 'tx.commit').map(brief);
        // порог debug: события sql запросов фасада — тоже с ctx; копия контекста не зависит от объекта приложения
        const dbg: LogEvent[] = [];
        const db2 = await connect(pass, { log: (e) => void dbg.push(e), logLevel: 'debug' });
        const anna2 = await db2.open(annaKey);
        const src = { requestId: 'req-43', user: { role: 'staff' } };
        const me2 = anna2.with(src);
        src.requestId = 'изменён';
        src.user.role = 'изменён';
        dbg.length = 0;
        await me2.sql`select 1`;
        await me2.Note().rows();
        const sql = dbg.filter((e) => e.event === 'sql').map(brief);
        const bad = await Promise.resolve().then(() => anna2.with([] as never)).then(() => 'принято', (e: { code?: string; key?: string }) => ({ code: e.code, key: e.key }));
        return { 'события': main, 'события sql при debug': sql, 'with([])': bad };
      },
      expect: {
        check: (res: { 'события': Record<string, unknown>[]; 'события sql при debug': Record<string, unknown>[]; 'with([])': unknown }) => {
          const r = res['события'];
          const sql = res['события sql при debug'];
          if (!sql.length || !sql.every((e) => (e.ctx as { requestId?: string } | undefined)?.requestId === 'req-43')) throw new Error(`sql без ctx: ${JSON.stringify(sql)}`);
          if (!sql.every((e) => (e.ctx as { user?: { role?: string } }).user?.role === 'staff')) throw new Error('правка объекта после with попала в журнал');
          if (JSON.stringify(res['with([])']) !== JSON.stringify({ code: 'invalid_data', key: 'api.with_ctx' })) throw new Error(`with([]): ${JSON.stringify(res['with([])'])}`);
          const withCtx = r.filter((e) => e.ctx);
          if (withCtx.length < 3) throw new Error('событий с ctx меньше трёх');
          if (!withCtx.every((e) => (e.ctx as Record<string, unknown>).requestId === 'req-42')) throw new Error('ctx без requestId');
          if (withCtx.some((e) => (e.ctx as Record<string, unknown>).token !== '***')) throw new Error('секрет в ctx не замаскирован');
          if (!r.at(-1) || r.at(-1)!.ctx) throw new Error('событие исходного корня с ctx');
        },
      },
    },
    {
      title: 'Свой логгер вида log(level, event, fields)',
      text:
        'Логгер приложения с сигнатурой `log(level, event, fields)` (не pino и не console) подключается функцией-' +
        'переходником: letopis зовёт её с объектом события, а она раскладывает его на уровень, имя и поля. Отправку в ' +
        'Sentry делает сам логгер приложения: например, события `error` уровня `error` — `Sentry.captureMessage`.',
      run: async ({ connect, pass, annaKey }) => {
        const calls: { level: string; event: string; op?: string }[] = [];
        const appLog = (level: string, event: string, fields: Record<string, unknown>) => void calls.push({ level, event, op: fields.op as string | undefined });
        const db = await connect(pass, { log: (e) => appLog(e.level, e.event, { ...e }), logLevel: 'info' });
        const anna = await db.open(annaKey);
        await anna.Note().create({ text: 'через переходник' }).rows();
        return calls;
      },
    },
    {
      title: 'Причина ошибки базы: logDbDetail',
      text:
        'Ошибка PostgreSQL в событии `error` — только SQLSTATE и имена объектов: её DETAIL и HINT бывают со значениями ' +
        'данных («Key (email)=(…) already exists»), поэтому по умолчанию в журнал не идут. Опция `logDbDetail: true` при ' +
        'пороге `debug` добавляет поле `db` с DETAIL и HINT — для разбора на dev-стенде; пароли и ключи в тексте ' +
        'маскируются. При пороге `info` поля нет и с опцией.',
      run: async ({ connect, pass, annaKey }) => {
        /** Повтор уникального значения во временной таблице — ошибка 23505 с DETAIL «Key (k)=(…) already exists». */
        const fail = async (opts: { logDbDetail?: boolean; logLevel: 'debug' | 'info' }) => {
          const events: LogEvent[] = [];
          const db = await connect(pass, { log: (e) => void events.push(e), ...opts });
          const anna = await db.open(annaKey);
          await anna.transaction(async (q) => {
            await q`create temp table k_once (k text unique) on commit drop`;
            await q`insert into k_once values ('password=s3cret-1'), ('password=s3cret-1')`;
          }).catch(() => null);
          const err = events.find((e) => e.event === 'error');
          return { code: err?.code, db: err?.db ?? null };
        };
        return {
          'без опции, debug': await fail({ logLevel: 'debug' }),
          'logDbDetail, debug': await fail({ logDbDetail: true, logLevel: 'debug' }),
          'logDbDetail, info': await fail({ logDbDetail: true, logLevel: 'info' }),
        };
      },
      expect: {
        check: (r: Record<string, { code?: string; db: { detail?: string } | null }>) => {
          if (r['без опции, debug'].db !== null || r['logDbDetail, info'].db !== null) throw new Error('db без опции или на info');
          const d = r['logDbDetail, debug'].db?.detail ?? '';
          if (!d.includes('already exists')) throw new Error(`нет DETAIL: ${d}`);
          if (d.includes('s3cret')) throw new Error('пароль в DETAIL не замаскирован');
        },
      },
    },
    {
      title: 'Медленные операции: slowMs',
      text:
        '`slowMs` — порог медленной операции, мс. Операция корня дольше порога (`sql`, `transaction`, `begin`, `load`, ' +
        '`maintain`, `ping` и др.) даёт событие `warning` с ключом `api.slow_op` и полями `op` и `ms`; у цепочек — как ' +
        'раньше, `onQuery` или предупреждение `api.slow_query`. Быстрая операция предупреждения не даёт.',
      run: async ({ connect, pass, annaKey }) => {
        const events: LogEvent[] = [];
        const db = await connect(pass, { log: (e) => void events.push(e), logLevel: 'info', slowMs: 100 });
        const anna = await db.open(annaKey);
        events.length = 0;
        await anna.sql`select 1`;
        await anna.sql`select pg_sleep(0.3)`;
        await anna.transaction((q) => q`select pg_sleep(0.3)`);
        const slow = events.filter((e) => e.event === 'warning' && e.key === 'api.slow_op');
        return slow.map((e) => ({ level: e.level, key: e.key, op: e.op, 'ms > 300': (e.ms ?? 0) > 300 }));
      },
      expect: {
        check: (r: { op?: string; 'ms > 300': boolean }[]) => {
          if (r.length !== 2 || r[0].op !== 'sql' || r[1].op !== 'transaction' || !r.every((x) => x['ms > 300'])) throw new Error(`ожидались предупреждения sql и transaction: ${JSON.stringify(r)}`);
        },
      },
    },
    {
      title: 'Проверка здоровья: ping',
      text:
        '`db.ping()` (консьерж) и `me.ping()` (корень квартиры) — запрос `select 1` с пределом времени `timeoutMs` (по ' +
        'умолчанию 2000 мс). Ответ — `{ ok: true, ms }`. База не ответила за предел — `timeout`: здесь пул из одного ' +
        'соединения занят транзакцией, ping ждёт соединения и через 200 мс отказывает. База недоступна — `unavailable`, ' +
        'исходная ошибка в `cause`: здесь роли консьержа на время запретили вход и оборвали её соединения.',
      run: async ({ connect, pass, annaKey, admin, name }) => {
        const db = await connect(pass, { max: 1 });
        const anna = await db.open(annaKey);
        const ok = await db.ping();
        const okRoom = await anna.ping({ timeoutMs: 5000 });
        const tr = await anna.begin();
        const t0 = Date.now();
        const timeout = await db.ping({ timeoutMs: 200 }).then(() => 'ответил', (e: { code?: string }) => e.code);
        const waited = Date.now() - t0;
        await tr.rollback();
        const role = `letopis_c_${name}`;
        await admin.unsafe(`alter role "${role}" nologin`);
        let down: unknown;
        try {
          await admin`select pg_terminate_backend(pid) from pg_stat_activity where usename = ${role}`;
          down = await db.ping({ timeoutMs: 5000 }).then(() => 'ответил', (e: { code?: string; cause?: unknown }) => ({ code: e.code, 'причина в cause': e.cause !== undefined }));
        } finally {
          await admin.unsafe(`alter role "${role}" login`);
        }
        return {
          'db.ping()': { ok: ok.ok, 'ms — число': typeof ok.ms === 'number' },
          'me.ping()': { ok: okRoom.ok },
          'пул занят, timeoutMs 200': { code: timeout, 'отказ не позже 1 с': waited < 1000 },
          'вход запрещён': down,
        };
      },
      expect: {
        check: (r: Record<string, Record<string, unknown>>) => {
          if (r['db.ping()'].ok !== true || r['me.ping()'].ok !== true) throw new Error('ping не ok');
          if (r['пул занят, timeoutMs 200'].code !== 'timeout' || r['пул занят, timeoutMs 200']['отказ не позже 1 с'] !== true) throw new Error('нет timeout');
          if (r['вход запрещён'].code !== 'unavailable' || r['вход запрещён']['причина в cause'] !== true) throw new Error(`нет unavailable с причиной: ${JSON.stringify(r['вход запрещён'])}`);
        },
      },
    },
    {
      title: 'logDbDetail у setup()',
      text:
        'Та же опция есть у `setup()`: ошибки PostgreSQL при постройке дома попадут в журнал с DETAIL и HINT. Значение — ' +
        'только `true` или `false`; другое — отказ `invalid_data` сразу, до обращения к базе.',
      run: async ({ ADMIN_DSN, name }) => {
        const events: LogEvent[] = [];
        await setup(ADMIN_DSN, name, { log: (e) => void events.push(e), logLevel: 'debug', logDbDetail: true });
        const bad = await setup(ADMIN_DSN, name, { log: () => {}, logDbDetail: 'yes' as unknown as boolean }).then(
          () => 'принято',
          (e: { code?: string; key?: string }) => ({ code: e.code, key: e.key }),
        );
        return { 'событие setup': events.some((e) => e.event === 'setup'), "logDbDetail: 'yes'": bad };
      },
      expect: {
        check: (r: { 'событие setup': boolean; "logDbDetail: 'yes'": { code?: string; key?: string } | string }) => {
          if (!r['событие setup']) throw new Error('нет события setup');
          const b = r["logDbDetail: 'yes'"];
          if (typeof b === 'string' || b.code !== 'invalid_data' || b.key !== 'log.bad_db_detail') throw new Error(`нет отказа: ${JSON.stringify(b)}`);
        },
      },
    },
  ],
});
