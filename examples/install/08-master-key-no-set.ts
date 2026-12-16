/**
 * Эталон #49 (16.12.2026, Issue alepri51/letopis#49; источник — критерии задачи и находка проверки #43): мастер-ключ без
 * права стать владельцем дома.
 * Вход: дом построен суперпользователем; роль с CREATEROLE без SUPERUSER, которой выдали ADMIN OPTION на роль владельца
 * домов, но не SET (`grant letopis_owner to … with admin option, inherit false, set false`); этой ролью — letopis maintain.
 * Ожидаемое: код выхода 1 и отказ letopis `admin_required` с текстом «… не может стать владельцем схемы: нет права SET на
 * роль letopis_owner — нужно grant letopis_owner to <роль> with inherit false, set true» (до исправления — сырая ошибка
 * базы «permission denied for schema v2.<дом>»); после `grant … set true` та же команда — код 0.
 * Роль примера создаётся и удаляется в самом примере.
 */
import { randomBytes } from 'node:crypto';
import { setup, demolish } from 'letopis';
import { example } from '../_shared/example.ts';
import { cli } from '../_shared/cli.ts';

let dsn: string;
let role: string;

/** Код выхода и строка ошибки letopis из stderr (без неё — первая строка stderr). */
function result(r: { code: number; out: string; err: string }) {
  if (r.code === 0) return { 'код выхода': 0 };
  return { 'код выхода': r.code, 'ошибка': r.err.split('\n').find((l) => /^letopis: [a-z_]+: |permission denied/.test(l)) ?? r.err.split('\n')[0] };
}

export default example({
  title: 'Мастер-ключ без права стать владельцем: понятный отказ',
  summary:
    'Если роли мастер-ключа выдали право распоряжаться ролью владельца домов, но не право ею стать (SET), служебные ' +
    'команды отказывают кодом admin_required и называют право, которое нужно выдать. После выдачи команда проходит.',
  setup: 'none',
  covers: ['cli.maintain', 'nuance.master-key-no-superuser'],
  steps: [
    {
      title: 'Дом и роль без права SET',
      text:
        'Дом строит суперпользователь. Роли `CREATEROLE` без суперпользователя выдают ADMIN OPTION на роль владельца ' +
        'домов `letopis_owner`, но `set false` — так бывает, когда права раздаёт администратор облачной базы вручную.',
      run: async ({ ADMIN_DSN, admin, name }) => {
        await setup(ADMIN_DSN, name, { quiet: true });
        role = `${name}_noset`;
        const password = randomBytes(18).toString('base64url');
        await admin.unsafe(`drop role if exists "${role}"`);
        await admin.unsafe(`create role "${role}" login createrole password '${password}'`);
        await admin.unsafe(`grant letopis_owner to "${role}" with admin option, inherit false, set false`);
        const u = new URL(ADMIN_DSN);
        u.username = role;
        u.password = password;
        dsn = u.toString();
        const [m] = await admin`select pg_has_role(${role}, 'letopis_owner', 'SET') as can_set,
            pg_has_role(${role}, 'letopis_owner', 'USAGE WITH ADMIN OPTION') as admin_option`;
        return { 'может стать владельцем (SET)': m.can_set, 'может выдавать роль владельца (ADMIN)': m.admin_option };
      },
    },
    {
      title: 'letopis maintain — отказ с подсказкой',
      text:
        'Служебная команда подключается мастер-ключом и сразу проверяет, может ли он стать владельцем схемы дома. Не ' +
        'может — отказ `admin_required` с текстом, какое право выдать, до первого обращения к схеме.',
      run: async ({ name }) => result(await cli(['maintain', '--dsn', dsn, '--schema', name])),
    },
    {
      title: 'Выдать SET — команда проходит',
      text:
        'Право выдаёт администратор кластера или сама роль: ADMIN OPTION позволяет выдать роль владельца себе. ' +
        '`setup()` этой ролью делает это сам. `inherit false` — права владельца не расширяют саму роль.',
      run: async ({ admin, name }) => {
        await admin.unsafe(`grant letopis_owner to "${role}" with inherit false, set true`);
        return result(await cli(['maintain', '--dsn', dsn, '--schema', name]));
      },
    },
    {
      title: 'Снести дом и роль',
      text: '`demolish()` суперпользователем; роль примера удаляет администратор кластера.',
      run: async ({ ADMIN_DSN, admin, name }) => {
        const d = await demolish(ADMIN_DSN, name, { quiet: true });
        await admin.unsafe(`drop owned by "${role}" cascade`).catch(() => {});
        await admin.unsafe(`drop role if exists "${role}"`);
        return { dropped: d.dropped };
      },
    },
  ],
});
