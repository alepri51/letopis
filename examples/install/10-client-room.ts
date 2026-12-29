/**
 * Эталон #72 (29.12.2026, Issue alepri51/letopis#72; источник — план 5.0, одобренный владельцем 29.12.2026, задача 5
 * «SDK отдельно от входа и установщика»): программа подключается к квартире без консьержа — строкой подключения и ключом
 * жильца — на доме без модуля входа.
 * Вход: setup(ADMIN_DSN, name, { auth: false, models }); служба выдаёт Анне ключ (key_issue_for); connectRoom({ dsn,
 * schema, apiKey }) пользователем программы.
 * Ожидаемое: корень открыт в квартире Анны, запись и чтение цепочками; close() гасит сессию ключа; чужой ключ —
 * auth_failed; без ключа — invalid_data (api.room_key); вход паролем консьержем на таком доме — invalid_query
 * (api.auth_module_missing) «в этом доме нет модуля входа».
 */
import postgres from 'postgres';
import { setup, demolish } from 'letopis/sql';
import { connect } from 'letopis/auth';
import { connectRoom } from 'letopis/client';
import { hub } from 'letopis/model';
import { z } from 'zod';
import { example } from '../_shared/example.ts';

const Note = hub('Note', { fields: { text: z.string() } });
let dsn: string;
let pass: string;
let key: string;
let role: string;

export default example({
  title: 'Клиент квартиры без консьержа: строка подключения и ключ',
  summary:
    'Программе жильца не нужен пропуск консьержа: она подключается своей строкой подключения и ключом API жильца ' +
    '(`connectRoom`) и работает цепочками в его квартире. Так работает и дом без модуля входа.',
  setup: 'none',
  tables: [],
  covers: ['export.connectRoom'],
  steps: [
    {
      title: 'Дом без модуля входа и ключ Анны',
      text:
        'Дом построен с `auth: false` и моделью заметок. Пользовательу программы выдана служебная роль дома. Служба ' +
        '(консьерж) заводит квартиру и Анну, прописывает её и выдаёт ей ключ API — функциями базы, как в примере ' +
        '«Дом из чистого SQL».',
      run: async ({ ADMIN_DSN, admin, name, schema }) => {
        pass = (await setup(ADMIN_DSN, name, { quiet: true, auth: false, models: [Note] })).pass;
        role = `${name}_app`; // скрыть
        await admin.unsafe(`drop role if exists "${role}"`); // скрыть
        await admin.unsafe(`create role "${role}" login password 'p_${name}'`); // скрыть
        await admin.unsafe(`grant "letopis_a_${name}" to "${role}"`);
        const u = new URL(ADMIN_DSN); // скрыть
        u.username = role; // скрыть
        u.password = `p_${name}`; // скрыть
        dsn = u.toString(); // скрыть
        const S = `"${schema}"`; // скрыть
        const q = postgres(dsn, { max: 1, onnotice: () => {} }); // скрыть
        const [{ t }] = await q.unsafe(`select ${S}.login_apikey($1) as t`, [new URL(pass).searchParams.get('letopis_key')]); // скрыть
        await q.unsafe(`select set_config('letopis.token', $1, false)`, [t]); // скрыть
        const [{ r }] = await q.unsafe(`select ${S}.tenant_create('Ромашка')->>'id' as r`);
        const [{ anna }] = await q.unsafe(`select ${S}.account_create('Анна') as anna`);
        await q.unsafe(`select set_config('letopis.tenant', $1, false)`, [r]);
        await q.unsafe(`select ${S}.member_add($1, '["owner"]')`, [anna]);
        [{ key }] = (await q.unsafe(`select * from ${S}.key_issue_for($1)`, [anna])) as unknown as { key: string }[];
        await q.end(); // скрыть
        return { 'ключ Анны выдан': key.startsWith('lts_') };
      },
    },
    {
      title: 'connectRoom: квартира Анны по ключу',
      text:
        '`connectRoom({ dsn, schema, apiKey })` обменивает ключ на сессию и отдаёт корень квартиры — те же цепочки, ' +
        'что у `db.open(ключ)` консьержа. `close()` закрывает подключение и гасит сессию ключа.',
      run: async ({ name, admin, schema }) => {
        const me = await connectRoom({ dsn, schema: name, apiKey: key, models: [Note] });
        await me.Note().create({ text: 'купить молоко' }).rows();
        const notes = (await me.Note().rows()).map((n) => n.data.text);
        await me.close();
        const [{ n }] = await admin.unsafe(`select count(*)::int as n from "${schema}".secret
          where kind = 'SESSION' and deleted_at is null and meta->'methods' ? 'APIKEY'
            and account <> (select id from "${schema}".entity where class = 'Account' and data->>'kind' = 'service')`);
        return { 'заметки': notes, 'живых сессий по ключу после close()': n };
      },
    },
    {
      title: 'Чужой ключ, без ключа, вход паролем',
      text:
        'Неверный ключ — `auth_failed`, как у входа жильца: по ответу не узнать, есть ли такой ключ. Ключ службы — тоже ' +
        '`auth_failed`: клиент — только для жильца, а сессия, которую открыл вход, сразу гасится. Без ключа — ' +
        'подсказка. Вход паролем на доме без модуля входа — понятный отказ, а не «функции нет».',
      run: async ({ name, admin, schema }) => {
        const why = (e: unknown) => `${(e as { code: string }).code} (${(e as { key: string }).key})`;
        const bad = await connectRoom({ dsn, schema: name, apiKey: `lts_${'0'.repeat(48)}` }).then(() => 'вошёл', why);
        // ключ службы (из пропуска) — не жилец: отказ, и сессия, открытая входом, погашена (эталон находки QA 29.12.2026)
        const svcKey = new URL(pass).searchParams.get('letopis_key')!;
        const live = async () => (await admin.unsafe(`select count(*)::int as n from "${schema}".secret
          where kind = 'SESSION' and deleted_at is null`))[0].n as number;
        const before = await live();
        const service = await connectRoom({ dsn, schema: name, apiKey: svcKey }).then(() => 'вошёл', why);
        const added = (await live()) - before;
        const none = await connectRoom({ dsn, schema: name }).then(() => 'вошёл', why);
        const db = await connect(pass);
        const pw = await db.open({ email: 'anna@example.ru', password: 'пароль-анны' }).then(() => 'вошёл', why);
        await db.close();
        return { 'чужой ключ': bad, 'ключ службы': service, 'живых сессий прибавилось': added, 'без ключа': none, 'вход паролем': pw };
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
