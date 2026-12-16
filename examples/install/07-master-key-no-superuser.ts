/**
 * Эталон #43 (16.12.2026, Issue alepri51/letopis#43): мастер-ключ без суперпользователя.
 * Вход: роль PostgreSQL с CREATEROLE и CREATEDB, без SUPERUSER (так устроены облачные PostgreSQL, например Render);
 * если роль letopis_owner на кластере уже заведена суперпользователем — роли выдан ADMIN на неё
 * (`with admin option, inherit false, set false`). Своя база примера, дом, квартира «Ромашка», три товара в NDJSON.
 * Ожидаемое: setup() строит дом (created: true); createTenant — квартира; letopis load — loaded: 3; letopis maintain и
 * letopis types — код 0; наследования роли владельца у мастер-ключа нет (inherit: false) — права не расширены.
 * До исправления load, maintain и types отказывали «permission denied for schema v2.<дом>».
 * Роль и база примера создаются и удаляются в самом примере.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setup, connect, demolish } from 'letopis';
import { example } from '../_shared/example.ts';
import { cli } from '../_shared/cli.ts';
import { shopModels } from '../_shared/shop.ts';

let dir: string;
let dsn: string;
let pass: string;
let role: string;
let base: string;

/** Итог команды: отчёт (строка JSON в stdout), первая строка вывода или текст ошибки из stderr. */
function result(r: { code: number; out: string; err: string }) {
  if (r.code !== 0) return { 'код выхода': r.code, 'ошибка': r.err.split('\n').find((l) => /permission denied|^letopis: [a-z_]+: /.test(l)) ?? r.err };
  try {
    return { 'код выхода': 0, 'отчёт': JSON.parse(r.out) };
  } catch {
    return { 'код выхода': 0, 'первая строка': r.out.split('\n')[0] };
  }
}

export default example({
  title: 'Мастер-ключ без суперпользователя: setup, load, maintain',
  summary:
    'В облачном PostgreSQL суперпользователя не дают — мастер-ключом служит роль с CREATEROLE и CREATEDB. Такой ' +
    'роли хватает на всё: setup() строит дом, служебные команды letopis load, maintain и types работают от роли ' +
    'владельца дома, а наследования её прав у мастер-ключа нет.',
  setup: 'none',
  tables: ['counts'],
  covers: ['cli.load', 'cli.maintain', 'cli.types', 'nuance.master-key-no-superuser'],
  steps: [
    {
      title: 'Роль без суперпользователя и своя база',
      text:
        'Администратор кластера заводит роль `CREATEROLE CREATEDB` — так выглядит учётка облачной базы. Если роль ' +
        'владельца домов `letopis_owner` на кластере уже есть (её завёл другой установщик), новой роли выдают право ' +
        'распоряжаться ею: `grant letopis_owner to … with admin option, inherit false, set false`.',
      run: async ({ ADMIN_DSN, admin, name }) => {
        role = `${name}_installer`;
        base = `${name}_db`;
        const password = randomBytes(18).toString('base64url');
        await admin.unsafe(`drop database if exists "${base}"`);
        await admin.unsafe(`drop role if exists "${role}"`);
        await admin.unsafe(`create role "${role}" login createrole createdb password '${password}'`);
        const [o] = await admin`select exists (select 1 from pg_roles where rolname = 'letopis_owner') as ok`;
        if (o.ok) await admin.unsafe(`grant letopis_owner to "${role}" with admin option, inherit false, set false`);
        const u = new URL(ADMIN_DSN);
        u.username = role;
        u.password = password;
        u.pathname = `/${base}`;
        dsn = u.toString();
        const [r] = await admin`select rolsuper, rolcreaterole, rolcreatedb from pg_roles where rolname = ${role}`;
        return { 'суперпользователь': r.rolsuper, CREATEROLE: r.rolcreaterole, CREATEDB: r.rolcreatedb };
      },
    },
    {
      title: 'setup() и квартира',
      text:
        '`setup()` создаёт базу (право `CREATEDB`), строит дом и выдаёт мастер-ключу роль владельца с `set true` и ' +
        '`inherit false`: стать владельцем он может, но его права сами по себе не расширились. Консьерж по пропуску ' +
        'заводит квартиру.',
      run: async ({ admin, name }) => {
        const r = await setup(dsn, name, { models: shopModels, quiet: true });
        pass = r.pass;
        const db = await connect(pass, { listen: false });
        try {
          await db.createTenant('Ромашка');
        } finally {
          await db.close();
        }
        // выдач роли владельца у мастер-ключа может быть несколько (от разных выдавших): сводим их
        const [m] = await admin`select coalesce(bool_or(m.inherit_option), false) as inherit_option,
            coalesce(bool_or(m.set_option), false) as set_option from pg_auth_members m
          join pg_roles r on r.oid = m.roleid join pg_roles u on u.oid = m.member
          where r.rolname = 'letopis_owner' and u.rolname = ${role}`;
        return { created: r.created, 'наследование роли владельца': m.inherit_option, 'может стать владельцем': m.set_option };
      },
    },
    {
      title: 'letopis load мастер-ключом без суперпользователя',
      text:
        'Служебные команды подключаются мастер-ключом в обход RLS. У роли без суперпользователя подключение сразу ' +
        'становится ролью владельца дома (параметр соединения `role`) — схема дома ей доступна, и загрузка проходит.',
      run: async ({ name }) => {
        dir = await mkdtemp(join(tmpdir(), 'letopis-nosuper-'));
        const file = join(dir, 'shop.ndjson');
        await writeFile(file, [
          { $class: 'Shop', name: 'Ромашка', city: 'Казань' },
          { $class: 'Product', sku: 'K-1', title: 'Чайник', price: 2500, Shop: { $key: ['Ромашка'] } },
          { $class: 'Product', sku: 'M-1', title: 'Кружка', price: 400, Shop: { $key: ['Ромашка'] } },
        ].map((r) => JSON.stringify(r)).join('\n'));
        const r = result(await cli(['load', file, '--dsn', dsn, '--schema', name, '--tenant', 'Ромашка']));
        const rep = (r as { 'отчёт'?: { loaded: number; byClass: Record<string, number> } })['отчёт'];
        return rep ? { 'код выхода': 0, loaded: rep.loaded, byClass: rep.byClass } : r;
      },
    },
    {
      title: 'letopis maintain и letopis types',
      text: 'Обслуживание дома и генерация типов TypeScript — тем же мастер-ключом: код выхода 0.',
      run: async ({ name }) => {
        const m = result(await cli(['maintain', '--dsn', dsn, '--schema', name]));
        const t = result(await cli(['types', '--dsn', dsn, '--schema', name]));
        return { maintain: m['код выхода'], 'maintain: пропущено': (m as { 'отчёт'?: { skipped: boolean } })['отчёт']?.skipped, types: t['код выхода'] };
      },
    },
    {
      title: 'Снести дом, базу и роль',
      text: '`demolish()` тем же мастер-ключом; базу и роль примера удаляет администратор кластера.',
      run: async ({ admin, name }) => {
        // уборка — и когда шаги выше упали: setup мог не дойти до каталога, demolish — отказать
        if (dir) await rm(dir, { recursive: true, force: true });
        let d = { dropped: false };
        try {
          d = await demolish(dsn, name, { quiet: true });
        } finally {
          await admin.unsafe(`drop database if exists "${base}" with (force)`);
          // роли дома (консьерж и служебная) — если demolish не снял их сам; база с их объектами уже удалена
          for (const r of [`letopis_c_${name}`, `letopis_a_${name}`]) await admin.unsafe(`drop role if exists "${r}"`).catch(() => {});
          await admin.unsafe(`drop role if exists "${role}"`);
        }
        const [left] = await admin`select count(*)::int as n from pg_roles where rolname = ${role}`;
        return { dropped: d.dropped, 'роль осталась': left.n > 0 };
      },
    },
  ],
});
