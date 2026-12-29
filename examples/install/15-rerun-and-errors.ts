/**
 * Эталон #85 и #86 (30.12.2026, Issues alepri51/letopis#85, #86; источник — план исправлений до 5.0.0-rc.2, одобренный
 * владельцем 29.12.2026, задачи 5–6; находки сценариев В и Ж проверки 5.0): повторный запуск SQL-файла установки не копит
 * ключи службы; три отказа говорят, что случилось, а не «не найден» или «транзакция».
 * Вход: setupSql(name, { auth: false }) дважды, затем с rotateKey; db.issueKey непрописанному; connectRoom — tenantName,
 * account, keys.list(), invite; connectRoom с пропуском консьержа вместо строки подключения.
 * Ожидаемое: второй запуск — concierge_key пуст, сообщение boot.sql_key_kept, ключей службы 1; rotateKey — новый ключ,
 * действующих ключей службы 1, старый не входит; непрописанному — target_not_found (sql-access.account_not_member);
 * connectRoom — название квартиры и аккаунт, список ключей из одного; invite — invalid_query (api.client_room_only); пропуск
 * вместо строки подключения — invalid_data (api.connect_dsn_is_pass).
 */
import postgres from 'postgres';
import { setup, setupSql, demolish } from 'letopis/sql';
import { connect } from 'letopis/auth';
import { connectRoom } from 'letopis/client';
import { example } from '../_shared/example.ts';

let dsn: string;
let role: string;
let firstKey: string;
let pass: string;
let robotKey: string;

/** Выполнить файл установки одним соединением администратора: ключ службы из ответа (пусто — не выпущен) и сообщения psql. */
async function runFile(adminDsn: string, name: string, rotateKey = false): Promise<{ key: string | null; notices: string[] }> {
  const notices: string[] = [];
  const one = postgres(adminDsn, { max: 1, onnotice: (n) => void notices.push(String(n.message)) }); // файл сам открывает транзакции
  try {
    const res = (await one.unsafe(await setupSql(name, { auth: false, ...(rotateKey ? { rotateKey } : {}) }))) as unknown as { concierge_key?: string | null }[][];
    const row = res.flat().find((r) => r && 'concierge_key' in r);
    return { key: row?.concierge_key ?? null, notices };
  } finally {
    await one.end();
  }
}
/** Действующие ключи службы дома. */
const serviceKeys = async (admin: postgres.Sql, schema: string) => (await admin.unsafe(`select count(*)::int as n from "${schema}".secret s
  join "${schema}".entity a on a.id = s.account and a.class = 'Account' and a.data->>'kind' = 'service'
  where s.kind = 'APIKEY' and s.deleted_at is null`))[0].n as number;
const why = (e: unknown) => `${(e as { code: string }).code} (${(e as { key: string }).key})`;

export default example({
  title: 'Повтор SQL-файла и понятные отказы',
  summary:
    'SQL-файл установки можно запускать сколько угодно раз: ключ службы он выпускает, только если действующего нет, ' +
    'а новый с отзывом прежних — по флагу. Отказы называют причину: не прописан, нет у подключения по ключу, пропуск ' +
    'вместо строки подключения.',
  setup: 'none',
  tables: [],
  covers: ['export.setupSql', 'export.connectRoom'],
  steps: [
    {
      title: 'Повторный запуск файла: ключ не копится',
      text:
        'Первый запуск строит дом и печатает ключ службы `concierge_key`. Второй ключа не выпускает — `concierge_key` пуст, ' +
        'а psql показывает сообщение, — действующий ключ по-прежнему один. Новый ключ с отзывом прежних — ' +
        '`setupSql(имя, { rotateKey: true })` или `letopis sql --rotate-key`: старый ключ больше не входит.',
      run: async ({ ADMIN_DSN, admin, name, schema }) => {
        const first = await runFile(ADMIN_DSN, name);
        firstKey = first.key!;
        const second = await runFile(ADMIN_DSN, name);
        const afterSecond = await serviceKeys(admin, schema);
        const rotated = await runFile(ADMIN_DSN, name, true);
        const afterRotate = await serviceKeys(admin, schema);
        const S = `"${schema}"`; // скрыть
        const oldLogin = await admin.unsafe(`select ${S}.login_apikey($1) as t`, [firstKey]).then((r) => (r[0].t ? 'вошёл' : 'не вошёл'), (e: Error) => e.message.replace(/^letopis: /, '').split(':')[0]);
        const newLogin = await admin.unsafe(`select ${S}.login_apikey($1) as t`, [rotated.key]).then((r) => (r[0].t ? 'вошёл' : 'не вошёл'));
        return {
          'первый запуск: ключ': first.key?.startsWith('lts_') ?? false,
          'второй запуск: ключ': second.key,
          'второй запуск: сообщение': second.notices.find((n) => n.includes('ключ службы')) ?? null,
          'ключей службы после второго': afterSecond,
          'с rotateKey: новый ключ': rotated.key?.startsWith('lts_') ?? false,
          'ключей службы после rotateKey': afterRotate,
          'старый ключ': oldLogin,
          'новый ключ': newLogin,
        };
      },
    },
    {
      title: 'Ключ непрописанному: «не прописан», а не «не найден»',
      text:
        'Служба выдаёт ключ только жильцу квартиры. Аккаунт есть, но в квартире не прописан — отказ так и говорит и ' +
        'подсказывает прописать его (`db.addMember`).',
      run: async ({ ADMIN_DSN, admin, name, schema }) => {
        await demolish(ADMIN_DSN, name, { quiet: true }); // скрыть
        pass = (await setup(ADMIN_DSN, name, { quiet: true, auth: false })).pass;
        role = `${name}_app`; // скрыть
        await admin.unsafe(`drop role if exists "${role}"`); // скрыть
        await admin.unsafe(`create role "${role}" login password 'p_${name}'`); // скрыть
        await admin.unsafe(`grant "letopis_a_${name}" to "${role}"`); // скрыть
        const u = new URL(ADMIN_DSN); // скрыть
        u.username = role; // скрыть
        u.password = `p_${name}`; // скрыть
        dsn = u.toString(); // скрыть
        void schema; // скрыть
        const db = await connect(pass);
        await db.createTenant('Склад');
        const robot = await db.createAccount('Робот');
        const refused = await db.issueKey(robot, 'Склад').then(() => 'выдан', (e: Error & { hint?: string }) => `${why(e)}: ${e.message.replace(/^letopis: [a-z_]+: /, '')}`);
        await db.addMember(robot, 'Склад', ['owner']);
        const { key } = await db.issueKey(robot, 'Склад');
        await db.close();
        robotKey = key;
        return { 'не прописан': refused, 'после прописки': key.startsWith('lts_') ? 'выдан' : key };
      },
    },
    {
      title: 'Подключение по ключу: квартира, аккаунт, ключи',
      text:
        'У корня `connectRoom` — как у корня жильца — есть `tenantName`, `account` и `keys`. Приглашений, выписки и ' +
        'удаления аккаунта у него нет: отказ называет, что есть, вместо прежнего «свойство транзакции begin()».',
      run: async ({ name }) => {
        const me = await connectRoom({ dsn, schema: name, apiKey: robotKey });
        const keys = await me.keys.list();
        let invite: string;
        try {
          (me as unknown as { invite: unknown }).invite;
          invite = 'есть';
        } catch (e) {
          invite = why(e);
        }
        await me.close();
        return { 'квартира': me.tenantName, 'аккаунт — id': /^[0-9a-f-]{36}$/.test(me.account), 'ключей': keys.length, 'invite': invite };
      },
    },
    {
      title: 'Пропуск вместо строки подключения',
      text:
        'Пропуск консьержа — тоже строка подключения, но с домом и ключом консьержа внутри. Переданный в `connectRoom` ' +
        'вместо строки подключения программы, он даёт понятный отказ, а не ошибку сервера о неизвестном параметре.',
      run: async ({ name }) => {
        const r = await connectRoom({ dsn: pass, schema: name, apiKey: robotKey })
          .then(() => 'подключился', (e: Error) => `${why(e)}: ${e.message.replace(/^letopis: [a-z_]+: /, '')}`);
        return { 'пропуск вместо dsn': r };
      },
    },
    {
      title: 'Уборка',
      run: async ({ ADMIN_DSN, admin, name }) => {
        await demolish(ADMIN_DSN, name, { quiet: true });
        await admin.unsafe(`drop role if exists "${role}"`);
        return { 'дом снесён': true };
      },
    },
  ],
});
