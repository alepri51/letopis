/**
 * Замер на объёмах первого потребителя — реестра объектов недвижимости (задача #29, alepri51/letopis#29; критерии
 * согласованы с потребителем 15.12.2026, цифры объёмов — его оценки; критерий 5б потребитель заменил 15.12.2026 —
 * последний комментарий #29). Дата замера и порогов — 15.12.2026.
 *
 * Вход: дом m_platform (схема v2.m_platform) на ENTITY_DSN; квартира platform с жильцом-owner; классы Lot (number,
 * price, area, rooms, status; концы Building, Address), Building (name; Parcel, Complex), Parcel (cadastral; Toponym),
 * Complex (name; Toponym), Toponym (name), Address (text; Toponym), история включена (bench/platform-data.mjs).
 * Заливка — первая заливка загрузчиком в режиме истории (initialSession + withHistory, как `letopis load --initial
 * --with-history`): у 90 % лотов 5–15 версий цены и статуса (в среднем 10), у 10 % — 100 версий, у 5 % — «исчез из
 * прайса и вернулся» (версии delete и restore). Масштаб — PLATFORM_LOTS лотов (по умолчанию 100 000; полный объём
 * потребителя — 600 000 лотов, 10⁶ сущностей); остальные классы — пропорционально (platform-data.mjs).
 * Все чтения и записи — цепочками библиотеки от жильца (корень db.resume по токену, под RLS), как у приложения;
 * импорт (5а, 5б-пачки, 6) — загрузчиком с мастер-ключом (existing: 'update'), как `letopis load --existing update`.
 *
 * Предварительное условие — настройки сервера PostgreSQL 18, с которыми мерили 15.12.2026 (results/platform.md):
 * shared_buffers 2GB, max_wal_size 4GB, work_mem 32MB, effective_cache_size 6GB, data_checksums on,
 * synchronous_commit on, jit on (по умолчанию), max_parallel_workers_per_gather 2, random_page_cost 4. Скрипт их не
 * меняет (задаются до запуска, shared_buffers — с перезапуском сервера), а записывает в итог (поле settings).
 * Скрипт сам ставит на время шагов только настройки базы jit (шаг jit) и auto_explain (шаг explain) и снимает их в
 * конце; оставшиеся от оборванного прогона снимает в начале.
 *
 * Ожидаемое — пороги #29 (p95, если не сказано иное):
 *   1  карточка лота: лот → строение → участок, строение → ЖК → топоним, адрес          ≤ 50 мс
 *   2  таблица 10 тыс. строк ЖК со статусом, сортировка по цене и по площади             ≤ 1 с
 *   3а срез на дату по лотам ЖК (5 тыс.)                                                  ≤ 2 с
 *   3б срез «цена на дату» по всем лотам                                                  порога нет
 *   4  история значения (versions), в т. ч. лоты со 100 версиями                         ≤ 50 мс
 *   5а пачка 10⁵ строк обновления цен (загрузчик)                ≤ 60 с, чтение не ждёт дольше 1 с
 *   5б устойчивая запись микропачками загрузчиком (по 200–1000 строк) 30 минут: темп ≥ 1000 строк/с, задержка пачки
 *      (от назначенного времени пачки до конца записи) p95 ≤ 1 с
 *      (5б-строки — справочно: построчная запись 200/с, прежний порог p95 ≤ 100 мс; критерий заменён 15.12.2026)
 *   6  15 одновременных читателей + импорт                         p95 чтения не хуже вдвое
 *   7  поиск ilike по названию ЖК и тексту адреса                                         ≤ 200 мс
 *   8  кандидаты по строению или ЖК                                                       ≤ 20 мс
 *   9  путь значения: версии лота → версия, установившая текущую цену (автор, agent, reason) ≤ 100 мс
 *  10  переходы по объявлениям (PLATFORM_LINKS): объявления лота, объявления агентства, лоты агентства ≤ 20 мс
 *
 * Запуск: `cd lib && npx tsx bench/platform.mjs`. Переменные окружения:
 *   PLATFORM_LOTS          лотов (100000)
 *   PLATFORM_ONLY          шаги через запятую: 1, 2, 3a, 3b, 4, 7, 8, 6, 5a, 5b-batch, 5b-rows, 9, jit, explain; по
 *                          умолчанию — все, кроме 5b-rows (справочный, только явно). Порядок — всегда этот.
 *   PLATFORM_REUSE=1       дом m_platform с PLATFORM_LOTS лотами уже есть (прошлый прогон с BENCH_KEEP=1) — не
 *                          заливать заново; дома нет — построить и залить
 *   BENCH_KEEP=1           оставить дом после прогона (иначе снести)
 *   PLATFORM_BATCH         5б-пачки: строк в пачке (500)
 *   PLATFORM_BATCH_RATE    5б-пачки: целевой темп, строк/с (1000); пачки назначаются открытым циклом — по расписанию,
 *                          не дожидаясь прежних, и ждут в очереди
 *   PLATFORM_BATCH_WORKERS 5б-пачки: сколько пачек пишется одновременно (1 — один загрузчик)
 *   PLATFORM_WRITE_MIN     5б-пачки: минут (30)
 *   PLATFORM_DRAIN_MIN     5б-пачки: сколько минут после конца расписания дописывать очередь (5); остаток — «брошено»
 *   PLATFORM_ROWS_MIN      5б-строки: минут (10)
 *   PLATFORM_DISK_PATH     каталог на диске базы для проверки свободного места; не задан — проверка пропускается
 *   PLATFORM_MIN_FREE_GB   не начинать, если на PLATFORM_DISK_PATH свободно меньше (12 ГБ: 100 тыс. лотов — около
 *                          1,4 ГБ схемы и 1,2 ГБ WAL заливки, WAL держится до max_wal_size 4 ГБ, остальное — запас)
 *   PLATFORM_EXPLAIN_LOG   файл: шаг explain снимает планы запросов через auto_explain в журнал сервера и копирует
 *                          кусок журнала сюда; нужен PLATFORM_PG_LOG — путь к журналу сервера (без него — ошибка сразу)
 *   PLATFORM_SEARCH=1      поиск по части слова (#102, 5.1): у Complex.name и Address.text — опция search и индексы
 *                          pg_trgm (их строит syncSearchIndexes, как setup); без него search снимается и индексы тоже —
 *                          так на одном доме (PLATFORM_REUSE=1) меряют шаг 7 до и после
 *   PLATFORM_JIT_OFF=0     пропустить шаг jit
 *   PLATFORM_TENANTS, PLATFORM_TENANT_LOTS, PLATFORM_ACL, PLATFORM_LINKS — условия «до прода» (5 квартир, 50
 *                          пользователей с правилами по строкам, 3·10⁶ связей): bench/platform-extra.mjs
 *   PLATFORM_NAME          имя итога: results/<имя>.json и .md (platform-run; разбор вручную — results/platform.md)
 *   BENCH_OUT              другой каталог итогов
 */
import postgres from 'postgres';
import { statfs, stat, open, writeFile, mkdir } from 'node:fs/promises';
import { loadavg, cpus } from 'node:os';
import { setup as build, demolish, connect, ilike } from '../src/index.ts';
import { load, initialSession } from '../src/load.ts';
import { syncSearchIndexes } from '../src/search.ts';
import { ADMIN_DSN, OUT_DIR, outFile, passDsn, postman, inviteAndAccept, percentile, round, now, counters, walBytes } from './_core.mjs';
import { PLATFORM_CLASSES, makeWorld, BASE, END } from './platform-data.mjs';
import { prepareExtra, EXTRA } from './platform-extra.mjs';

const HOUSE = 'm_platform';
const SCHEMA = `v2.${HOUSE}`;
const S = `"${SCHEMA}"`;
const num = (name, dflt) => {
  const v = process.env[name];
  if (v === undefined || v === '') return dflt;
  const x = Number(v);
  if (!Number.isFinite(x) || x <= 0) throw new Error(`${name}=${v}: нужно положительное число`);
  return x;
};
const L = num('PLATFORM_LOTS', 100000);
const WRITE_MIN = num('PLATFORM_WRITE_MIN', 30);
const ROWS_MIN = num('PLATFORM_ROWS_MIN', 10);
const BATCH = Math.round(num('PLATFORM_BATCH', 500));
const BATCH_RATE = num('PLATFORM_BATCH_RATE', 1000);
const BATCH_WORKERS = Math.round(num('PLATFORM_BATCH_WORKERS', 1));
const DRAIN_MIN = num('PLATFORM_DRAIN_MIN', 5);
const MIN_FREE_GB = num('PLATFORM_MIN_FREE_GB', 12);
const DISK_PATH = process.env.PLATFORM_DISK_PATH || null;
const NAME = process.env.PLATFORM_NAME || 'platform-run';
const EXPLAIN_LOG = process.env.PLATFORM_EXPLAIN_LOG || null;
const PG_LOG = process.env.PLATFORM_PG_LOG || null;
const REUSE = process.env.PLATFORM_REUSE === '1';
const SEARCH = process.env.PLATFORM_SEARCH === '1';
const KEEP = process.env.BENCH_KEEP === '1';
const MB = 1024 * 1024;
const PASSWORD = 'Bench-2026!platform';
const READERS = 15;
const STATUS = ['active', 'reserved', 'sold'];

/** Шаги в порядке прогона; 5b-rows — справочный, по умолчанию не идёт. */
const STEPS = ['1', '2', '3a', '3b', '4', '7', '8', '10', '6', '5a', '5b-batch', '5b-rows', '9', 'jit', 'explain'];
const ONLY = process.env.PLATFORM_ONLY ? process.env.PLATFORM_ONLY.split(',').map((x) => x.trim()).filter(Boolean) : null;
const want = (step) => (ONLY ? ONLY.includes(step) : step !== '5b-rows' && (step !== '10' || EXTRA.links > 0));
/** Настройки базы, которые скрипт ставит на время шагов jit и explain (и снимает). */
const DB_SETTINGS = ['jit', 'session_preload_libraries', 'auto_explain.log_min_duration', 'auto_explain.log_analyze', 'auto_explain.log_buffers',
  'auto_explain.log_nested_statements', 'auto_explain.log_timing', 'auto_explain.log_triggers'];

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (x) => `"${x.replace(/"/g, '""')}"`;

/**
 * Сводка ряда задержок, мс. Пустой ряд — null во всех полях (в Math.max и делении null считается нулём); в типе поля —
 * числа: ряды series() не бывают пустыми.
 * @param {number[]} ms
 * @returns {{ n: number, p50: number, p95: number, p99: number, max: number, mean: number }}
 */
function stats(ms) {
  if (!ms.length) return /** @type {any} */ ({ n: 0, p50: null, p95: null, p99: null, max: null, mean: null });
  return {
    n: ms.length, p50: round(percentile(ms, 50), 2), p95: round(percentile(ms, 95), 2), p99: round(percentile(ms, 99), 2),
    max: round(ms.reduce((m, x) => (x > m ? x : m), -Infinity), 2), mean: round(ms.reduce((s, x) => s + x, 0) / ms.length, 2),
  };
}

/** Серия: прогрев, затем n запусков подряд; fn(i) получает номер запуска. */
async function series(n, fn, warm = 3) {
  for (let i = 0; i < warm; i++) await fn(i);
  const ms = [];
  let extra;
  for (let i = 0; i < n; i++) {
    const t = now();
    const out = await fn(i);
    ms.push(now() - t);
    if (i === 0) extra = out;
  }
  return { ...stats(ms), load1: round(loadavg()[0], 1), sample: extra };
}

/** Свободно на PLATFORM_DISK_PATH, ГБ; каталог не задан — null. */
async function freeGb() {
  if (!DISK_PATH) return null;
  const s = await statfs(DISK_PATH);
  return (s.bavail * s.bsize) / 1024 ** 3;
}

/** Ожидания серверных процессов: раз в 500 мс pg_stat_activity (вид и имя ожидания активных запросов). */
function waitSampler(sql) {
  const waits = {};
  let on = true;
  let samples = 0;
  const run = (async () => {
    while (on) {
      const r = await sql.unsafe(`select coalesce(wait_event_type, 'CPU') || ':' || coalesce(wait_event, '-') as w, backend_type as b, count(*)::int as n
        from pg_stat_activity where datname = current_database() and state = 'active' and pid <> pg_backend_pid() group by 1, 2`);
      samples++;
      for (const x of r) waits[`${x.b} ${x.w}`] = (waits[`${x.b} ${x.w}`] ?? 0) + x.n;
      await sleep(500);
    }
  })();
  return async () => {
    on = false;
    await run;
    return Object.entries(waits).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([w, n]) => ({ wait: w, avgActive: round(n / Math.max(1, samples), 2) }));
  };
}

/**
 * Снять настройки базы, оставшиеся от оборванного прогона (шаги jit и explain ставят их на базу и снимают в finally;
 * обрыв процесса finally не выполняет). Своим коротким подключением — до пула замера: настройки базы действуют на
 * новые подключения.
 */
async function resetLeftovers() {
  const one = postgres(ADMIN_DSN, { max: 1, onnotice: () => {} });
  try {
    const [r] = await one.unsafe(`select current_database() as d, (select setconfig from pg_db_role_setting
      where setdatabase = (select oid from pg_database where datname = current_database()) and setrole = 0) as c`);
    const left = (r.c ?? []).filter((s) => DB_SETTINGS.includes(s.slice(0, s.indexOf('='))));
    for (const s of left) await one.unsafe(`alter database ${q(r.d)} reset ${s.slice(0, s.indexOf('='))}`);
    if (left.length) log(`сняты настройки базы от прошлого обрыва: ${left.join(', ')}`);
    return left;
  } finally {
    await one.end({ timeout: 5 });
  }
}

const pick = (arr, i) => arr[(i * 7919) % arr.length];
/** Шаг без порога: отказ по пределу времени запроса (timeout) — итог шага, а не обрыв прогона. */
const soft = (fn) => fn().catch((e) => { if (e?.code !== 'timeout') throw e; return { timeout: true, message: e.message }; });

async function main() {
  // проверки до базы: неверный набор шагов и PLATFORM_EXPLAIN_LOG без журнала сервера — сразу, а не в конце прогона
  const unknown = (ONLY ?? []).filter((s) => !STEPS.includes(s));
  if (unknown.length) throw new Error(`PLATFORM_ONLY: неизвестные шаги ${unknown.join(', ')}; есть ${STEPS.join(', ')}`);
  if (EXPLAIN_LOG && !PG_LOG) throw new Error('PLATFORM_EXPLAIN_LOG задан без PLATFORM_PG_LOG: шагу explain нужен путь к журналу сервера PostgreSQL');
  let explainSkip = null;
  if (EXPLAIN_LOG && want('explain')) {
    await stat(/** @type {string} */ (PG_LOG)).catch((e) => {
      explainSkip = `журнал сервера ${PG_LOG} не читается (${e.code ?? e.message}) — шаг explain будет пропущен`;
      log(`ПРЕДУПРЕЖДЕНИЕ: ${explainSkip}`);
    });
  }
  if (BATCH > L) throw new Error(`PLATFORM_BATCH ${BATCH} больше числа лотов ${L}`);
  log(`шаги: ${STEPS.filter(want).join(', ')}`);

  const free0 = await freeGb();
  if (free0 === null) log('PLATFORM_DISK_PATH не задан — проверку свободного места пропускаю');
  else {
    log(`свободно на диске базы: ${free0.toFixed(1)} ГБ`);
    if (free0 < MIN_FREE_GB) throw new Error(`свободно ${free0.toFixed(1)} ГБ < ${MIN_FREE_GB} ГБ (PLATFORM_MIN_FREE_GB) — не начинаю`);
  }
  const settingsReset = await resetLeftovers();
  const sql = postgres(ADMIN_DSN, { max: 8, onnotice: () => {} });
  const settings = Object.fromEntries((await sql.unsafe(`select name, current_setting(name) as v from pg_settings where name = any ($1::text[])`,
    [['server_version', 'shared_buffers', 'max_wal_size', 'work_mem', 'effective_cache_size', 'wal_level', 'data_checksums', 'synchronous_commit',
      'max_parallel_workers_per_gather', 'random_page_cost', 'jit']])).map((x) => [x.name, x.v]));
  log('настройки', JSON.stringify(settings));
  let house = null;
  let db = null;
  /** @type {any} подключение консьержа после новых классов (platform-extra.mjs) */
  let extraDb = null;
  let app = null;
  const result = { task: 'alepri51/letopis#29', date: '2026-12-15', lots: L, consumerLots: 600000, settings, criteria: {},
    steps: STEPS.filter(want), settingsReset, host: { cpus: cpus().length, loadavgStart: loadavg().map((x) => round(x, 1)) } };
  try {
    // дом уже есть (PLATFORM_REUSE=1) — тот же пропуск (повторный setup отдаёт прежний) и вход жильцов паролем
    const [ex] = await sql.unsafe(`select exists (select 1 from pg_namespace where nspname = $1) as e`, [SCHEMA]);
    const reuse = REUSE && ex.e;
    if (!reuse) await demolish(ADMIN_DSN, HOUSE, { quiet: true });
    const built = await build(ADMIN_DSN, HOUSE, { quiet: true });
    app = postgres(passDsn(built.pass), { max: 4, onnotice: () => {} });
    house = await connect(built.pass, { listen: false, cache: false, max: 4, postman });
    let tenant;
    let owner;
    const readerTokens = [];
    const ownerEmail = (t) => `owner@${t}.bench`;
    const readerEmail = (t, k) => `reader${k}@${t}.bench`;
    if (reuse) {
      const t = (await house.tenants()).find((x) => x.name === 'platform');
      if (!t) throw new Error('PLATFORM_REUSE: в доме нет квартиры platform — снесите дом или запустите без PLATFORM_REUSE');
      tenant = t.id;
      const [c] = await sql.unsafe(`select count(*)::int as n from ${S}.entity where class = 'Lot' and tenant = $1`, [tenant]);
      if (c.n !== L) throw new Error(`PLATFORM_REUSE: в доме ${c.n} лотов, а PLATFORM_LOTS = ${L} — задайте PLATFORM_LOTS=${c.n} или запустите без PLATFORM_REUSE`);
      owner = await house.open({ email: ownerEmail(tenant), password: PASSWORD, tenant });
      for (let k = 0; k < READERS; k++) readerTokens.push((await house.open({ email: readerEmail(tenant, k), password: `${PASSWORD}-${k}`, tenant })).token);
    } else {
      tenant = (await house.createTenant('platform')).id;
      const lobby = await house.in(tenant);
      owner = await inviteAndAccept(house, lobby, { email: ownerEmail(tenant) }, ['owner'], { password: PASSWORD });
      await app.begin(async (tx) => {
        await tx`select set_config('letopis.token', ${owner.token}, true)`;
        for (const c of PLATFORM_CLASSES) await tx.unsafe(`insert into ${S}.entity (class, data) values ('Class', $1::jsonb)`, [c]);
      });
      // читатели критерия 6 — свои аккаунты в той же квартире (50 пользователей потребителя: 1 + 15 здесь)
      for (let k = 0; k < READERS; k++) {
        const r = await inviteAndAccept(house, lobby, { email: readerEmail(tenant, k) }, ['owner'], { password: `${PASSWORD}-${k}` });
        readerTokens.push(r.token);
      }
    }

    const world = makeWorld(L, tenant, { big: Number(process.env.PLATFORM_BIG ?? 12500), mid: Number(process.env.PLATFORM_MID ?? 5000) });
    result.counts = world.counts;
    log('мир', JSON.stringify(world.counts));
    const sizes = async () => {
      const [z] = await sql.unsafe(`select pg_total_relation_size('${S}.entity') as entity, pg_total_relation_size('${S}.log') as log,
        pg_total_relation_size('${S}.secret') as secret, (select count(*) from ${S}.log)::bigint as logrows,
        (select count(*) from ${S}.entity)::bigint as entrows, (select coalesce(sum(size), 0) from pg_ls_waldir())::bigint as waldir`);
      return {
        entityMb: round(Number(z.entity) / MB), logMb: round(Number(z.log) / MB), secretMb: round(Number(z.secret) / MB),
        schemaMb: round((Number(z.entity) + Number(z.log) + Number(z.secret)) / MB), entityRows: Number(z.entrows), logRows: Number(z.logrows),
        walDirMb: round(Number(z.waldir) / MB),
      };
    };
    if (reuse) {
      // id лотов генератор знает только после строк версий: пройти их без записи
      for (const chunk of world.lotChunks(5000)) void chunk;
      const [one] = await sql.unsafe(`select count(*)::int as n from ${S}.entity where id = any ($1::uuid[])`, [world.lots.slice(0, 100)]);
      if (one.n !== 100) throw new Error('PLATFORM_REUSE: лоты дома не совпадают с генератором (другие PLATFORM_LOTS, PLATFORM_BIG или PLATFORM_MID) — запустите без PLATFORM_REUSE');
      result.reused = true;
      result.start = await sizes();
      log('дом уже залит — заливку пропускаю', JSON.stringify(result.start));
    } else {
      // заливка: справочные классы и лоты — одна первая заливка (одна транзакция), лоты порциями по 5 000
      const env = { sql, schema: SCHEMA, tenant: null, admin: true, ownerRole: 'letopis_owner' };
      const c0 = await counters(sql);
      const t0 = now();
      let rows = 0;
      await initialSession(env, async (s) => {
        const r0 = await s.load(world.base, { tenant, withHistory: true, agent: 'импорт: справочники' });
        rows += r0.rows;
        let k = 0;
        for (const chunk of world.lotChunks(5000)) {
          const r = await s.load(chunk, { tenant, withHistory: true, agent: 'импорт: история прайсов' });
          rows += r.rows;
          if (++k % 4 === 0) log(`заливка: ${rows} строк, ${round((now() - t0) / 1000)} с`);
        }
      });
      const loadMs = now() - t0;
      const loadWal = await walBytes(sql, c0.lsn);
      result.load = { rows, ms: round(loadMs), rowsPerSec: Math.round(rows / (loadMs / 1000)), walMb: round(loadWal / MB), ...(await sizes()) };
      result.load.bytesPerLot = Math.round(((result.load.schemaMb) * MB) / L);
      log('заливка', JSON.stringify(result.load));
      await sql.unsafe(`analyze ${S}.entity; analyze ${S}.log`);
    }

    // поиск по части слова: search у классов квартиры пишет owner, индексы сверяет мастер-ключ (как setup)
    {
      await app.begin(async (tx) => {
        await tx`select set_config('letopis.token', ${owner.token}, true)`;
        for (const [cls, field] of [['Complex', 'name'], ['Address', 'text']]) {
          if (SEARCH) {
            await tx.unsafe(`update ${S}.entity set data = data || jsonb_build_object('search', jsonb_build_array($3::text))
              where class = 'Class' and tenant = $1 and data->>'name' = $2 and not (data ? 'search')`, [tenant, cls, field]);
          } else {
            await tx.unsafe(`update ${S}.entity set data = data - 'search' where class = 'Class' and tenant = $1 and data->>'name' = $2 and data ? 'search'`, [tenant, cls]);
          }
        }
      });
      const t0 = now();
      const si = await syncSearchIndexes(ADMIN_DSN, SCHEMA);
      result.search = { on: SEARCH, ...si, ms: round(now() - t0) };
      log('поиск по части слова', JSON.stringify(result.search));
    }

    // корни жильцов — своё подключение консьержа: пул на 15 читателей, импорт и запись
    db = await connect(built.pass, { listen: false, cache: false, max: 30 });
    let me = await db.resume(owner.token);
    let readers = await Promise.all(readerTokens.map((tk) => db.resume(tk)));

    const ids = world.lots;
    // условия «до прода»: квартиры, связи, жильцы с правилами по строкам (platform-extra.mjs)
    if (EXTRA.tenants > 1 || EXTRA.acl || EXTRA.links) {
      const x = await prepareExtra({ freshDb: async () => (extraDb = await connect(built.pass, { listen: false, cache: false, max: 30 })), sql, app, house, db, S, SCHEMA, tenant, owner, me, readers, ids, PASSWORD, PLATFORM_CLASSES, log, round, now });
      ({ me, readers } = x);
      result.extra = { ...x.out, agencies: undefined };
      result.extra.agencyCount = x.out.agencies?.length;
      result.extraAgencies = x.out.agencies;
    }
    const normal = ids.filter((_, i) => world.kinds[i] === 0);
    const long = ids.filter((_, i) => world.kinds[i] === 1);
    const delisted = ids.filter((_, i) => world.kinds[i] === 2);
    const big = world.complexes.find((c) => c.kind === 'big');
    const mids = world.complexes.filter((c) => c.kind === 'mid');
    const smalls = world.complexes.filter((c) => c.kind === 'small' && c.lots === 60);
    const buildingIds = world.buildings.map((b) => b.id);
    const dates = Array.from({ length: 11 }, (_, k) => new Date(BASE + ((k + 1) * (END - BASE)) / 12).toISOString());
    const cxs = world.complexes;
    const adrs = world.addresses;
    const C = result.criteria;
    const loadEnv = { sql, schema: SCHEMA, tenant, admin: true, ownerRole: 'letopis_owner' };
    const N5 = Math.min(100000, L);
    /** Лоты, изменённые записью 5б (пачками или построчно), — для пути значения (9). */
    const touched5b = [];

    // 1. карточка лота
    const card = async (who, id) => {
      const [a] = await who.Lot(id).Building().Complex().Toponym().paths();
      const [b] = await who.Lot(id).Building().Parcel().Toponym().paths();
      const addr = await who.Lot(id).Address().first();
      if (!a || !b || !addr) throw new Error(`карточка ${id}: нет звена`);
      return { lot: a.Lot.data, building: a.Building.data.name, complex: a.Complex.data.name, toponym: a.Toponym.data.name, parcel: b.Parcel.data.cadastral, address: addr.data.text };
    };
    if (want('1')) {
      C['1'] = { title: 'Карточка лота (3 запроса подряд: Lot→Building→Complex→Toponym, Lot→Building→Parcel→Toponym, Lot→Address)', limitMs: 50,
        ...(await series(500, (i) => card(me, pick(ids, i)))) };
      log('1', JSON.stringify(C['1']));
      const cardOne = await series(300, (i) => me.Lot(pick(ids, i + 1)).Building().Complex().Toponym().paths());
      C['1'].onePathsQuery = { ...cardOne, sample: undefined };
      // те же три запроса параллельно (Promise.all), как сделало бы приложение
      const cardPar = await series(500, async (i) => {
        const id = pick(ids, i + 2);
        const [[a], [b], addr] = await Promise.all([me.Lot(id).Building().Complex().Toponym().paths(), me.Lot(id).Building().Parcel().Toponym().paths(), me.Lot(id).Address().first()]);
        if (!a || !b || !addr) throw new Error(`карточка ${id}: нет звена`);
      });
      C['1'].parallel = { ...cardPar, sample: undefined };
    }

    // 2. таблица 10 тыс. строк
    const table = (field, dir, who = me) => async () => {
      const r = await who.Complex(big.id).Building().Lot({ status: 'active' }).sort(field, dir).limit(10000).rows();
      return { rows: r.length };
    };
    if (want('2')) {
      const t2p = await series(30, table('data.price'), 2);
      const t2a = await series(30, table('data.area', 'desc'), 2);
      C['2'] = { title: 'Таблица ЖК (12 500 лотов, status = active), sort по цене / по площади, limit 10 000', limitMs: 1000,
        byPrice: t2p, byArea: t2a, p95: Math.max(t2p.p95, t2a.p95), p50: Math.max(t2p.p50, t2a.p50), p99: Math.max(t2p.p99, t2a.p99) };
      log('2', JSON.stringify(C['2']));
    }

    // 3а. срез на дату по лотам ЖК
    if (want('3a')) {
      C['3a'] = { title: 'Срез asOf по лотам ЖК (5 000 лотов): Complex→Building→Lot().asOf(дата).rows()', limitMs: 2000,
        ...(await series(20, async (i) => ({ rows: (await me.Complex(mids[i % mids.length].id).Building().Lot().asOf(dates[i % dates.length]).rows()).length }), 2)) };
      log('3a', JSON.stringify(C['3a']));
    }

    // 3б. срез «цена на дату» по всем лотам
    if (want('3b')) {
      const all3 = await soft(() => series(5, async (i) => ({ rows: (await me.Lot().asOf(dates[(i * 3) % dates.length]).rows()).length }), 1));
      const sum3 = await soft(() => series(5, async (i) => ({ sum: await me.Lot().asOf(dates[(i * 5) % dates.length]).sum('data.price') }), 1));
      C['3b'] = { title: `Срез asOf по всем лотам (${L}): Lot().asOf(дата).rows(); и агрегат sum('data.price')`, limitMs: null, ...all3, sumAsOf: sum3 };
      log('3b', JSON.stringify(C['3b']));
    }

    // 4. история значения
    if (want('4')) {
      const hist = (arr) => async (i) => {
        const vs = await me.Lot(pick(arr, i)).versions();
        return { versions: vs.length, prices: vs.map((v) => v.data?.price).slice(-3) };
      };
      const h1 = await series(300, hist(normal));
      const h100 = await series(300, hist(long));
      C['4'] = { title: 'versions() лота: обычные (5–15 версий) и со 100 версиями', limitMs: 50, normal: h1, long100: h100,
        p50: h100.p50, p95: Math.max(h1.p95, h100.p95), p99: Math.max(h1.p99, h100.p99) };
      log('4', JSON.stringify(C['4']));
    }

    // 7. поиск ilike
    if (want('7')) {
      const s7 = {
        complexUnique: await series(100, async (i) => {
          const c = pick(cxs, i);
          return { rows: (await me.Complex({ name: ilike(`%${c.name.slice(c.name.indexOf('»') - 6)}%`) }).limit(20).rows()).length };
        }),
        complexWord: await series(100, async (i) => ({ rows: (await me.Complex({ name: ilike(`%${['северн', 'парк', 'сад', 'берег', 'тихий'][i % 5]}%`) }).limit(20).rows()).length })),
        addressUnique: await series(100, async (i) => {
          const a = pick(adrs, i);
          return { rows: (await me.Address({ text: ilike(`%${a.text.slice(a.text.indexOf('ул.'))}%`) }).limit(20).rows()).length };
        }),
        addressWord: await series(100, async (i) => ({ rows: (await me.Address({ text: ilike(`%${['садовая', 'мира', 'лесная', 'победы', 'луговая'][i % 5]}%`) }).limit(20).rows()).length })),
      };
      C['7'] = { title: `Поиск ilike ${SEARCH ? 'по индексу pg_trgm (search)' : 'без индекса'} (limit 20): точный фрагмент и частое слово — ЖК и адрес`, limitMs: 200, ...s7,
        p50: Math.max(...Object.values(s7).map((x) => x.p50)), p95: Math.max(...Object.values(s7).map((x) => x.p95)), p99: Math.max(...Object.values(s7).map((x) => x.p99)) };
      log('7', JSON.stringify(C['7']));
    }

    // 8. кандидаты сцепки
    if (want('8')) {
      const s8 = {
        byBuilding: await series(300, async (i) => ({ rows: (await me.Building(pick(buildingIds, i)).Lot().rows()).length })),
        byComplex60: await series(300, async (i) => ({ rows: (await me.Complex(pick(smalls, i).id).Building().Lot().rows()).length })),
        buildingsOfComplex: await series(300, async (i) => ({ rows: (await me.Complex(pick(smalls, i).id).Building().rows()).length })),
      };
      C['8'] = { title: 'Кандидаты: лоты строения; лоты малого ЖК (60); строения ЖК', limitMs: 20, ...s8,
        p50: Math.max(...Object.values(s8).map((x) => x.p50)), p95: Math.max(...Object.values(s8).map((x) => x.p95)), p99: Math.max(...Object.values(s8).map((x) => x.p99)) };
      log('8', JSON.stringify(C['8']));
    }

    // 10. переходы по объявлениям
    if (want('10')) {
      if (!result.extraAgencies) throw new Error('шаг 10 нужен PLATFORM_LINKS');
      const ags = result.extraAgencies;
      const s10 = {
        listingsOfLot: await series(300, async (i) => ({ rows: (await me.Lot(pick(ids, i)).Listing().rows()).length })),
        listingsOfAgency: await series(300, async (i) => ({ rows: (await me.Agency(pick(ags, i)).Listing().limit(100).rows()).length })),
        lotsOfAgency: await series(300, async (i) => ({ rows: (await me.Agency(pick(ags, i)).Listing().Lot().limit(100).rows()).length })),
      };
      C['10'] = { title: 'Объявления: лота; агентства (limit 100); лоты агентства через объявления (limit 100)', limitMs: 20, ...s10,
        p50: Math.max(...Object.values(s10).map((x) => x.p50)), p95: Math.max(...Object.values(s10).map((x) => x.p95)), p99: Math.max(...Object.values(s10).map((x) => x.p99)) };
      log('10', JSON.stringify(C['10']));
    }
    delete result.extraAgencies;

    const importRows = async (n, delta) => {
      const cur = await sql.unsafe(`select id, data, links from ${S}.entity where class = 'Lot' and tenant = $1 order by id limit $2`, [tenant, n]);
      return cur.map((r) => ({ $class: 'Lot', ...r.data, price: Math.max(100000, r.data.price + delta), ...r.links }));
    };
    let done = false;

    // 6. 15 читателей: без импорта, затем с импортом
    if (want('6')) {
      const mix = async (who, i) => {
        const id = pick(ids, i);
        const k = i % 5;
        if (k < 3) return card(who, id);
        if (k === 3) return who.Lot(id).versions();
        return who.Building(pick(buildingIds, i)).Lot().rows();
      };
      const crowd = async (stop) => {
        const lat = [];
        await Promise.all(readers.map(async (who, r) => {
          let i = r * 100003;
          while (!stop()) {
            const t1 = now();
            await mix(who, i++);
            lat.push(now() - t1);
          }
        }));
        return lat;
      };
      const until = now() + 30000;
      const base6 = stats(await crowd(() => now() > until));
      /** @type {any[] | null} */
      let rows6 = await importRows(N5, 3000);
      done = false;
      const crowd6 = crowd(() => done);
      const ti6 = now();
      const rep6 = await load(loadEnv, rows6, { tenant, existing: 'update', agent: 'импорт прайса (6)' });
      const import6Ms = now() - ti6;
      done = true;
      const under6 = stats(await crowd6);
      rows6 = null;
      C['6'] = { title: `${READERS} читателей (смесь: карточка 60 %, versions 20 %, лоты строения 20 %) без импорта 30 с и во время импорта ${N5} строк`,
        limitRatio: 2, baseline: base6, underImport: under6, import: { ms: round(import6Ms), updated: rep6.updated, skipped: rep6.skipped },
        ratioP95: round(under6.p95 / base6.p95, 2), p50: under6.p50, p95: under6.p95, p99: under6.p99 };
      log('6', JSON.stringify(C['6']));
    }

    // 5а. пачка 10⁵ обновлений цен загрузчиком; читатель по тем же лотам
    if (want('5a')) {
      /** @type {any[] | null} */
      let rows5 = await importRows(N5, -2000);
      const updIds = (await sql.unsafe(`select id from ${S}.entity where class = 'Lot' and tenant = $1 order by id limit $2`, [tenant, N5])).map((r) => r.id);
      done = false;
      const lat5 = [];
      const reader5 = (async () => {
        let i = 0;
        while (!done) {
          const t1 = now();
          await me.Lot(pick(updIds, i++)).first();
          lat5.push(now() - t1);
        }
      })();
      const c5 = await counters(sql);
      const ti5 = now();
      const rep5 = await load(loadEnv, rows5, { tenant, existing: 'update', agent: 'импорт прайса (5а)' });
      const import5Ms = now() - ti5;
      done = true;
      await reader5;
      rows5 = null;
      C['5a'] = { title: `Импорт ${N5} обновлений цен загрузчиком (existing: 'update', одна транзакция) и читатель тех же лотов`, limitMs: 60000, limitReadMs: 1000,
        ms: round(import5Ms), updated: rep5.updated, walMb: round((await walBytes(sql, c5.lsn)) / MB), reader: stats(lat5) };
      log('5a', JSON.stringify(C['5a']));
    }

    // 5б-пачки (критерий 5б с 15.12.2026). Открытый цикл: пачка k назначена на t0 + k·BATCH/RATE с и встаёт в очередь
    // в своё время, не дожидаясь прежних; BATCH_WORKERS загрузчиков берут пачки из очереди по порядку. Задержка пачки —
    // от назначенного времени до конца записи (с ожиданием в очереди), поэтому отставание сервера видно в ней сразу.
    // Пачка — BATCH разных лотов (детерминированный обход всех лотов) с новой ценой ±3 %, у каждого десятого — новый
    // статус; строки целиком (данные и концы), как при импорте прайса, по возрастанию id — один порядок блокировок у
    // одновременных пачек.
    if (want('5b-batch')) {
      const cur = new Map();
      for (const r of await sql.unsafe(`select id, data, links from ${S}.entity where class = 'Lot' and tenant = $1`, [tenant])) cur.set(r.id, r);
      const lots = ids.filter((id) => cur.has(id));
      const everyMs = (BATCH * 1000) / BATCH_RATE;
      const durMs = WRITE_MIN * 60000;
      const makeBatch = (k) => {
        const out = [];
        for (let j = 0; j < BATCH; j++) {
          const x = k * BATCH + j;
          const id = lots[(x * 7919) % lots.length];
          const r = cur.get(id);
          const f = ((x * 2654435761) >>> 0) / 4294967296;
          const data = { ...r.data, price: Math.max(100000, Math.round((r.data.price * (0.97 + f * 0.06)) / 1000) * 1000) };
          if (x % 10 === 0) data.status = STATUS[(STATUS.indexOf(r.data.status) + 1 + (x % 2)) % STATUS.length];
          r.data = data;
          out.push({ id, row: { $class: 'Lot', ...data, ...r.links } });
        }
        if (k % 10 === 0) touched5b.push(out[0].id);
        return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((x) => x.row);
      };
      const stopWaits = waitSampler(sql);
      const c5b = await counters(sql);
      const queue = [];
      const lat = [];
      const svc = [];
      const wait = [];
      const byMin = [];
      let fired = 0;
      let rowsDone = 0;
      let skipped = 0;
      let errors = 0;
      let dropped = 0;
      let maxQueue = 0;
      let backlogAtEnd = 0;
      let scheduling = true;
      let lastDone = 0;
      const minute = (t) => Math.floor(t / 60000);
      const bm = (m) => (byMin[m] ??= { lat: [], wait: [], rows: 0, maxQueue: 0 });
      const t0 = now();
      const drainUntil = t0 + durMs + DRAIN_MIN * 60000;
      let lastLog = t0;
      const scheduler = (async () => {
        while (now() - t0 < durMs) {
          const el = now() - t0;
          while (fired * everyMs <= el && fired * everyMs < durMs) {
            queue.push({ k: fired, sched: t0 + fired * everyMs });
            fired++;
          }
          maxQueue = Math.max(maxQueue, queue.length);
          const b = bm(minute(el));
          b.maxQueue = Math.max(b.maxQueue, queue.length);
          if (now() - lastLog > 60000) {
            lastLog = now();
            log(`5б-пачки: назначено ${fired}, записано строк ${rowsDone}, в очереди ${queue.length}, ошибок ${errors}`);
          }
          await sleep(2);
        }
        backlogAtEnd = queue.length;
        scheduling = false;
      })();
      const worker = async () => {
        for (;;) {
          if (!queue.length) {
            if (!scheduling) return;
            await sleep(1);
            continue;
          }
          if (now() > drainUntil) {
            dropped += queue.length;
            queue.length = 0;
            return;
          }
          const job = queue.shift();
          const t1 = now();
          const rows = makeBatch(job.k);
          try {
            const rep = await load(loadEnv, rows, { tenant, existing: 'update', agent: 'импорт прайса (5б-пачки)' });
            rowsDone += rep.updated;
            skipped += rep.skipped;
          } catch (e) {
            errors++;
            if (errors < 5) log('5б-пачки ошибка', /** @type {any} */ (e).code ?? /** @type {any} */ (e).message);
          }
          const t2 = now();
          lastDone = t2;
          lat.push(t2 - job.sched);
          svc.push(t2 - t1);
          wait.push(t1 - job.sched);
          const b = bm(minute(job.sched - t0));
          b.lat.push(t2 - job.sched);
          b.wait.push(t1 - job.sched);
          b.rows += rows.length;
        }
      };
      await Promise.all([scheduler, ...Array.from({ length: BATCH_WORKERS }, worker)]);
      const topWaits = await stopWaits();
      const wallMs = Math.max(durMs, lastDone - t0);
      const s = stats(lat);
      C['5b'] = {
        title: `Запись пачками загрузчиком (existing: 'update'): ${BATCH} строк в пачке, целевой темп ${BATCH_RATE} строк/с открытым циклом, ${WRITE_MIN} мин, загрузчиков ${BATCH_WORKERS}`,
        mode: 'batch', limitRowsPerSec: 1000, limitMs: 1000, limitMinutes: 30, batch: BATCH, targetRowsPerSec: BATCH_RATE, workers: BATCH_WORKERS,
        minutes: WRITE_MIN, batchesScheduled: fired, batchesDone: lat.length, rowsWritten: rowsDone, rowsSkipped: skipped, errors, dropped,
        rowsPerSec: round(rowsDone / (wallMs / 1000), 1), drainMs: round(Math.max(0, lastDone - t0 - durMs)),
        ...s, service: stats(svc),
        queue: { maxBatches: maxQueue, maxRows: maxQueue * BATCH, backlogAtEndBatches: backlogAtEnd, wait: stats(wait) },
        byMinute: byMin.map((x, m) => (x ? { minute: m + 1, batches: x.lat.length, rowsPerSec: round(x.rows / 60, 1), p50: round(percentile(x.lat, 50), 1),
          p95: round(percentile(x.lat, 95), 1), max: round(x.lat.reduce((a, y) => (y > a ? y : a), 0), 1), waitMax: round(x.wait.reduce((a, y) => (y > a ? y : a), 0), 1),
          maxQueue: x.maxQueue } : null)),
        topWaits, walMb: round((await walBytes(sql, c5b.lsn)) / MB),
      };
      C['5b'].pass = C['5b'].rowsPerSec >= 1000 && s.p95 !== null && s.p95 <= 1000 && errors === 0 && dropped === 0 && WRITE_MIN >= 30;
      log('5b-batch', JSON.stringify({ ...C['5b'], byMinute: undefined }));
    }

    // 5б-строки — справочно (критерий заменён 15.12.2026): построчная запись Lot(id).update() от жильца.
    // Сначала цена одной записи: один клиент подряд, затем 8 клиентов замкнутым циклом 60 с (предельный темп).
    if (want('5b-rows')) {
      const write1 = (id, k, tag) => me.Lot(id).update({ price: 100000 + ((k * 7919) % 900) * 1000 }, { reason: `прайс-лист ${tag}-${Math.floor(k / 1000)}, строка ${k % 1000}` }).rows();
      const single5 = await series(300, (i) => write1(pick(ids, i + 31), i, 'О'));
      const closed = [];
      const cEnd = now() + 60000;
      await Promise.all(Array.from({ length: 8 }, async (_, w) => {
        let i = w * 1000003;
        while (now() < cEnd) {
          const t1 = now();
          await write1(pick(ids, i + 53), i++, 'З');
          closed.push(now() - t1);
        }
      }));
      const closed8 = { ...stats(closed), perSec: round(closed.length / 60, 1) };
      log('5b-rows-pre', JSON.stringify({ single: single5, closed8 }));
      const stopWaits = waitSampler(sql);
      const [dead0] = await sql.unsafe(`select n_dead_tup::int as dead, n_live_tup::int as live, autovacuum_count::int as av from pg_stat_user_tables where relid = '${S}.entity'::regclass`);
      const c5b = await counters(sql);

      // 200 записей/с открытым циклом: запись уходит по расписанию, не дожидаясь прежних
      const RATE = 200;
      const durMs = ROWS_MIN * 60000;
      const wLat = [];
      const wSvc = [];
      let inflight = 0;
      let maxInflight = 0;
      let errors = 0;
      let fired = 0;
      const wStart = now();
      const pending = new Set();
      const byMin = [];
      let lastLog = 0;
      while (now() - wStart < durMs) {
        const due = Math.floor(((now() - wStart) * RATE) / 1000);
        while (fired < due) {
          const sched = wStart + (fired * 1000) / RATE;
          const k = fired++;
          const id = pick(ids, k + 17);
          if (k % 50 === 0) touched5b.push(id);
          inflight++;
          maxInflight = Math.max(maxInflight, inflight);
          const p = (async () => {
            const t1 = now();
            try {
              await write1(id, k, 'П');
            } catch (e) {
              errors++;
              if (errors < 5) log('5б-строки ошибка', /** @type {any} */ (e).code ?? /** @type {any} */ (e).message);
            }
            const t2 = now();
            (byMin[Math.floor((sched - wStart) / 60000)] ??= []).push(t2 - sched);
            wLat.push(t2 - sched);
            wSvc.push(t2 - t1);
            inflight--;
          })();
          pending.add(p);
          p.finally(() => pending.delete(p));
        }
        if (now() - lastLog > 60000) {
          lastLog = now();
          log(`5б-строки: ${fired} записей, в полёте ${inflight}`);
        }
        await sleep(2);
      }
      await Promise.all(pending);
      const wDur = now() - wStart;
      const topWaits = await stopWaits();
      const [dead1] = await sql.unsafe(`select n_dead_tup::int as dead, n_live_tup::int as live, autovacuum_count::int as av from pg_stat_user_tables where relid = '${S}.entity'::regclass`);
      const c5b1 = await counters(sql);
      C['5bRows'] = { title: `Справочно (критерий заменён 15.12.2026): запись ${RATE}/с открытым циклом ${ROWS_MIN} мин, Lot(id).update({ price }, { reason }) от жильца`,
        mode: 'rows', replaced: true, limitMs: 100,
        minutes: ROWS_MIN, writes: wLat.length, errors, achievedPerSec: round(wLat.length / (wDur / 1000), 1), maxInflight,
        ...stats(wLat), service: stats(wSvc), single: { ...single5, sample: undefined }, closed8,
        byMinute: byMin.map((x) => ({ n: x.length, p50: round(percentile(x, 50), 1), p95: round(percentile(x, 95), 1) })),
        topWaits, entityBefore: dead0, entityAfter: dead1, multixacts: Number(c5b1.mxid) - Number(c5b.mxid), walMb: round((await walBytes(sql, c5b.lsn)) / MB) };
      log('5b-rows', JSON.stringify({ ...C['5bRows'] }));
    }

    // 9. путь значения: версия, установившая текущую цену, и её автор, агент, причина
    if (want('9')) {
      const path9 = async (id) => {
        const vs = await me.Lot(id).versions();
        let k = vs.length - 1;
        const price = vs[k].data.price;
        while (k > 0 && vs[k - 1].data?.price === price) k--;
        const v = vs[k];
        return { rev: v.rev, of: vs.length, at: v.at, op: v.op, author: v.author, agent: v.agent ?? null, reason: v.reason ?? null };
      };
      const p9a = touched5b.length ? await series(300, (i) => path9(pick(touched5b, i))) : null;
      const p9b = await series(300, (i) => path9(pick(long, i)));
      const p9c = await series(300, (i) => path9(pick(delisted, i)));
      const parts = /** @type {NonNullable<typeof p9a>[]} */ ([p9a, p9b, p9c].filter(Boolean));
      C['9'] = { title: 'Путь значения: versions() лота → версия, где цена стала нынешней (rev, at, author, agent, reason)', limitMs: 100,
        after5b: p9a, long100: p9b, delisted: p9c,
        p50: Math.max(...parts.map((x) => x.p50)), p95: Math.max(...parts.map((x) => x.p95)), p99: Math.max(...parts.map((x) => x.p99)) };
      log('9', JSON.stringify(C['9']));
    }

    result.final = await sizes();
    result.freeGbStart = free0 === null ? null : round(free0, 1);
    const free1 = await freeGb();
    result.freeGbEnd = free1 === null ? null : round(free1, 1);
    result.host.loadavgEnd = loadavg().map((x) => round(x, 1));

    const dbName = (await sql`select current_database() as d`)[0].d;
    // вариант без JIT: планы find_hop и find_ids дороже jit_above_cost, и компиляция JIT занимает сотни мс (EXPLAIN 2, 3б)
    if (want('jit') && process.env.PLATFORM_JIT_OFF !== '0') {
      await sql.unsafe(`alter database ${q(dbName)} set jit = off`);
      let db3 = null;
      try {
        db3 = await connect(built.pass, { listen: false, cache: false, max: 3 });
        const me3 = await db3.resume(owner.token);
        const strip = (x) => ({ ...x, sample: undefined });
        result.jitOff = {
          '1': strip(await series(300, (i) => card(me3, pick(ids, i + 5)))),
          '2price': strip(await series(20, table('data.price', undefined, me3), 2)),
          '2area': strip(await series(20, table('data.area', 'desc', me3), 2)),
          '3a': strip(await series(10, async (i) => ({ rows: (await me3.Complex(mids[i % mids.length].id).Building().Lot().asOf(dates[i % dates.length]).rows()).length }), 1)),
          '3b': strip(await soft(() => series(3, async (i) => ({ rows: (await me3.Lot().asOf(dates[(i * 3) % dates.length]).rows()).length }), 1))),
          '3bSum': strip(await soft(() => series(3, async (i) => ({ sum: await me3.Lot().asOf(dates[(i * 5) % dates.length]).sum('data.price') }), 1))),
          '7addressUnique': strip(await series(50, async (i) => {
            const a = pick(adrs, i + 3);
            return { rows: (await me3.Address({ text: ilike(`%${a.text.slice(a.text.indexOf('ул.'))}%`) }).limit(20).rows()).length };
          })),
        };
        log('jit off', JSON.stringify(result.jitOff));
      } finally {
        await db3?.close();
        await sql.unsafe(`alter database ${q(dbName)} reset jit`);
      }
    }

    // планы запросов: auto_explain в журнал сервера на время одного прогона каждого запроса. Журнал не читается —
    // предупреждение, итог всё равно пишется.
    if (EXPLAIN_LOG && want('explain')) {
      if (explainSkip) result.explain = { skipped: explainSkip };
      else {
        try {
          await explain(sql, dbName, built.pass, owner.token, { card, table, ids, mids, dates, long, cxs, adrs, buildingIds, smalls });
          result.explain = { file: EXPLAIN_LOG };
        } catch (e) {
          result.explain = { skipped: `шаг explain не удался: ${/** @type {any} */ (e).code ?? /** @type {any} */ (e).message}` };
          log(`ПРЕДУПРЕЖДЕНИЕ: ${result.explain.skipped}`);
        }
      }
    }
  } finally {
    await db?.close().catch(() => {});
    await extraDb?.close().catch(() => {});
    await house?.close().catch(() => {});
    await app?.end({ timeout: 5 }).catch(() => {});
    if (!KEEP) {
      await demolish(ADMIN_DSN, HOUSE, { quiet: true }).catch((e) => log('demolish', e.message));
      await sql.unsafe('checkpoint').catch(() => {});
    }
    await sql.end({ timeout: 5 });
  }
  result.node = process.version;
  result.at = new Date().toISOString();
  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(outFile(`${NAME}.json`), JSON.stringify(result, null, 2) + '\n');
  await writeFile(outFile(`${NAME}.md`), report(result));
  log(`итог: ${outFile(`${NAME}.json`)}`);
}

/** Шаг explain: auto_explain на базу, по одному прогону каждого запроса, кусок журнала сервера — в PLATFORM_EXPLAIN_LOG. */
async function explain(sql, dbName, pass, token, w) {
  const pgLog = /** @type {string} */ (PG_LOG); // задан: main() проверяет PLATFORM_PG_LOG до шага explain
  const sets = { session_preload_libraries: 'auto_explain', 'auto_explain.log_min_duration': '3', 'auto_explain.log_analyze': 'on',
    'auto_explain.log_buffers': 'on', 'auto_explain.log_nested_statements': 'on', 'auto_explain.log_timing': 'on', 'auto_explain.log_triggers': 'on' };
  const before = (await stat(pgLog)).size;
  try {
    for (const [k, v] of Object.entries(sets)) await sql.unsafe(`alter database ${q(dbName)} set ${k} = '${v}'`);
    const db2 = await connect(pass, { listen: false, cache: false, max: 1 });
    try {
      const me2 = await db2.resume(token);
      const mark = async (label) => { await sql.unsafe(`do $$ begin raise log 'PLATFORM-EXPLAIN %', ${`'${label}'`}; end $$`); };
      await mark('1 card'); await w.card(me2, w.ids[5]);
      await mark('2 table price'); await w.table('data.price', undefined, me2)();
      await mark('3a asOf complex'); await me2.Complex(w.mids[0].id).Building().Lot().asOf(w.dates[5]).rows();
      await mark('3b asOf all'); await soft(() => me2.Lot().asOf(w.dates[5]).sum('data.price'));
      await mark('4 versions long'); await me2.Lot(w.long[3]).versions();
      await mark('7 complex ilike'); await me2.Complex({ name: ilike(`%${w.cxs[7].name.slice(w.cxs[7].name.indexOf('»') - 6)}%`) }).limit(20).rows();
      await mark('7 address ilike'); await me2.Address({ text: ilike(`%${w.adrs[7].text.slice(w.adrs[7].text.indexOf('ул.'))}%`) }).limit(20).rows();
      await mark('8 building lots'); await me2.Building(w.buildingIds[9]).Lot().rows();
      await mark('8 complex lots'); await me2.Complex(w.smalls[3].id).Building().Lot().rows();
      // первая запись соединения платит за разбор функций — план берём у третьей
      for (const k of [11, 12, 13]) {
        await mark(`5b update ${k}`);
        await me2.Lot(w.ids[k]).update({ price: 1234000 + k * 1000 }, { reason: 'план запроса' }).rows();
      }
      await mark('end');
    } finally {
      await db2.close();
    }
  } finally {
    for (const k of Object.keys(sets)) await sql.unsafe(`alter database ${q(dbName)} reset ${k}`);
  }
  await sleep(500);
  const after = (await stat(pgLog)).size;
  const fh = await open(pgLog, 'r');
  const buf = Buffer.alloc(Math.max(0, after - before));
  await fh.read(buf, 0, buf.length, before);
  await fh.close();
  await writeFile(/** @type {string} */ (EXPLAIN_LOG), buf);
  log(`планы: ${round(buf.length / 1024)} КБ → ${EXPLAIN_LOG}`);
}

/** Таблица критериев одного прогона: порог, факт, прошёл. Три числа — p50 / p95 / p99. */
function report(r) {
  const C = r.criteria;
  const ms = (x) => (x === undefined || x === null ? '—' : `${x} мс`);
  const yes = (b) => (b === null ? 'порога нет' : b ? 'да' : '**нет**');
  const line = (n, title, limit, fact, pass) => `| ${n} | ${title} | ${limit} | ${fact} | ${yes(pass)} |`;
  const rows = [];
  const pc = (c) => `p50 ${ms(c.p50)}, p95 ${ms(c.p95)}, p99 ${ms(c.p99)}`;
  if (C['1']) rows.push(line('1', 'Карточка лота', 'p95 ≤ 50 мс', `три запроса подряд: ${pc(C['1'])}; параллельно: ${C['1'].parallel ? pc(C['1'].parallel) : '—'}`, C['1'].p95 <= 50));
  if (C['2']) rows.push(line('2', 'Таблица 10 тыс. строк (цена / площадь)', 'p95 ≤ 1 с', `цена: ${pc(C['2'].byPrice)}; площадь: ${pc(C['2'].byArea)}; строк ${C['2'].byPrice.sample?.rows}`, C['2'].p95 <= 1000));
  if (C['3a']) rows.push(line('3а', 'Срез на дату, лоты ЖК', 'p95 ≤ 2 с', `${pc(C['3a'])}; строк ${C['3a'].sample?.rows}`, C['3a'].p95 <= 2000));
  if (C['3b']) rows.push(line('3б', 'Срез «цена на дату», все лоты', 'порога нет', `rows(): ${pc(C['3b'])} (строк ${C['3b'].sample?.rows}); sum: ${pc(C['3b'].sumAsOf)}`, null));
  if (C['4']) rows.push(line('4', 'История значения (versions)', 'p95 ≤ 50 мс', `обычные: ${pc(C['4'].normal)}; 100 версий: ${pc(C['4'].long100)}`, C['4'].p95 <= 50));
  if (C['5a']) rows.push(line('5а', 'Пачка обновлений цен', '≤ 60 с; чтение ≤ 1 с', `${round(C['5a'].ms / 1000)} с на ${C['5a'].updated} строк; чтение max ${ms(C['5a'].reader.max)}, p99 ${ms(C['5a'].reader.p99)}`, C['5a'].ms <= 60000 && C['5a'].reader.max <= 1000));
  const B = C['5b'];
  if (B) {
    rows.push(line('5б', `Запись пачками по ${B.batch} строк, цель ${B.targetRowsPerSec} строк/с, ${B.minutes} мин`, '≥ 1000 строк/с 30 мин; задержка пачки p95 ≤ 1 с',
      `темп ${B.rowsPerSec} строк/с; задержка пачки p50 ${ms(B.p50)}, p95 ${ms(B.p95)}, max ${ms(B.max)}; очередь до ${B.queue.maxBatches} пачек, ожидание max ${ms(B.queue.wait.max)}; ошибок ${B.errors}, брошено ${B.dropped}`,
      B.pass));
  }
  const R = C['5bRows'];
  if (R) rows.push(line('5б-строки', `Справочно, критерий заменён: запись 200/с, ${R.minutes} мин`, 'прежний: p95 ≤ 100 мс', `${pc(R)}; темп ${R.achievedPerSec}/с, ошибок ${R.errors}`, R.p95 <= 100 && R.errors === 0));
  if (C['6']) rows.push(line('6', '15 читателей + импорт', 'p95 не хуже вдвое', `без импорта p95 ${ms(C['6'].baseline.p95)}; с импортом p95 ${ms(C['6'].underImport.p95)} (×${C['6'].ratioP95})`, C['6'].ratioP95 <= 2));
  if (C['7']) rows.push(line('7', 'Поиск ilike (ЖК, адрес)', 'p95 ≤ 200 мс', `ЖК точный ${ms(C['7'].complexUnique.p95)}, ЖК слово ${ms(C['7'].complexWord.p95)}, адрес точный ${ms(C['7'].addressUnique.p95)}, адрес слово ${ms(C['7'].addressWord.p95)}`, C['7'].p95 <= 200));
  if (C['8']) rows.push(line('8', 'Кандидаты по строению / ЖК', 'p95 ≤ 20 мс', `строение ${ms(C['8'].byBuilding.p95)}, ЖК (60 лотов) ${ms(C['8'].byComplex60.p95)}, строения ЖК ${ms(C['8'].buildingsOfComplex.p95)}`, C['8'].p95 <= 20));
  if (C['9']) rows.push(line('9', 'Путь значения', 'p95 ≤ 100 мс', `после 5б ${ms(C['9'].after5b?.p95)}, 100 версий ${ms(C['9'].long100.p95)}, исчезавшие ${ms(C['9'].delisted.p95)}`, C['9'].p95 <= 100));
  const J = r.jitOff;
  const jit = !J ? '' : `
Без JIT (\`jit = off\` для базы, тот же дом после всех замеров): карточка p95 ${ms(J['1'].p95)}; таблица по цене p95 ${ms(J['2price'].p95)},
по площади p95 ${ms(J['2area'].p95)}; срез ЖК p95 ${ms(J['3a'].p95)}; срез всех лотов rows() p50 ${ms(J['3b'].p50)}, sum p50 ${ms(J['3bSum'].p50)};
поиск адреса p95 ${ms(J['7addressUnique'].p95)}.
`;
  const minutes = B?.byMinute?.filter(Boolean) ?? [];
  const perMin = !minutes.length ? '' : `
5б по минутам (минута назначения пачки): ${minutes.map((x) => `${x.minute}: ${x.rowsPerSec} строк/с, p95 ${x.p95} мс, очередь ${x.maxQueue}`).join('; ')}.
`;
  const loadLine = r.reused
    ? `Дом взят из прошлого прогона (PLATFORM_REUSE=1), заливки не было; схема ${r.start?.schemaMb} МБ в начале.`
    : `Заливка: ${r.load?.rows} строк за ${round((r.load?.ms ?? 0) / 1000)} с, WAL ${r.load?.walMb} МБ, схема ${r.load?.schemaMb} МБ
(entity ${r.load?.entityMb}, log ${r.load?.logMb}), ${r.load?.bytesPerLot} байт на лот.`;
  return `# Замер реестра объектов недвижимости (#29), один прогон

Итог скрипта \`bench/platform.mjs\`; разбор по нескольким прогонам — \`results/platform.md\`.

Дата: ${r.at}. Шаги: ${r.steps?.join(', ')}. PostgreSQL ${r.settings.server_version}, Node ${r.node}. Настройки: shared_buffers ${r.settings.shared_buffers},
max_wal_size ${r.settings.max_wal_size}, work_mem ${r.settings.work_mem}, effective_cache_size ${r.settings.effective_cache_size},
data_checksums ${r.settings.data_checksums}, synchronous_commit ${r.settings.synchronous_commit}, jit ${r.settings.jit}. Сервер: ${r.host?.cpus} ядер;
средняя загрузка (load average, 1/5/15 мин) в начале ${r.host?.loadavgStart?.join(' / ')}, в конце ${r.host?.loadavgEnd?.join(' / ')}.

Масштаб: ${r.lots} лотов (у потребителя — ${r.consumerLots}); сущностей ${r.counts?.entities}, версий лотов ${r.counts?.lotVersions}
(лотов со 100 версиями ${r.counts?.longLots}, «исчез и вернулся» ${r.counts?.delistedLots}), концов ${r.counts?.links}.
${loadLine}

| № | Замер | Порог | Факт | Прошёл |
|---|---|---|---|---|
${rows.join('\n')}
${perMin}${jit}`;
}

await main();
