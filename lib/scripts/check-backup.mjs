#!/usr/bin/env node
/**
 * Проверка резервной копии и восстановления дома — шаг `backup` в prerelease (план прод-уровня, П4, решение владельца
 * 15.12.2026: инструкция README «Резервная копия и восстановление» и её проверка, без нового кода в пакете).
 *
 *   node scripts/check-backup.mjs        — из собранного lib/dist (prerelease запускает шаг после «lib build»)
 *
 * Эталон (вход → ожидаемое; источник — README, раздел «Резервная копия и восстановление», 15.12.2026):
 *   1) setup(мастер-ключ, 'bkp_check', { seeds: ['booking'] }) → квартира, приглашение, вход паролем, запись
 *      Org → Service и её правка, ключ API жильца; снимок: число строк и md5 содержимого таблиц entity, log, secret дома;
 *   2) копия: `pg_dump -Fc -n '"v2.bkp_check"'` и роли дома из `pg_dumpall --roles-only`;
 *   3) авария: demolish() — схема и роли дома удалены;
 *   4) восстановление в чистую базу `<база>_bkp_restore`: create extension pgcrypto → роли → `pg_restore`;
 *      ожидается: те же числа строк и md5 всех трёх таблиц;
 *   5) прежний пропуск (в нём база заменена на восстановленную) подключает консьержа, квартира на месте, жилец входит
 *      тем же паролем и ключом API, читает свою запись с историей; повторный setup() на восстановленной базе — created: false
 *      и прежний пропуск как есть, со старым именем базы (пропуск хранится в доме целиком);
 *   6) setup({ rotate: true }) — новый пропуск ведёт в восстановленную базу и подключается, прежний отклоняется
 *      auth_failed (пропуск лежит в копии открытым текстом — README велит менять его после восстановления).
 *   Уборка: demolish() в обеих базах, удаление восстановленной базы.
 *
 * Мастер-ключ — ENTITY_DSN (роль с правом создавать роли и базы); клиент PostgreSQL 18 (pg_dump, pg_restore,
 * pg_dumpall) — из PG_BIN или из PATH; клиент старше сервера не подходит — шаг падает с подсказкой.
 */
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { setup, demolish, connect } from '../dist/index.js';
import { postman, takeLetter } from '../bench/_postman.mjs';

const DSN = process.env.ENTITY_DSN || 'postgres://postgres:test@localhost:15433/letopis';
const HOUSE = process.env.LETOPIS_BKP_HOUSE || 'bkp_check';
const SCHEMA = `v2.${HOUSE}`;
const src = new URL(DSN);
const RESTORE_DB = `${src.pathname.slice(1) || 'postgres'}_bkp_restore`;
const withDb = (dsn, db) => {
  const u = new URL(dsn);
  u.pathname = `/${db}`;
  return u.toString();
};
const RESTORE_DSN = withDb(DSN, RESTORE_DB);
const bin = (name) => (process.env.PG_BIN ? join(process.env.PG_BIN, name) : name);
const pgEnv = { ...process.env, PGPASSWORD: decodeURIComponent(src.password) };
const conn = ['-h', src.hostname, '-p', src.port || '5432', '-U', decodeURIComponent(src.username)];
const pg = (name, args) => execFileSync(bin(name), [...conn, ...args], { env: pgEnv, encoding: 'utf8', stdio: 'pipe' });

const must = (cond, what) => {
  if (!cond) throw new Error(what);
};
const done = [];
const step = (text) => {
  done.push(text);
  console.log(`✓ ${text}`);
};

/** Число строк и md5 содержимого трёх таблиц дома — по сырым строкам, в порядке первичного ключа. */
async function fingerprint(dsn) {
  const sql = postgres(dsn, { max: 1, onnotice: () => {} });
  try {
    const out = {};
    for (const t of ['entity', 'log', 'secret']) {
      const [r] = await sql.unsafe(
        `select count(*)::int as n, md5(coalesce(string_agg(t::text, E'\\n' order by t::text), '')) as h from "${SCHEMA}".${t} t`,
      );
      out[t] = { n: r.n, h: r.h };
    }
    return out;
  } finally {
    await sql.end({ timeout: 1 });
  }
}

async function admin(dsn, fn) {
  const sql = postgres(dsn, { max: 1, onnotice: () => {} });
  try {
    return await fn(sql);
  } finally {
    await sql.end({ timeout: 1 });
  }
}

async function cleanup() {
  await demolish(DSN, HOUSE, { quiet: true }).catch(() => {});
  const exists = await admin(DSN, (sql) => sql`select 1 from pg_database where datname = ${RESTORE_DB}`);
  if (exists.length) {
    await demolish(RESTORE_DSN, HOUSE, { quiet: true }).catch(() => {});
    await admin(DSN, (sql) => sql.unsafe(`drop database if exists "${RESTORE_DB}" with (force)`));
  }
  // роли дома общие на кластер: после неудачного прогона их мог оставить pg_restore
  await admin(DSN, async (sql) => {
    for (const r of [`letopis_c_${HOUSE}`, `letopis_a_${HOUSE}`]) {
      const [x] = await sql`select 1 as y from pg_roles where rolname = ${r}`;
      if (x) await sql.unsafe(`drop owned by "${r}" cascade; drop role "${r}"`);
    }
  });
}

const dir = await mkdtemp(join(tmpdir(), 'letopis-bkp-'));
try {
  // 0) клиент PostgreSQL не старше сервера
  const client = Number((execFileSync(bin('pg_dump'), ['--version'], { encoding: 'utf8' }).match(/(\d+)(?:\.\d+)?/) ?? [])[1]);
  const server = await admin(DSN, async (sql) => Number((await sql`show server_version_num`)[0].server_version_num) / 10000 | 0);
  must(client >= server, `pg_dump ${client} не снимет копию с сервера ${server}: нужен клиент PostgreSQL ${server} (PG_BIN или PATH)`);
  await cleanup();

  // 1) дом с данными
  const r = await setup(DSN, HOUSE, { seeds: ['booking'], quiet: true });
  must(r.created, `setup(): дом ${SCHEMA} не построен`);
  const pass = r.pass;
  const key = { email: 'owner@bkp.local', password: 'Bkp-check-2026!' };
  let serviceId, apiKey;
  {
    const db = await connect(pass, { listen: false, cache: false, max: 2, postman });
    try {
      await db.createTenant('bkpcheck');
      const room = await db.in('bkpcheck');
      await room.invite({ email: key.email }, ['owner']);
      await (await db.accept(takeLetter(key.email, 'invite').token, { password: key.password })).close();
      const me = await db.open(key);
      try {
        const w = await me.Org().create({ name: 'bkp' }).Service().create({ name: 'Стрижка', duration: 45 }).rows();
        serviceId = w[0].id;
        await me.Service(serviceId).update({ duration: 50 }).rows();
        apiKey = (await me.keys.issueApiKey({ name: 'bkp' })).key;
      } finally {
        await me.close();
      }
    } finally {
      await db.close();
    }
  }
  const before = await fingerprint(DSN);
  must(before.entity.n > 0 && before.log.n > 0 && before.secret.n > 0, `данные дома: ${JSON.stringify(before)}`);
  step(`дом ${HOUSE}: entity ${before.entity.n}, log ${before.log.n}, secret ${before.secret.n} строк`);

  // 2) копия: схема дома и его роли
  const dump = join(dir, `${HOUSE}.dump`);
  pg('pg_dump', ['-d', src.pathname.slice(1), '-Fc', '-n', `"${SCHEMA}"`, '-f', dump]);
  const roleRe = new RegExp(`^(?:CREATE|ALTER) ROLE letopis_[ac]_${HOUSE}[ ;]|^GRANT letopis_a_${HOUSE} TO letopis_c_${HOUSE} `);
  const roles = pg('pg_dumpall', ['--roles-only']).split('\n').filter((l) => roleRe.test(l));
  must(roles.length >= 4, `роли дома в pg_dumpall --roles-only: ${roles.length} строк`);
  const rolesFile = join(dir, 'roles.sql');
  await writeFile(rolesFile, roles.join('\n') + '\n');
  step(`копия: pg_dump -Fc -n '"${SCHEMA}"' и ${roles.length} строк ролей из pg_dumpall --roles-only (клиент ${client})`);

  // 3) авария: дома нет
  const gone = await demolish(DSN, HOUSE, { quiet: true });
  must(gone.dropped, 'demolish() не снёс дом');
  const left = await admin(DSN, (sql) => sql`select rolname from pg_roles where rolname in (${`letopis_a_${HOUSE}`}, ${`letopis_c_${HOUSE}`})`);
  must(left.length === 0, `после demolish() остались роли: ${left.map((x) => x.rolname)}`);
  step('авария: demolish() — схемы и ролей дома нет');

  // 4) восстановление в чистую базу
  await admin(DSN, (sql) => sql.unsafe(`create database "${RESTORE_DB}" template template0`));
  pg('psql', ['-d', RESTORE_DB, '-v', 'ON_ERROR_STOP=1', '-q', '-c', 'create extension if not exists pgcrypto']);
  pg('psql', ['-d', RESTORE_DB, '-v', 'ON_ERROR_STOP=1', '-q', '-f', rolesFile]);
  pg('pg_restore', ['-d', RESTORE_DB, '--exit-on-error', dump]);
  const after = await fingerprint(RESTORE_DSN);
  for (const t of ['entity', 'log', 'secret']) {
    must(after[t].n === before[t].n && after[t].h === before[t].h, `${t}: было ${JSON.stringify(before[t])}, стало ${JSON.stringify(after[t])}`);
  }
  step(`восстановление в ${RESTORE_DB}: число строк и md5 entity, log, secret совпали`);

  // 5) прежний пропуск, вход жильца, повторный setup()
  const restoredPass = withDb(pass, RESTORE_DB);
  {
    const db = await connect(restoredPass, { listen: false, cache: false, max: 2, postman });
    try {
      const names = (await db.tenants()).map((t) => t.name);
      must(names.includes('bkpcheck'), `квартиры после восстановления: ${names}`);
      const me = await db.open(key);
      try {
        const rows = await me.Service({ name: 'Стрижка' }).rows();
        must(rows.length === 1 && rows[0].id === serviceId && rows[0].data?.duration === 50, `чтение жильца: ${JSON.stringify(rows)}`);
        const versions = await me.Service(serviceId).versions();
        must(versions.length >= 2, `история записи: ${versions.length} версий`);
      } finally {
        await me.close();
      }
      const agent = await db.open({ apiKey });
      try {
        const ids = await agent.Service({ name: 'Стрижка' }).ids();
        must(ids.length === 1 && ids[0] === serviceId, `вход ключом API после восстановления: ${JSON.stringify(ids)}`);
      } finally {
        await agent.close();
      }
    } finally {
      await db.close();
    }
  }
  const again = await setup(RESTORE_DSN, HOUSE, { quiet: true });
  // пропуск хранится в доме целиком, со старым именем базы: setup() отдаёт его как есть
  must(!again.created && again.pass === pass, `повторный setup() после восстановления: created ${again.created}, пропуск ${again.pass === pass ? 'прежний' : 'другой'}`);
  step('прежний пропуск (база заменена на восстановленную) подключает консьержа, жилец входит паролем и ключом API и читает запись с историей; повторный setup() — тот же дом и прежний пропуск со старым именем базы');

  // 6) пропуск из копии меняют
  const rot = await setup(RESTORE_DSN, HOUSE, { rotate: true, quiet: true });
  const stale = await connect(restoredPass, { listen: false, cache: false, max: 1 }).then(
    async (db) => {
      await db.close();
      return 'подключено';
    },
    (e) => e.code,
  );
  must(rot.pass !== restoredPass && stale === 'auth_failed', `rotate: новый пропуск ${rot.pass !== restoredPass}, прежний — ${stale}`);
  must(new URL(rot.pass).pathname === `/${RESTORE_DB}`, `пропуск после rotate ведёт в ${new URL(rot.pass).pathname}, ждали /${RESTORE_DB}`);
  const fresh = await connect(rot.pass, { listen: false, cache: false, max: 1 });
  await fresh.close();
  step('setup({ rotate: true }) — новый пропуск на восстановленную базу подключается, прежний из копии отклонён (auth_failed)');

  console.log(`ok: копия и восстановление дома — ${done.length} проверок`);
} catch (e) {
  console.error(`backup: ${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e}`);
  process.exitCode = 1;
} finally {
  await cleanup().catch((e) => console.error(`уборка: ${e?.message ?? e}`));
  await rm(dir, { recursive: true, force: true });
}
