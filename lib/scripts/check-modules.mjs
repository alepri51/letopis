#!/usr/bin/env node
/**
 * Сверка границы модулей SQL (пакет 5.0, задача #68; решение — docs/adr/0001-modules-5.0.md).
 *
 *   node scripts/check-modules.mjs          — печатает сводку; код выхода 1 при нарушении
 *
 * Модуль функции:
 *   - раскладка 5.0: файл в lib/sql/core/ → база, в lib/sql/auth/ → вход;
 *   - пока SQL лежит одним каталогом lib/sql/: вход — функции из списка AUTH_FLAT, остальное — база.
 *
 * Правила (эталон: ADR 0001, 29.12.2026):
 *   1) у каждой функции и процедуры `@SCHEMA@.имя` ровно один модуль (одно имя не определено в двух модулях);
 *   2) ни одна функция базы не вызывает функцию входа (`@SCHEMA@.имя(` в теле, включая `execute function`);
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SQL = join(dirname(fileURLToPath(import.meta.url)), '..', 'sql');

// Функции модуля входа, пока SQL не разложен по каталогам (ADR 0001, «Модуль 2 — вход»). Убрать после задачи #69.
const AUTH_FLAT = new Set(`
  auth_password_get auth_login_cred login_cred key_password_own key_set_password
  otp_code code_check code_issue code_tenants login_code
  invite_from invite_status invite_create invite_list invite_revoke invite_view invite_open invite_strike invite_accept
  totp_code auth_totp_check auth_totp_on key_enroll_totp key_verify_totp
  login_identity key_link auth_ident_free
  contact_ident contact_lock ident_owner contact_of contact_get contact_change contact_confirm
`.split(/\s+/).filter(Boolean));

const sqlFiles = (dir) => existsSync(dir)
  ? readdirSync(dir).filter((f) => /^\d.*\.sql$/.test(f)).sort().map((f) => join(dir, f))
  : [];

const split = existsSync(join(SQL, 'core'));
const sources = split
  ? [...sqlFiles(join(SQL, 'core')).map((f) => [f, 'core']), ...sqlFiles(join(SQL, 'auth')).map((f) => [f, 'auth'])]
  : sqlFiles(SQL).map((f) => [f, null]);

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
    const module = dirModule ?? (AUTH_FLAT.has(name) ? 'auth' : 'core');
    const prev = defs.get(name);
    if (prev && prev.module !== module) problems.push(`${name}: определена в двух модулях (${prev.file}, ${file})`);
    if (!prev) defs.set(name, { module, file });
    bodies.set(name, (bodies.get(name) ?? '') + body);
  });
}

if (!split) for (const name of AUTH_FLAT) if (!defs.has(name)) problems.push(`${name}: в списке входа, но не найдена`);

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

const count = (m) => [...defs.values()].filter((d) => d.module === m).length;
console.log(`модули: ${split ? 'по каталогам' : 'один каталог, список входа'}; функций ${defs.size}: база ${count('core')}, вход ${count('auth')}`);
console.log(`вход пользуется функциями базы (${authUses.size}): ${[...authUses].sort().join(', ')}`);
if (problems.length) {
  console.error(`нарушений: ${problems.length}`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log('нарушений: 0');
