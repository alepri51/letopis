#!/usr/bin/env node
/**
 * Проверка обновления дома прошлой ревизии — шаг `migrate` в prerelease (пакет 4.1, задача #28 «Обновление базы между
 * версиями», план владельца 16.12.2026).
 *
 *   node scripts/check-migrate.mjs        — из собранного lib/dist (prerelease запускает шаг после «lib build»)
 *
 * Механизм: setup() на доме ревизии FIRST_REVISION ≤ N < DDL_REVISION накатывает миграции lib/sql/migrate/NNNN-*.sql
 * с номером выше N, затем файлы ядра — одной транзакцией под блокировкой дома. Настоящих миграций у 4.x пока нет
 * (FIRST_REVISION = DDL_REVISION), поэтому проверка зовёт механизм наката install() напрямую, с внутренними опциями
 * migrateFrom (ревизия, от которой считать миграции) и migrationsDir (каталог проверочных миграций).
 *
 * Эталон (вход → ожидаемое; источник — критерии задачи #28 и план пакета 4.1, одобренный владельцем 16.12.2026; 16.12.2026):
 *   1) setup(мастер-ключ, 'mig_check', { seeds: ['booking'] }) → квартира, жилец с паролем, запись Org → Service и её
 *      правка; снимок: число строк и md5 содержимого таблиц entity, log, secret дома (secret — без служебных строк-замков
 *      LOCK: повторный накат заводит недостающие; прежние должны остаться);
 *   2) накат от ревизии DDL_REVISION − 1 с каталогом: 0011-old.sql (номер не выше ревизии дома — пропускается),
 *      NNNN-check.sql (перенос данных: таблица mig_check с числом сущностей по классам), NNNN+1-future.sql (номер выше
 *      DDL_REVISION — пропускается), README.md (не миграция) → накатан ровно NNNN-check.sql; в mig_check сумма равна
 *      числу строк entity; entity, log, secret — те же числа строк и md5; штамп ревизии — DDL_REVISION;
 *   3) после обновления жилец входит тем же паролем и читает свою запись с историей (2 версии);
 *   4) падение посреди: NNNN-a-ok.sql (создаёт таблицу mig_partial) и NNNN-b-fail.sql (деление на ноль) → ошибка
 *      «letopis.setup: migrate/NNNN-b-fail.sql: …»; таблицы mig_partial нет, entity, log, secret и комментарий схемы —
 *      как до попытки;
 *   5) обычный setup() на доме текущей ревизии — created: false, поля upgraded нет, прежний пропуск.
 *   Уборка: demolish().
 *
 * Мастер-ключ — ENTITY_DSN (роль с правом создавать роли и базы).
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { setup, demolish, connect, DDL_REVISION } from '../dist/index.js';
import { install } from '../dist/up.js';
import { postman, takeLetter } from '../bench/_postman.mjs';

const DSN = process.env.ENTITY_DSN || 'postgres://postgres:test@localhost:15433/letopis';
const HOUSE = process.env.LETOPIS_MIG_HOUSE || 'mig_check';
const SCHEMA = `v2.${HOUSE}`;
const APP = `letopis_a_${HOUSE}`;
const REV = DDL_REVISION;
const num = (n) => String(n).padStart(4, '0');

const must = (cond, what) => {
  if (!cond) throw new Error(what);
};
const done = [];
const step = (text) => {
  done.push(text);
  console.log(`✓ ${text}`);
};

async function admin(fn) {
  const sql = postgres(DSN, { max: 1, onnotice: () => {} });
  try {
    return await fn(sql);
  } finally {
    await sql.end({ timeout: 1 });
  }
}

/**
 * Число строк и md5 содержимого таблиц entity, log, secret дома и комментарий схемы (штамп ревизии). Строки-замки
 * (secret вида LOCK) — служебные: повторный накат заводит недостающие для семейств всех классов (seed_system), поэтому
 * они сверяются отдельно — прежние на месте.
 */
const fingerprint = () => admin(async (sql) => {
  const out = {};
  for (const [t, where] of [['entity', ''], ['log', ''], ['secret', ` where t.kind <> 'LOCK'`]]) {
    const [r] = await sql.unsafe(
      `select count(*)::int as n, md5(coalesce(string_agg(t::text, E'\\n' order by t::text), '')) as h from "${SCHEMA}".${t} t${where}`,
    );
    out[t] = { n: r.n, h: r.h };
  }
  out.locks = (await sql.unsafe(`select id::text from "${SCHEMA}".secret where kind = 'LOCK'`)).map((x) => x.id);
  const [c] = await sql`select obj_description(oid, 'pg_namespace') as c from pg_namespace where nspname = ${SCHEMA}`;
  out.stamp = c?.c ?? null;
  return out;
});
const same = (a, b) => ['entity', 'log', 'secret'].every((t) => a[t].n === b[t].n && a[t].h === b[t].h)
  && a.locks.every((id) => b.locks.includes(id));
const show = (f) => JSON.stringify({ entity: f.entity, log: f.log, secret: f.secret, locks: f.locks.length, stamp: f.stamp });
const hasTable = (name) => admin(async (sql) => (await sql`select 1 from pg_tables where schemaname = ${SCHEMA} and tablename = ${name}`).length > 0);

/** Механизм наката с проверочными миграциями — как setup() на доме ревизии from. */
const migrate = (dir, from) => admin((sql) => install(sql, { schema: SCHEMA, app: APP, migrateFrom: from, migrationsDir: dir }));

const dirOk = await mkdtemp(join(tmpdir(), 'letopis-mig-ok-'));
const dirFail = await mkdtemp(join(tmpdir(), 'letopis-mig-fail-'));
try {
  await demolish(DSN, HOUSE, { quiet: true }).catch(() => {});

  // 1) дом с данными
  const r = await setup(DSN, HOUSE, { seeds: ['booking'], quiet: true });
  must(r.created && r.revision === REV, `setup(): дом ${SCHEMA} не построен (created ${r.created}, ревизия ${r.revision})`);
  must(!('upgraded' in r), 'setup() нового дома вернул upgraded');
  const key = { email: 'owner@mig.local', password: 'Mig-check-2026!' };
  let serviceId;
  {
    const db = await connect(r.pass, { listen: false, cache: false, max: 2, postman });
    try {
      await db.createTenant('migcheck');
      const room = await db.in('migcheck');
      await room.invite({ email: key.email }, ['owner']);
      await (await db.accept(takeLetter(key.email, 'invite').token, { password: key.password })).close();
      const me = await db.open(key);
      try {
        const w = await me.Org().create({ name: 'mig' }).Service().create({ name: 'Стрижка', duration: 45 }).rows();
        serviceId = w[0].id;
        await me.Service(serviceId).update({ duration: 50 }).rows();
      } finally {
        await me.close();
      }
    } finally {
      await db.close();
    }
  }
  const before = await fingerprint();
  must(before.entity.n > 0 && before.log.n > 0 && before.secret.n > 0, `данные дома: ${show(before)}`);
  must(new RegExp(`ddl_revision=${REV}\\b`).test(before.stamp ?? ''), `штамп до наката: ${before.stamp}`);
  step(`дом ${SCHEMA} ревизии ${REV} с данными: entity ${before.entity.n}, log ${before.log.n}, secret ${before.secret.n} строк`);

  // 2) обновление с ревизии REV − 1: накатывается только миграция с номером в (REV − 1, REV]
  await writeFile(join(dirOk, `${num(REV - 1)}-old.sql`), 'select 1/0; -- номер не выше ревизии дома: не накатывается\n');
  await writeFile(join(dirOk, `${num(REV)}-check.sql`), `-- перенос данных: число сущностей по классам
create table @SCHEMA@.mig_check as select class, count(*)::int as n from @SCHEMA@.entity group by class;\n`);
  await writeFile(join(dirOk, `${num(REV + 1)}-future.sql`), 'select 1/0; -- номер выше DDL_REVISION: не накатывается\n');
  await writeFile(join(dirOk, 'README.md'), 'не миграция\n');
  const up = await migrate(dirOk, REV - 1);
  must(JSON.stringify(up.migrations) === JSON.stringify([`${num(REV)}-check.sql`]), `накатаны миграции ${JSON.stringify(up.migrations)}`);
  const moved = await admin(async (sql) => (await sql.unsafe(`select coalesce(sum(n), 0)::int as s from "${SCHEMA}".mig_check`))[0].s);
  const after = await fingerprint();
  must(moved === before.entity.n, `перенос данных: в mig_check ${moved}, в entity ${before.entity.n}`);
  must(same(before, after), `после обновления данные другие: до ${show(before)}, после ${show(after)}`);
  must(new RegExp(`ddl_revision=${REV}\\b`).test(after.stamp ?? ''), `штамп после наката: ${after.stamp}`);
  step(`накат с ревизии ${REV - 1}: применена только ${num(REV)}-check.sql (${num(REV - 1)}, ${num(REV + 1)} и README пропущены), перенос ${moved} = ${before.entity.n}; entity, log, secret — те же числа строк и md5; штамп — ревизия ${REV}`);
  await admin((sql) => sql.unsafe(`drop table "${SCHEMA}".mig_check`));

  // 3) жилец входит после обновления и видит запись с историей
  {
    const db = await connect(r.pass, { listen: false, cache: false, max: 2 });
    try {
      const me = await db.open(key);
      try {
        const [s] = await me.Service(serviceId).rows();
        must(s?.data?.duration === 50, `запись после обновления: ${JSON.stringify(s)}`);
        const hist = await me.Service(serviceId).versions();
        must(hist.length === 2, `история записи после обновления: ${hist.length} версий, ждали 2`);
      } finally {
        await me.close();
      }
    } finally {
      await db.close();
    }
  }
  step('после обновления жилец входит тем же паролем и читает запись с историей (2 версии)');

  // 4) падение посреди цепочки — всё откатывается
  await writeFile(join(dirFail, `${num(REV)}-a-ok.sql`), 'create table @SCHEMA@.mig_partial (x int);\ninsert into @SCHEMA@.mig_partial values (1);\n');
  await writeFile(join(dirFail, `${num(REV)}-b-fail.sql`), 'select 1/0;\n');
  const pre = await fingerprint();
  const err = await migrate(dirFail, REV - 1).then(() => null, (e) => e);
  must(err, 'миграция с ошибкой прошла');
  must(String(err.message).startsWith(`letopis.setup: migrate/${num(REV)}-b-fail.sql: `), `текст ошибки: ${err.message}`);
  const post = await fingerprint();
  must(!(await hasTable('mig_partial')), 'после отката осталась таблица mig_partial первой миграции');
  must(same(pre, post) && pre.locks.length === post.locks.length && pre.stamp === post.stamp, `после отката данные или штамп другие: до ${show(pre)}, после ${show(post)}`);
  step(`падение во второй миграции — «${String(err.message).slice(0, 60)}…»; первая миграция откатилась, entity, log, secret и штамп — как до попытки`);

  // 5) обычный setup() на доме текущей ревизии — повторный накат без обновления
  const again = await setup(DSN, HOUSE, { quiet: true });
  must(!again.created && !('upgraded' in again) && again.pass === r.pass, `повторный setup(): created ${again.created}, upgraded ${JSON.stringify(again.upgraded)}, пропуск ${again.pass === r.pass ? 'прежний' : 'другой'}`);
  step('обычный setup() на доме текущей ревизии — тот же дом, без обновления, прежний пропуск');

  console.log(`ok: обновление дома между ревизиями — ${done.length} проверок`);
} catch (e) {
  console.error(`migrate: ${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e}`);
  process.exitCode = 1;
} finally {
  await demolish(DSN, HOUSE, { quiet: true }).catch((e) => console.error(`уборка: ${e?.message ?? e}`));
  await rm(dirOk, { recursive: true, force: true });
  await rm(dirFail, { recursive: true, force: true });
}
