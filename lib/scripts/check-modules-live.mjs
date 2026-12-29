#!/usr/bin/env node
/**
 * Автономность модулей на живой базе — шаг `modules` в prerelease (пакет 5.0, задача #71; решение — ADR 0001).
 *
 *   node scripts/check-modules-live.mjs   — из собранного lib/dist (prerelease запускает шаг после «lib build»)
 *
 * Эталон (вход → ожидаемое; источник — план 5.0, одобренный владельцем 29.12.2026, задача 4; 29.12.2026):
 *   0) граница в исходниках (scripts/check-modules.mjs): у каждой функции один модуль, база не вызывает вход;
 *   1) setup(мастер-ключ, 'mod_core', { auth: false }) → в схеме ровно функции lib/sql/core, ни одной из lib/sql/auth;
 *      индексов входа (secret_invite, secret_sweep_code) нет; maintain_ext — заглушка; db.maintain() консьержа отвечает;
 *   2) setup(мастер-ключ, 'mod_full') → функции обоих модулей, индексы входа есть, maintain_ext — уборка кодов;
 *      штамп движка (engine, sql в комментарии схемы) тот же, что у дома из шага 1;
 *   3) повторный setup(мастер-ключ, 'mod_core') без опции → created: false, тот же пропуск, модуль входа доставлен
 *      (набор функций — как в шаге 2);
 *   4) setup(мастер-ключ, 'mod_full', { auth: false }) → модуль входа остаётся, maintain_ext — уборка кодов (не
 *      заглушка), в warnings — boot.auth_kept (ошибка найдена при вычитке 29.12.2026: накат одной базы ставил заглушку).
 *   Уборка: demolish() обоих домов.
 *
 * Мастер-ключ — ENTITY_DSN (роль с правом создавать роли и базы).
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { setup, demolish, connect } from '../dist/index.js';

const DSN = process.env.ENTITY_DSN || 'postgres://postgres:test@localhost:15433/letopis';
const HERE = dirname(fileURLToPath(import.meta.url));
const SQL = join(HERE, '..', 'sql');
const done = [];

function ok(cond, text) {
  if (!cond) throw new Error(`modules: ${text}`);
  done.push(text);
  console.log(`✓ ${text}`);
}

/** Имена функций модуля по его файлам (create or replace function|procedure @SCHEMA@.имя). */
function moduleFunctions(m) {
  const names = new Set();
  for (const f of readdirSync(join(SQL, m)).filter((x) => /^\d.*\.sql$/.test(x))) {
    for (const [, n] of readFileSync(join(SQL, m, f), 'utf8').matchAll(/create\s+or\s+replace\s+(?:function|procedure)\s+@SCHEMA@\.([a-z0-9_]+)/gi)) names.add(n);
  }
  return names;
}

const CORE = moduleFunctions('core');
const AUTH = new Set([...moduleFunctions('auth')].filter((n) => !CORE.has(n))); // точки расширения — функции базы
const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

const sql = postgres(DSN, { max: 1, onnotice: () => {} });
const state = async (house) => {
  const schema = `v2.${house}`;
  const fns = new Set((await sql`select distinct p.proname as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = ${schema}`).map((r) => r.n));
  const idx = new Set((await sql`select indexname as n from pg_indexes where schemaname = ${schema}
    and indexname in ('secret_invite', 'secret_sweep_code')`).map((r) => r.n));
  const [{ src }] = await sql`select p.prosrc as src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = ${schema} and p.proname = 'maintain_ext'`;
  const [{ c }] = await sql`select obj_description(${`"${schema}"`}::regnamespace, 'pg_namespace') as c`;
  return { fns, idx, stub: /return 0;/.test(src), stamp: /engine=\S+ sql=\S+/.exec(c ?? '')?.[0] ?? null };
};

try {
  execFileSync(process.execPath, [join(HERE, 'check-modules.mjs')], { stdio: 'inherit' });
  ok(true, 'граница в исходниках: база не вызывает функции входа');

  for (const h of ['mod_core', 'mod_full']) await demolish(DSN, h, { quiet: true });

  const core = await setup(DSN, 'mod_core', { quiet: true, auth: false });
  const a = await state('mod_core');
  const userFns = new Set([...a.fns].filter((n) => CORE.has(n) || AUTH.has(n)));
  ok(sameSet(userFns, CORE), `дом без входа: ровно функции базы (${CORE.size})`);
  ok([...AUTH].every((n) => !a.fns.has(n)), `дом без входа: функций входа нет (из ${AUTH.size})`);
  ok(a.idx.size === 0 && a.stub, 'дом без входа: индексов входа нет, уборка кодов — заглушка');
  const db = await connect(core.pass);
  try {
    const m = await db.maintain();
    ok(m && m.codes === 0, `дом без входа: обслуживание отвечает (сессий ${m.sessions}, кодов ${m.codes})`);
  } finally {
    await db.close();
  }

  await setup(DSN, 'mod_full', { quiet: true });
  const b = await state('mod_full');
  ok([...CORE, ...AUTH].every((n) => b.fns.has(n)), `полный дом: функции обоих модулей (${CORE.size} + ${AUTH.size})`);
  ok(b.idx.size === 2 && !b.stub, 'полный дом: индексы входа есть, уборка кодов — модуля входа');
  ok(a.stamp !== null && a.stamp === b.stamp, `штамп движка одинаков при любой опции (${b.stamp})`);

  const again = await setup(DSN, 'mod_core', { quiet: true });
  const c = await state('mod_core');
  ok(!again.created && again.pass === core.pass, 'повторный setup() без опции: дом прежний, пропуск прежний');
  ok(sameSet(new Set([...c.fns].filter((n) => CORE.has(n) || AUTH.has(n))), new Set([...CORE, ...AUTH])) && c.idx.size === 2 && !c.stub,
    'повторный setup() без опции доставил модуль входа');

  // 4) auth: false на доме с модулем входа — вход не снимается и уборка кодов не заменяется заглушкой (найдено 29.12.2026)
  const keep = await setup(DSN, 'mod_full', { quiet: true, auth: false });
  const d = await state('mod_full');
  ok(keep.warnings.some((w) => w.includes('уже стоит модуль входа')) && [...AUTH].every((n) => d.fns.has(n)) && d.idx.size === 2 && !d.stub,
    'setup() с auth: false на полном доме: вход остался, уборка кодов — модуля входа, предупреждение boot.auth_kept');

  console.log(`ok: автономность модулей — ${done.length} проверок`);
} finally {
  for (const h of ['mod_core', 'mod_full']) await demolish(DSN, h, { quiet: true }).catch(() => {});
  await sql.end();
}
