// Вход: owner квартиры «Ромашка» заводит свой класс MyDoc — потомка общей модели дома Doc — и ужесточает его в открытой
// транзакции; в это время квартира «Лютик» пишет строки Doc. Затем справку letopis.family_locks с именем семейства
// задаёт приложение (set_config), пока ужесточение ждёт шлюз.
// Ожидаемое: ужесточение класса квартиры блокирует только своё семейство — запись «Лютика» в Doc проходит сразу, а
// запись MyDoc в «Ромашке» ждёт; справка, заданная приложением, шлюз не открывает (действуют только отметки, которые
// ставит сама база) — писатель ждёт, пока ужесточение не закончится.
// Дата: 15.12.2026. Источник: разбор безопасности 15.12.2026.
import { syncModels } from 'letopis';
import { hub } from 'letopis/model';
import { z } from 'zod';
import { example } from '../_shared/example.ts';

const Doc = hub('Doc', { title: z.string() });
const MyDoc = hub('MyDoc', { extends: Doc, fields: { note: z.string().optional() } });
// то же с новым обязательным полем — ужесточение
const MyDocStrict = hub('MyDoc', { extends: Doc, fields: { note: z.string().optional(), code: z.string() } });

/** Чем кончился вызов за ms: «прошла», код ошибки или «ждёт» (ещё не кончился). */
const within = (p: Promise<unknown>, ms: number) =>
  Promise.race([p.then(() => 'прошла', (e) => e.code ?? String(e)), new Promise((r) => setTimeout(() => r('ждёт'), ms))]);

export default example({
  title: 'Блокировки семейства: ужесточение класса квартиры не останавливает другие квартиры',
  summary:
    'Класс квартиры, унаследованный от общей модели дома, — в семействе своей квартиры: его ужесточение ждёт только ' +
    'писателей этой квартиры. Справку о пройденном шлюзе семейства подделать нельзя.',
  tables: [],
  covers: ['export.syncModels', 'chain.create'],
  models: [Doc],
  steps: [
    {
      title: 'Класс квартиры — потомок общей модели',
      run: async ({ me, db }) => {
        await db.createTenant('Лютик');
        return (await syncModels(me, [MyDoc], { apply: true })).created;
      },
    },
    {
      title: 'Ужесточение в открытой транзакции',
      text:
        'Анна ужесточает `MyDoc` в транзакции и держит её открытой. «Лютик» пишет общую модель `Doc` — проходит сразу. ' +
        'Консьерж в «Ромашке» пишет `MyDoc` — ждёт конца ужесточения: это то же семейство.',
      run: async ({ me, db }) => {
        const tx = await me.begin();
        try {
          await syncModels(tx as never, [MyDocStrict], { apply: true });
          const lutik = await db.in('Лютик');
          const romashka = await db.in('Ромашка');
          const other = await within(lutik.Doc().create({ title: 'договор Лютика' }).rows(), 2000);
          const same = romashka.MyDoc().create({ title: 'записка' }).rows();
          const sameNow = await within(same, 1000);
          await tx.rollback();
          return { '«Лютик» пишет Doc': other, '«Ромашка» пишет MyDoc': sameNow, 'после отката': await within(same, 5000) };
        } finally {
          await tx.rollback();
        }
      },
      expect: {
        check: (r) => {
          if (r['«Лютик» пишет Doc'] !== 'прошла' || r['«Ромашка» пишет MyDoc'] !== 'ждёт') throw new Error(JSON.stringify(r));
        },
      },
    },
    {
      title: 'Справка, заданная приложением, не открывает шлюз',
      text:
        'Писатель держит строку семейства; ужесточение заняло шлюз и ждёт его. Второй писатель выставляет справку ' +
        '`letopis.family_locks` с именем семейства — шлюз по ней не пропускает: в справке только отметки, которые ' +
        'подписаны ключом дома. Само ужесточение, дождавшись строки, отказывает (`tightening_conflict`): ему мешает ' +
        'записка из прошлого шага без нового обязательного поля.',
      run: async ({ me, db, admin, schema }) => {
        const romashka = await db.in('Ромашка');
        const [{ n }] = await admin.unsafe(`select "${schema}".family_name(tenant, data) as n from "${schema}".entity
          where class = 'Class' and data->>'name' = 'MyDoc'`);
        const w1 = await romashka.begin();
        await w1.MyDoc().create({ title: 'первая' }).rows();
        const [{ marks }] = await w1.sql`select current_setting('letopis.family_locks') as marks`;
        const tx = await me.begin();
        const tighten = syncModels(tx as never, [MyDocStrict], { apply: true });
        await within(tighten, 500);
        const w2 = await romashka.begin();
        await w2.sql`select set_config('letopis.family_locks', ${`|${n}|`}, true)`;
        const manual = w2.MyDoc().create({ title: 'вторая' }).rows();
        const manualNow = await within(manual, 1000);
        await w1.rollback();
        const tightened = await within(tighten, 5000);
        await tx.rollback();
        const after = await within(manual, 5000);
        await w2.rollback();
        return {
          'в справке — имена семейств': String(marks).includes(':family:'),
          'писатель со своей справкой': manualNow,
          'ужесточение': tightened,
          'писатель после отката': after,
        };
      },
      expect: {
        check: (r) => {
          if (r['писатель со своей справкой'] !== 'ждёт') throw new Error(JSON.stringify(r));
        },
      },
    },
  ],
});
