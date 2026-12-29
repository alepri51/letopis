#!/usr/bin/env node
/**
 * Сверка границы модулей SQL (пакет 5.0, задача #68; решение — docs/adr/0001-modules-5.0.md).
 *
 *   node scripts/check-modules.mjs          — печатает сводку; код выхода 1 при нарушении
 *
 * Модуль функции — по каталогу файла: lib/sql/core/ → база, lib/sql/auth/ → вход.
 *
 * Правила (эталон: ADR 0001, 29.12.2026):
 *   1) у каждой функции и процедуры `@SCHEMA@.имя` ровно один модуль (одно имя не определено в двух модулях); исключение —
 *      точки расширения (EXTENSION_POINTS): заглушку определяет база, модуль входа её заменяет;
 *   2) ни одна функция базы не вызывает функцию входа (`@SCHEMA@.имя(` в теле, включая `execute function`);
 *   3) список src/auth-functions.ts (отказ «модуля входа нет» в подключении) совпадает с функциями lib/sql/auth.
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SQL = join(dirname(fileURLToPath(import.meta.url)), '..', 'sql');

const sqlFiles = (dir) => existsSync(dir)
  ? readdirSync(dir).filter((f) => /^\d.*\.sql$/.test(f)).sort().map((f) => join(dir, f))
  : [];

const sources = [...sqlFiles(join(SQL, 'core')).map((f) => [f, 'core']), ...sqlFiles(join(SQL, 'auth')).map((f) => [f, 'auth'])];
if (!sources.length) {
  console.error(`нет файлов SQL в ${SQL}/core и ${SQL}/auth`);
  process.exit(1);
}

// Точки расширения: база определяет заглушку, модуль входа заменяет её своей (create or replace) — ADR 0001
const EXTENSION_POINTS = new Set(['maintain_ext']);

const DEF = /create\s+or\s+replace\s+(?:function|procedure)\s+@SCHEMA@\.([a-z0-9_]+)/gi;
const defs = new Map(); // имя → { module, file }
const bodies = new Map(); // имя → текст определений
const problems = [];

for (const [file, dirModule] of sources) {
  const text = readFileSync(file, 'utf8');
  const starts = [...text.matchAll(DEF)];
  starts.forEach((m, i) => {
    const name = m[1];
    // Тело — от заголовка до закрывающей долларовой кавычки: гранты и комментарии после функции — не её вызовы.
    const head = text.slice(m.index, i + 1 < starts.length ? starts[i + 1].index : text.length);
    const open = head.match(/\$[a-z_]*\$/i);
    const close = open ? head.indexOf(open[0], open.index + open[0].length) : -1;
    const body = close < 0 ? head : head.slice(0, close + open[0].length);
    const module = dirModule;
    const prev = defs.get(name);
    if (EXTENSION_POINTS.has(name) && module !== 'core') {
      if (!prev || prev.module !== 'core') problems.push(`${name}: точку расширения база должна определить раньше (${file})`);
      return; // тело замены — модуля входа, база его не видит
    }
    if (prev && prev.module !== module) problems.push(`${name}: определена в двух модулях (${prev.file}, ${file})`);
    if (!prev) defs.set(name, { module, file });
    bodies.set(name, (bodies.get(name) ?? '') + body);
  });
}


const CALL = /@SCHEMA@\.([a-z0-9_]+)\s*\(/gi;
const authUses = new Set();
for (const [name, body] of bodies) {
  const own = defs.get(name).module;
  for (const [, callee] of body.matchAll(CALL)) {
    if (callee === name) continue;
    const target = defs.get(callee);
    if (!target) continue; // таблицы, типы и встроенные функции
    if (own === 'core' && target.module === 'auth') problems.push(`база вызывает вход: ${name} → ${callee}`);
    if (own === 'auth' && target.module === 'core') authUses.add(callee);
  }
}

// список функций входа в подключении (src/auth-functions.ts) — те же имена, что в lib/sql/auth: по нему отказ
// api.auth_module_missing на доме без модуля входа
const listed = new Set([...readFileSync(join(SQL, '..', 'src', 'auth-functions.ts'), 'utf8').matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]));
const authNames = [...defs].filter(([, d]) => d.module === 'auth').map(([n]) => n);
for (const n of authNames) if (!listed.has(n)) problems.push(`src/auth-functions.ts: нет функции входа ${n}`);
for (const n of listed) if (!authNames.includes(n)) problems.push(`src/auth-functions.ts: ${n} — не функция модуля входа`);

const count = (m) => [...defs.values()].filter((d) => d.module === m).length;
console.log(`функций ${defs.size}: база ${count('core')}, вход ${count('auth')}`);
console.log(`вход пользуется функциями базы (${authUses.size}): ${[...authUses].sort().join(', ')}`);
if (problems.length) {
  console.error(`нарушений: ${problems.length}`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log('нарушений: 0');
