/**
 * Эталон #92 (30.12.2026, Issue alepri51/letopis#92; источник — независимая проверка PR #91, предвыпуск 5.0.0-rc.2;
 * решение владельца 30.12.2026 «Исправить, затем выпуск»): служба не может отозвать ключ своего пропуска.
 * Вход: setup(ADMIN_DSN, name, { auth: false }); connect(пропуск); id аккаунта службы — запросом мастер-ключом;
 * db.keysOf(служба) и db.revokeKey(служба, id ключа пропуска); затем новый connect(пропуск).
 * Ожидаемое: в keysOf службы один ключ — ключ пропуска; его отзыв — invalid_data (sql-access.key_is_own_pass), ключ
 * остаётся; новый connect(пропуск) входит и заводит квартиру; ключей службы по-прежнему один.
 */
import { setup, demolish } from 'letopis/sql';
import { connect } from 'letopis/auth';
import { example } from '../_shared/example.ts';

let pass: string;
let service: string;

const why = (e: unknown) => `${(e as { code: string }).code} (${(e as { key: string }).key})`;

export default example({
  title: 'Ключ пропуска службы не отзывается',
  summary:
    'Пропуск консьержа держится на ключе службы. Отозвать его — значит закрыть дом для новых подключений по пропуску, ' +
    'поэтому `db.revokeKey` на ключе, которым служба сейчас вошла, отвечает отказом с подсказкой, как сменить пропуск.',
  setup: 'none',
  tables: [],
  covers: ['house.revokeKey'],
  steps: [
    {
      title: 'Ключи службы',
      text:
        'Дом построен с `auth: false`. У аккаунта службы (консьержа) один ключ — тот, что стоит в пропуске. ' +
        '`db.keysOf` показывает его, как и ключи любого другого аккаунта.',
      run: async ({ ADMIN_DSN, admin, name, schema }) => {
        pass = (await setup(ADMIN_DSN, name, { quiet: true, auth: false })).pass;
        const [{ id }] = await admin.unsafe(`select id from "${schema}".entity where class = 'Account' and data->'categories' ? 'Service'`); // скрыть
        service = id as string; // скрыть
        const db = await connect(pass);
        const keys = await db.keysOf(service);
        await db.close();
        return {
          'ключей у службы': keys.length,
          'это ключ пропуска': keys[0]?.ident === new URL(pass).searchParams.get('letopis_key')?.slice(0, 12),
        };
      },
    },
    {
      title: 'Отзыв ключа пропуска — отказ',
      text:
        'Служба, вошедшая по пропуску, пробует отозвать этот же ключ. Отказ `invalid_data` (`sql-access.key_is_own_pass`): ' +
        'иначе уже открытые подключения работали бы дальше, а каждое новое `connect(пропуск)` получало бы `no_session`. ' +
        'Сменить пропуск — `setup(мастер-ключ, дом, { rotate: true })`, ключ службы SQL-файла — `letopis sql --rotate-key`.',
      run: async () => {
        const db = await connect(pass);
        const [key] = await db.keysOf(service);
        const revoke = await db.revokeKey(service, key.id).then((ok) => `отозван: ${ok}`, why);
        await db.close();
        return { 'отзыв ключа пропуска': revoke };
      },
    },
    {
      title: 'Пропуск работает',
      text: 'Новое подключение по тому же пропуску входит и работает; ключ службы на месте.',
      run: async () => {
        const db = await connect(pass);
        const t = await db.createTenant('Склад');
        const left = (await db.keysOf(service)).length;
        await db.close();
        return { 'новый connect(пропуск)': 'вошёл', 'квартира заведена': t.name, 'ключей у службы': left };
      },
    },
    {
      title: 'Уборка',
      run: async ({ ADMIN_DSN, name }) => {
        await demolish(ADMIN_DSN, name, { quiet: true });
        return { 'дом снесён': true };
      },
    },
  ],
});
