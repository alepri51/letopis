/**
 * Эталон #70 (29.12.2026, Issue alepri51/letopis#70; источник — план 5.0, одобренный владельцем 29.12.2026, задача 3
 * «Работа из чистого SQL»): дом только с базой, поставленный одним SQL-файлом, и работа без Node-клиента.
 * Вход: setupSql(name, { auth: false, login }) выполнен администратором; дальше — только SQL пользователем программы.
 * Ожидаемое: функций входа в доме нет, функции базы есть; служба заводит организации, людей, прописку и первый ключ;
 * Анна пишет и читает свои записи и их историю; Борис из другой организации её записей не видит; Анна не может выдать
 * ключ за другого и не может прописать человека без роли owner у прописывающего; после выхода старая сессия — no_session.
 */
import postgres from 'postgres';
import { setupSql, demolish } from 'letopis/sql';
import { example } from '../_shared/example.ts';

let app: postgres.Sql;
let S: string;
let role: string;
const ids: Record<string, string> = {};

/** Войти ключом из SQL: login_apikey → сессия в настройке letopis.token этого соединения. */
async function enter(key: string) {
  const [{ t }] = await app.unsafe(`select ${S}.login_apikey($1) as t`, [key]);
  await app.unsafe(`select set_config('letopis.token', $1, false), set_config('letopis.tenant', '', false)`, [t ?? '']);
  return t !== null;
}

/** Отказ базы: код и ключ сообщения из DETAIL. */
async function refusal(q: string, params: unknown[] = []) {
  try {
    await app.unsafe(q, params as never[]);
    return 'отказа нет';
  } catch (e) {
    const err = e as { message: string; detail?: string };
    return `${/^letopis: ([a-z_]+):/.exec(err.message)?.[1] ?? err.message} (${JSON.parse(err.detail ?? '{}').key ?? '—'})`;
  }
}

export default example({
  title: 'Дом из чистого SQL: установка одним файлом и работа без клиента',
  summary:
    'Базу «Летописи» можно поставить одним SQL-файлом через psql и работать с ней только на SQL: служба заводит ' +
    'организации и людей и выдаёт ключи, человек входит ключом, пишет и читает свои записи — права проверяет база.',
  setup: 'none',
  tables: [],
  covers: ['setup.auth', 'export.setupSql'],
  steps: [
    {
      title: 'Файл установки и дом только с базой',
      text:
        '`setupSql(имя, { auth: false, login })` отдаёт текст SQL-файла: его запускают `psql "<строка подключения ' +
        'администратора>" -v ON_ERROR_STOP=1 -f дом.sql`. Здесь тот же текст выполняет администратор. Файл ставит ' +
        'только базу (без модуля входа), выдаёт пользователю программы служебную роль дома и печатает ключ службы ' +
        '(`concierge_key`) — один раз.',
      run: async ({ ADMIN_DSN, admin, name, schema }) => {
        S = `"${schema}"`;
        role = `${name}_app`; // скрыть
        await admin.unsafe(`drop role if exists "${role}"`); // скрыть
        await admin.unsafe(`create role "${role}" login password 'p_${name}'`); // скрыть
        const text = await setupSql(name, { auth: false, login: role });
        const one = postgres(ADMIN_DSN, { max: 1, onnotice: () => {} }); // файл сам открывает транзакции — одно соединение
        const res = (await one.unsafe(text)) as unknown as { concierge_key?: string }[][];
        await one.end();
        ids.service = res.flat().find((r) => r?.concierge_key)!.concierge_key!;
        const fns = await admin`select p.proname as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = ${schema} and p.proname = any(${['login_apikey', 'member_add', 'account_create', 'key_issue_for',
            'login_cred', 'invite_accept', 'code_issue']}) order by 1`;
        return { 'ключ службы выдан': ids.service.startsWith('lts_'), 'функции в доме': fns.map((r) => r.n) };
      },
    },
    {
      title: 'Служба: организации, люди, прописка, первые ключи',
      text:
        'Программа подключается своим пользователем и входит ключом службы: `login_apikey(ключ)` отдаёт сессию, её кладут в ' +
        'настройку `letopis.token`. Служба заводит организации (`tenant_create`) и людей (`account_create`), выбирает ' +
        'организацию (`letopis.tenant`), прописывает человека (`member_add`) и выдаёт ему ключ (`key_issue_for`).',
      run: async ({ ADMIN_DSN, name }) => {
        const u = new URL(ADMIN_DSN); // скрыть
        u.username = role; // скрыть
        u.password = `p_${name}`; // скрыть
        app = postgres(u.toString(), { max: 1, onnotice: () => {} }); // скрыть
        await enter(ids.service);
        const [{ r }] = await app.unsafe(`select ${S}.tenant_create('Ромашка')->>'id' as r`);
        const [{ l }] = await app.unsafe(`select ${S}.tenant_create('Лютик')->>'id' as l`);
        const [{ anna }] = await app.unsafe(`select ${S}.account_create('Анна') as anna`);
        const [{ boris }] = await app.unsafe(`select ${S}.account_create('Борис') as boris`);
        const [{ oleg }] = await app.unsafe(`select ${S}.account_create('Олег') as oleg`);
        await app.unsafe(`select set_config('letopis.tenant', $1, false)`, [r]);
        await app.unsafe(`select ${S}.member_add($1, '["owner"]')`, [anna]);
        await app.unsafe(`select ${S}.member_add($1, '[]')`, [oleg]);
        const [{ key: a }] = await app.unsafe(`select * from ${S}.key_issue_for($1, 'ноутбук')`, [anna]);
        const [{ key: o }] = await app.unsafe(`select * from ${S}.key_issue_for($1)`, [oleg]);
        await app.unsafe(`select set_config('letopis.tenant', $1, false)`, [l]);
        await app.unsafe(`select ${S}.member_add($1, '["owner"]')`, [boris]);
        const [{ key: b }] = await app.unsafe(`select * from ${S}.key_issue_for($1)`, [boris]);
        Object.assign(ids, { anna: a, boris: b, oleg: o, annaId: anna, borisId: boris });
        return { 'организаций': 2, 'людей': 3, 'ключи выданы': [a, b, o].every((k) => k.startsWith('lts_')) };
      },
    },
    {
      title: 'Анна: свой класс, запись, правка, история',
      text:
        'Анна входит своим ключом и работает с таблицей `entity` обычным SQL: заводит класс заметок, пишет заметку и ' +
        'правит её. Каждая правка — новая версия в журнале `log`.',
      run: async () => {
        await enter(ids.anna);
        await app.unsafe(`insert into ${S}.entity (class, data) values ('Class',
          '{"name":"Note","kind":"hub","fields":{"properties":{"text":{"type":"string"}},"required":["text"]}}')`);
        const [{ id }] = await app.unsafe(`insert into ${S}.entity (class, data) values ('Note', '{"text":"купить молоко"}') returning id`);
        await app.unsafe(`update ${S}.entity set data = '{"text":"купить молоко и хлеб"}' where id = $1`, [id]);
        const now = await app.unsafe(`select data->>'text' as text, rev from ${S}.entity where class = 'Note'`);
        const log = await app.unsafe(`select rev, op, data->>'text' as text from ${S}.log where id = $1 order by rev`, [id]);
        return { 'сейчас': [...now], 'история': [...log] };
      },
    },
    {
      title: 'Чужое не видно, чужое не выдать',
      text:
        'Борис прописан в другой организации — заметок Анны он не видит: строки отсекает база (RLS). Анна — владелец ' +
        'своей квартиры, но ключ за другого человека выдать не может (это право только службы), а Олег без роли owner ' +
        'не может прописывать людей.',
      run: async () => {
        await enter(ids.boris);
        const [{ n }] = await app.unsafe(`select count(*)::int as n from ${S}.entity where class = 'Note'`);
        await enter(ids.anna);
        const key = await refusal(`select * from ${S}.key_issue_for($1)`, [ids.annaId]);
        await enter(ids.oleg);
        const add = await refusal(`select ${S}.member_add($1, '[]')`, [ids.borisId]);
        return { 'Борис видит заметок': n, 'Анна выдаёт ключ': key, 'Олег прописывает': add };
      },
    },
    {
      title: 'Выход: старая сессия больше не работает',
      text: 'Анна выходит (`session_logout`); та же настройка `letopis.token` дальше отказывает `no_session`.',
      run: async ({ ADMIN_DSN, admin, name }) => {
        await enter(ids.anna);
        await app.unsafe(`select ${S}.session_logout()`);
        const after = await refusal(`select ${S}.session_required()`);
        await app.end(); // скрыть
        await demolish(ADMIN_DSN, name, { quiet: true }); // скрыть
        await admin.unsafe(`drop role if exists "${role}"`); // скрыть
        return { 'после выхода': after };
      },
    },
  ],
});
