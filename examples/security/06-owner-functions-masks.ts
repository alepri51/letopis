// Вход: (1) функции владельца схемы, которые консьерж может вызвать (через служебную роль дома): триггеры не проверяют то, что
// пишет владелец, поэтому каждая такая функция обязана проверять права сама; (2) маска ресурса прав со звёздочками на
// пределе длины против длинного имени — и маска длиннее предела.
// Ожидаемое: у каждой функции SECURITY DEFINER, которую может вызвать консьерж, в теле есть проверка актора
// (ctx(), auth_*, acl_*, letopis_allowed, session_required) — без проверки только сами проверки (ctx,
// session_required), вход по ключу API (login_apikey) и acl_pick (таблиц не читает); новая функция меняет снимок и
// требует ревью. Маска в 256 знаков сверяется с
// длинным значением быстрее секунды; маска длиннее 256 знаков или глубже 8 скобок — invalid_data
// (sql-access.mask_too_complex).
// Дата: 15.12.2026. Источник: закрытый разбор безопасности П3б.
import { example } from '../_shared/example.ts';

/** Признаки проверки актора в теле функции. */
const GUARDS = ['ctx()', 'auth_service_required', 'auth_self', 'auth_session_required', 'session_required', 'acl_actor', 'acl_plan',
  'acl_require', 'acl_check', 'ctx_is_service', 'ctx_tenant', 'ctx_account', 'session_whoami', 'letopis_allowed'];

export default example({
  title: 'Функции владельца под ревью и пределы масок прав',
  summary:
    'Функции владельца схемы, открытые консьержу, сами проверяют, кто их зовёт: их список — в снимке, новая функция ' +
    'видна в ревью. Маска ресурса прав — не длиннее 256 знаков и не глубже 8 скобок.',
  tables: [],
  covers: ['error.invalid_data', 'acl.grant'],
  steps: [
    {
      title: 'Функции владельца, открытые консьержу',
      text:
        'Все функции схемы с `SECURITY DEFINER`, которые может вызвать роль консьержа дома. У каждой в теле — проверка ' +
        'того, кто зовёт. Без неё — сами проверки (`ctx`, `session_required`), вход по ключу API (`login_apikey`: проверка ' +
        '— сам ключ) и `acl_pick` — выбор решения по переданным ей кандидатам, таблиц она не читает.',
      run: async ({ admin, schema, name }) => {
        const rows = await admin.unsafe(`select p.proname as name, p.prosrc as src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = $1 and p.prosecdef and has_function_privilege($2, p.oid, 'EXECUTE') order by p.proname`, [schema, `letopis_a_${name}`]);
        const unguarded = rows.filter((r) => !GUARDS.some((g) => String(r.src).includes(g))).map((r) => String(r.name));
        return { 'функций': rows.length, 'без проверки актора': unguarded };
      },
    },
    {
      title: 'Маска на пределе длины — быстро',
      text: 'Маска из 128 звёздочек через точку (256 знаков) против значения из 4000 сегментов: регулярное выражение базы — быстрее секунды.',
      run: async ({ admin, schema }) => {
        const mask = Array(128).fill('*').join('.') + '!';
        const t0 = Date.now();
        const [r] = await admin.unsafe(`select "${schema}".acl_mask_ok($1, $2) as ok`, [mask.slice(0, 256), Array(4000).fill('a').join('.') + '!x']);
        return { 'совпало': r.ok, 'длина маски': mask.slice(0, 256).length, 'быстрее секунды': Date.now() - t0 < 1000 };
      },
    },
    {
      title: 'Маска длиннее предела — отказ',
      run: async ({ me }) => ({
        '257 знаков': await me.Resource().create({ alias: 'long:READ', category: 'READ', pattern: { class: 'a'.repeat(257) } }).rows()
          .then(() => 'записана', (e) => `${e.code} (${e.key})`),
        '9 уровней скобок': await me.Resource().create({ alias: 'deep:READ', category: 'READ', pattern: { class: '{'.repeat(9) + 'a' + '}'.repeat(9) } }).rows()
          .then(() => 'записана', (e) => `${e.code} (${e.key})`),
        '256 знаков': await me.Resource().create({ alias: 'ok:READ', category: 'READ', pattern: { class: 'a'.repeat(256) } }).rows()
          .then(() => 'записана', (e) => `${e.code} (${e.key})`),
      }),
    },
  ],
});
