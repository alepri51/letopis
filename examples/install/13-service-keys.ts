/**
 * Эталон #81 и #82 (30.12.2026, Issues alepri51/letopis#81, #82; источник — план исправлений до 5.0.0-rc.2, одобренный
 * владельцем 29.12.2026, задачи 1–2; находка сценария В проверки 5.0: на доме без модуля входа ключ программы отозвать
 * было нельзя): служба заводит программу, выдаёт и отзывает её ключи методами консьержа, без SQL.
 * Вход: setup(ADMIN_DSN, name, { auth: false, models }); db.createTenant, db.createAccount, db.addMember, db.issueKey (два
 * ключа робота склада); connectRoom по каждому ключу; db.keysOf, db.revokeKey первого ключа.
 * Ожидаемое: оба ключа работают; после отзыва первый ключ — отказ на следующем запросе той же программы и при новом
 * входе (auth_failed), второй работает; в keysOf остался один ключ; повторный отзыв — false; жилец-владелец отозвать чужой
 * ключ не может (функция базы — not_service).
 */
import postgres from 'postgres';
import { setup, demolish } from 'letopis/sql';
import { connect } from 'letopis/auth';
import { connectRoom } from 'letopis/client';
import { hub } from 'letopis/model';
import { z } from 'zod';
import { example } from '../_shared/example.ts';

const Stock = hub('Stock', { fields: { sku: z.string(), qty: z.number().int() } });
let pass: string;
let dsn: string;
let role: string;
let robot: string;
let first: { key: string; id: string };
let second: { key: string; id: string };

const why = (e: unknown) => `${(e as { code: string }).code} (${(e as { key: string }).key})`;

export default example({
  title: 'Служба управляет ключами программ',
  summary:
    'На доме без модуля входа людей нет паролей, и ключ программы отзывает служба: `db.keysOf` находит ключ, ' +
    '`db.revokeKey` гасит его вместе с сессиями — программа с украденным ключом теряет доступ на следующем запросе.',
  setup: 'none',
  tables: [],
  covers: ['house.createAccount', 'house.addMember', 'house.issueKey', 'house.keysOf', 'house.revokeKey'],
  steps: [
    {
      title: 'Робот склада и два его ключа',
      text:
        'Дом построен с `auth: false`. Консьерж заводит квартиру «Склад», аккаунт робота (`db.createAccount`), прописывает ' +
        'его (`db.addMember`) и выдаёт два ключа (`db.issueKey`): основной и запасной. Ключ показывается один раз — ' +
        'в базе только его хэш.',
      run: async ({ ADMIN_DSN, admin, name }) => {
        pass = (await setup(ADMIN_DSN, name, { quiet: true, auth: false, models: [Stock] })).pass;
        role = `${name}_app`; // скрыть
        await admin.unsafe(`drop role if exists "${role}"`); // скрыть
        await admin.unsafe(`create role "${role}" login password 'p_${name}'`); // скрыть
        await admin.unsafe(`grant "letopis_a_${name}" to "${role}"`); // скрыть
        const u = new URL(ADMIN_DSN); // скрыть
        u.username = role; // скрыть
        u.password = `p_${name}`; // скрыть
        dsn = u.toString(); // скрыть
        const db = await connect(pass);
        await db.createTenant('Склад');
        robot = await db.createAccount('Робот склада');
        const m = await db.addMember(robot, 'Склад', ['owner']);
        first = await db.issueKey(robot, 'Склад', { name: 'основной' });
        second = await db.issueKey(robot, 'Склад', { name: 'запасной', ttl: '30 days' });
        await db.close();
        return { 'роли робота': m.roles, 'ключи выданы': [first.key, second.key].every((k) => k.startsWith('lts_')) };
      },
    },
    {
      title: 'Оба ключа работают',
      text: 'Программа подключается строкой подключения и ключом (`connectRoom`) и пишет остатки.',
      run: async ({ name }) => {
        const a = await connectRoom({ dsn, schema: name, apiKey: first.key, models: [Stock] });
        await a.Stock().create({ sku: 'A-1', qty: 10 }).rows();
        const b = await connectRoom({ dsn, schema: name, apiKey: second.key, models: [Stock] });
        const n = (await b.Stock().rows()).length;
        await a.close();
        await b.close();
        return { 'основной: запись': 'ок', 'запасной: строк видно': n };
      },
    },
    {
      title: 'Ключ украли — служба отзывает его',
      text:
        '`db.keysOf(аккаунт)` показывает действующие ключи без секретов: по имени и началу ключа (`ident`) находим ' +
        'нужный. `db.revokeKey(аккаунт, id)` отзывает его и гасит сессии, открытые по нему: программа, которая уже ' +
        'подключилась, получает отказ на следующем запросе, новый вход по ключу — тоже. Запасной ключ работает.',
      run: async ({ name }) => {
        const thief = await connectRoom({ dsn, schema: name, apiKey: first.key, models: [Stock] });
        await thief.Stock().rows();
        const db = await connect(pass);
        const keys = await db.keysOf(robot);
        const target = keys.find((k) => k.meta.name === 'основной')!;
        const revoked = await db.revokeKey(robot, target.id);
        const after = await thief.Stock().rows().then(() => 'прочитал', why);
        await thief.close().catch(() => {}); // скрыть
        const again = await connectRoom({ dsn, schema: name, apiKey: first.key }).then(() => 'вошёл', why);
        const spare = await connectRoom({ dsn, schema: name, apiKey: second.key, models: [Stock] });
        const n = (await spare.Stock().rows()).length;
        await spare.close();
        const left = (await db.keysOf(robot)).map((k) => k.meta.name);
        const twice = await db.revokeKey(robot, target.id);
        await db.close();
        return {
          'ключей до отзыва': keys.length,
          'ключ узнаётся по началу': target.ident === first.key.slice(0, 12),
          'отозван': revoked,
          'вор: следующий запрос': after,
          'вор: новый вход': again,
          'запасной: строк видно': n,
          'ключи после отзыва': left,
          'повторный отзыв': twice,
        };
      },
    },
    {
      title: 'Жилец чужой ключ не отзовёт',
      text:
        'Отзыв чужого ключа — только у службы. Владелец квартиры, вошедший своим ключом, вызывает ту же функцию базы ' +
        '`key_revoke_for` — отказ: иначе он мог бы выключить любую программу дома. Свой ключ жилец отзывает сам ' +
        '(`me.keys.revoke`) после входа паролем или кодом.',
      run: async ({ name, schema }) => {
        const db = await connect(pass);
        const boss = await db.createAccount('Начальник склада');
        await db.addMember(boss, 'Склад', ['owner']);
        const bossKey = await db.issueKey(boss, 'Склад');
        await db.close();
        const S = `"${schema}"`; // скрыть
        const q = postgres(dsn, { max: 1, onnotice: () => {} }); // скрыть
        const [{ t }] = await q.unsafe(`select ${S}.login_apikey($1) as t`, [bossKey.key]);
        await q.unsafe(`select set_config('letopis.token', $1, false)`, [t]);
        const byOwner = await q.unsafe(`select ${S}.key_revoke_for($1, $2) as ok`, [robot, second.id])
          .then(() => 'отозвал', (e: { message: string }) => e.message.replace(/^letopis: /, ''));
        await q.end(); // скрыть
        const spare = await connectRoom({ dsn, schema: name, apiKey: second.key }).then(async (r) => (await r.close(), 'работает'), why);
        return { 'владелец квартиры: чужой ключ': byOwner, 'запасной ключ робота': spare };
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
