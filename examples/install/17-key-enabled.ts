/**
 * Эталон #100 (30.12.2026, Issue alepri51/letopis#100; источник — план 5.1, одобренный владельцем 30.12.2026, задача 1):
 * выключить и включить отдельный способ входа, не удаляя аккаунт и не отзывая способ навсегда.
 * Вход: дом с модулем входа, Анна (owner «Ромашки», вошла паролем); служба заводит робота и выдаёт ему два ключа;
 * db.setKeyEnabled(робот, ключ, false/true); Анна — me.keys.setEnabled(id пароля, false/true).
 * Ожидаемое: выключенный ключ остаётся в keysOf с enabled: false, вход им — auth_failed, открытая по нему сессия гаснет
 * (следующий запрос — no_session), второй ключ робота работает; после включения ключ снова входит. Анна выключает свой
 * пароль: вход паролем — auth_failed, её ключ API работает, в keys.list() пароль с enabled: false; включает — пароль снова
 * входит. Чужой ключ Анна выключить не может (false), не true/false — invalid_query (api.bad_arg).
 */
import { hub } from 'letopis/model';
import { z } from 'zod';
import { example } from '../_shared/example.ts';

const Note = hub('Note', { fields: { text: z.string() } });
let robot: string;
let first: { key: string; id: string };
let second: { key: string; id: string };

const why = (e: unknown) => `${(e as { code: string }).code} (${(e as { key: string }).key})`;

export default example({
  title: 'Выключить и включить способ входа',
  summary:
    'Способ входа можно выключить, не удаляя аккаунт и не отзывая ключ навсегда: служба выключает ключ программы ' +
    '(`db.setKeyEnabled`), жилец — свой пароль или ключ (`me.keys.setEnabled`). Выключенный способ виден в списке с ' +
    '`enabled: false`, войти им нельзя, его сессии гаснут; включение возвращает вход.',
  models: [Note],
  tables: [],
  covers: ['house.setKeyEnabled', 'keys.setEnabled', 'house.keysOf'],
  steps: [
    {
      title: 'Робот и два его ключа',
      text: 'Анна пишет заметку и разрешает жильцам с ролью member её читать. Служба заводит робота в «Ромашке» и выдаёт ему два ключа API.',
      run: async ({ db, me }) => {
        await me.Note().create({ text: 'полить цветы' }).rows();
        await me.acl.grant({ role: 'member', read: 'Note' });
        robot = await db.createAccount('робот');
        await db.addMember(robot, 'Ромашка', ['member']);
        first = await db.issueKey(robot, 'Ромашка', { name: 'основной' });
        second = await db.issueKey(robot, 'Ромашка', { name: 'запасной' });
        return (await db.keysOf(robot)).map((k) => ({ 'ключ': k.meta.name, 'включён': k.enabled }));
      },
    },
    {
      title: 'Служба выключает основной ключ',
      text:
        'Программа читает заметки по основному ключу. Служба выключает его: следующий запрос этой программы получает ' +
        '`no_session` — её сессия погашена, новый вход по ключу — `auth_failed`. Ключ остался в списке с ' +
        '`enabled: false`, запасной ключ робота работает.',
      run: async ({ db }) => {
        const app = await db.open({ apiKey: first.key });
        const before = await app.Note().count();
        const off = await db.setKeyEnabled(robot, first.id, false);
        const next = await app.Note().count().then(() => 'прошёл', why);
        const again = await db.open({ apiKey: first.key }).then(() => 'вошёл', why);
        const spare = await db.open({ apiKey: second.key });
        const notes = await spare.Note().count();
        await spare.close();
        return {
          'заметок до выключения': before, 'выключен': off, 'запрос программы': next, 'новый вход основным': again, 'запасной ключ видит заметок': notes,
          'список': (await db.keysOf(robot)).map((k) => ({ 'ключ': k.meta.name, 'включён': k.enabled })),
        };
      },
    },
    {
      title: 'Служба включает ключ обратно',
      text: 'Включение возвращает вход: тот же ключ снова открывает квартиру.',
      run: async ({ db }) => {
        const on = await db.setKeyEnabled(robot, first.id, true);
        const app = await db.open({ apiKey: first.key });
        const notes = await app.Note().count();
        await app.close();
        return { 'включён': on, 'основной ключ видит заметок': notes };
      },
    },
    {
      title: 'Анна выключает свой пароль',
      text:
        'Анна только что вошла паролем, поэтому может управлять своими способами входа. Она выпускает себе ключ API и ' +
        'выключает пароль: вход паролем — `auth_failed`, ключ API работает, нынешняя сессия Анны остаётся. Потом ' +
        'включает пароль обратно.',
      run: async ({ db, me, annaKey }) => {
        const { key } = await me.keys.issueApiKey({ name: 'скрипт Анны' });
        const pw = (await me.keys.list()).find((k) => k.kind === 'PASSWORD')!;
        const off = await me.keys.setEnabled(pw.id, false);
        const listed = (await me.keys.list()).find((k) => k.id === pw.id)!.enabled;
        const byPassword = await db.open(annaKey).then(() => 'вошла', why);
        const byKey = await db.open({ apiKey: key });
        const keyWorks = (await byKey.Note().count()) >= 0;
        await byKey.close();
        const on = await me.keys.setEnabled(pw.id, true);
        const back = await db.open(annaKey);
        await back.close();
        return {
          'пароль выключен': off, 'в списке включён': listed, 'вход паролем': byPassword, 'ключ API работает': keyWorks,
          'пароль включён': on, 'вход паролем после включения': 'вошла',
        };
      },
    },
    {
      title: 'Чужой ключ и неверный аргумент',
      text:
        'Жилец управляет только своими способами входа: ключ робота Анна выключить не может — ответ false, ключ работает ' +
        'дальше. Вместо `true` или `false` — понятный отказ, а не «выключить».',
      run: async ({ db, me }) => {
        const foreign = await me.keys.setEnabled(first.id, false);
        const stillWorks = await db.open({ apiKey: first.key }).then(async (r) => (await r.close(), 'вошёл'), why);
        const bad = await db.setKeyEnabled(robot, first.id, 'false' as unknown as boolean).then(() => 'выключил', why);
        return { 'Анна выключает ключ робота': foreign, 'ключ робота': stillWorks, 'аргумент строкой': bad };
      },
    },
  ],
});
