/**
 * Эталон #106 и #108 (30.12.2026, Issues alepri51/letopis#106 и #108; источник — решение владельца 30.12.2026 «Сначала
 * предел индексов» по находкам проверки пакета 5.1).
 * Вход: в «Ромашке» классы с полями поиска — 8 + 8 полей; затем класс ещё с одним; в «Лютике» — свой класс с 8 полями;
 * Анна прописана в «Лютике» (staff) и в «Тюльпане» (viewer).
 * Ожидаемое: 16 полей поиска в квартире принимаются, 17-е — invalid_class (sql-core.search_too_many), класс не записан;
 * правка класса, которая не добавляет полей, проходит; абстрактный класс в счёт не идёт, наследник считается с полями
 * родителя; другая квартира заводит свои поля независимо. Внутренний поиск
 * (find_ids) с условием по тексту отдаёт из своих прописок в других квартирах только подходящие под условие и не больше
 * предела.
 */
import { syncModels } from 'letopis';
import { hub } from 'letopis/model';
import { z } from 'zod';
import { example } from '../_shared/example.ts';

const why = (e: unknown) => `${(e as { code: string }).code} (${(e as { key: string }).key})`;
/** Класс с n строковыми полями f1…fn, все в search. */
const wide = (name: string, n: number, extra: Record<string, z.ZodTypeAny> = {}) => {
  const fields = Object.fromEntries(Array.from({ length: n }, (_, i) => [`f${i + 1}`, z.string().optional()]));
  return hub(name, { ...fields, ...extra }, { search: Object.keys(fields) });
};

export default example({
  title: 'Предел полей поиска в квартире',
  summary:
    'Каждое поле в `search` — индекс на общей таблице дома, он замедляет запись всем квартирам. Поэтому полей поиска у ' +
    'неабстрактных классов одной квартиры — не больше 16: лишнее база отклоняет при записи класса. Другие квартиры ' +
    'считают свои поля сами.',
  models: [],
  tables: [],
  covers: [],
  steps: [
    {
      title: '16 полей поиска принимаются, 17-е — отказ',
      text:
        'Анна записывает в «Ромашку» два класса по 8 полей поиска — всего 16, это предел. Третий класс с ещё одним полем ' +
        'поиска база отклоняет при записи — `invalid_class`, и класса нет. Правка уже записанного класса, которая полей ' +
        'поиска не добавляет (новое поле без `search`), проходит: свой класс считается по новому описанию, а не дважды. Абстрактный класс в счёт не идёт — у него нет своих строк и индексов, — а наследник ' +
        'получает поля поиска родителя и считается с ними.',
      run: async ({ me, admin, schema }) => {
        const A = wide('Street', 8);
        const B = wide('District', 8);
        await syncModels(me, [A, B], { apply: true });
        const C = wide('Square', 1);
        const extra = await syncModels(me, [C], { apply: true }).then(() => 'записан', why);
        const A2 = wide('Street', 8, { note: z.string().optional() });
        const edit = await syncModels(me, [A2], { apply: true }).then(() => 'записана', why);
        const fields = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`f${i + 1}`, z.string().optional()]));
        const Place = hub('Place', { fields, abstract: true, search: Object.keys(fields) });
        const place = await syncModels(me, [Place], { apply: true }).then(() => 'записан', why);
        const Kiosk = hub('Kiosk', { extends: Place, fields: { kind: z.string().optional() } });
        const kiosk = await syncModels(me, [Kiosk], { apply: true }).then(() => 'записан', why);
        const [sq] = await admin.unsafe(`select count(*)::int as n from "${schema}".entity where class = 'Class' and data->>'name' = 'Square'`);
        return { 'Street и District': 'записаны', 'Square (17-е поле)': extra, 'строк класса Square': sq.n, 'правка Street без новых полей': edit,
          'абстрактный Place с 8 полями': place, 'наследник Kiosk (поля Place)': kiosk };
      },
    },
    {
      title: 'Другая квартира считает свои поля',
      text:
        'Предел — на квартиру: в «Лютике» служба заводит свой класс с 8 полями поиска, хотя в «Ромашке» уже 16.',
      run: async ({ db }) => {
        await db.createTenant('Лютик');
        const lutik = await db.in('Лютик');
        const r = await syncModels(lutik, [wide('Park', 8)], { apply: true }).then(() => 'записан', why);
        return { 'Park в Лютике': r };
      },
    },
    {
      title: 'Свои прописки в других квартирах — с тем же условием поиска',
      text:
        'Анна прописана ещё в «Лютике» (роль staff) и в «Тюльпане» (роль viewer). Внутренняя функция поиска `find_ids` с ' +
        'условием по тексту добавляет её прописки в других квартирах только подходящие под условие — здесь `roles` с ' +
        '«staff» — и не больше предела: с пределом 2 одну строку даёт своя квартира, вторую — ' +
        'прописки в других квартирах, хотя там подходят обе.',
      run: async ({ db, me, admin, schema, name }) => {
        await db.createTenant('Тюльпан');
        await db.addMember(me.account, 'Лютик', ['staff']);
        await db.addMember(me.account, 'Тюльпан', ['viewer']);
        const S = `"${schema}"`;
        const asAnna = (q: string) => admin.begin(async (tx) => {
          await tx.unsafe(`set local role "letopis_a_${name}"`);
          await tx.unsafe(`select set_config('letopis.token', $1, true)`, [me.token]);
          return tx.unsafe(q);
        });
        const count = async (p: string, limit?: number) => {
          const cond = `'[{"f": "roles", "op": "like", "p": "${p}"}]'::jsonb`;
          const [r] = await asAnna(`select count(*)::int as n from ${S}.find_ids(array['member'], null, null, null, null, false, ${cond}${limit ? `, ${limit}` : ''})`);
          return r.n;
        };
        const [all] = await asAnna(`select count(*)::int as n from ${S}.find_ids(array['member'], null, null, null)`);
        return { 'прописок без условия': all.n, 'roles с staff': await count('%staff%'), 'любые roles, предел 1': await count('%', 1),
          'любые roles, предел 2': await count('%', 2) };
      },
    },
  ],
});
