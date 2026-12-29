/**
 * Эталон #83 и #84 (30.12.2026, Issues alepri51/letopis#83, #84; источник — план исправлений до 5.0.0-rc.2, одобренный
 * владельцем 29.12.2026, задачи 3–4; находки сценариев Д и Г проверки 5.0: квартиру нельзя было завести командной
 * строкой, выгрузки для переноса не было): квартира и перенос квартиры в другой дом — одними командами letopis.
 * Вход: letopis setup --no-auth, sync --apply; tenant create (повтор без и с --if-missing), tenant list; данные с правкой и
 * удалением — приложением; export без истории и --with-history --out; второй дом: setup, sync, tenant create, load
 * --with-history.
 * Ожидаемое: tenant create — created: true; повтор — код 1 и отказ exists; с --if-missing — код 0, created: false; export —
 * строки с $class, у класса без ключа — $ext, ссылки — { $class, $key } или { $class, $ext }; во втором доме объектов и
 * версий столько же, значения и ссылки те же, удалённый объект остался удалённым.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { connect } from 'letopis';
import { example } from '../_shared/example.ts';
import { cli } from '../_shared/cli.ts';

const MODEL = `import { hub, link, one } from 'letopis/model';
import { z } from 'zod';

export const Shop = hub('Shop', { fields: z.object({ title: z.string() }) });
export const Item = hub('Item', { fields: z.object({ sku: z.string(), price: z.number() }), key: ['sku'] });
export const Offer = link('Offer', { ends: { Shop: one(Shop), Item: one(Item) }, fields: z.object({ qty: z.number().int() }) });
`;

let dir: string;
let pass: string;
const house = (dsn: string, name: string) => ['--dsn', dsn, '--schema', name];
/** Сводка дома для сверки: объектов и версий по классам, цены, ссылки на товары и удалённые. */
const summary = async (admin: import('postgres').Sql, schema: string) => {
  const S = `"${schema}"`;
  const [r] = await admin.unsafe(`select
    (select json_object_agg(class, n order by class) from (select class, count(*)::int n from ${S}.entity where class in ('Shop','Item','Offer') group by 1) x) as objects,
    (select json_object_agg(class, n order by class) from (select class, count(*)::int n from ${S}.log where class in ('Shop','Item','Offer') group by 1) x) as versions,
    (select string_agg(i.data->>'sku' || '=' || (i.data->>'price') || '/' ||
       (select count(*) from ${S}.entity o where o.class = 'Offer' and o.links->>'Item' = i.id::text), ' ' order by i.data->>'sku')
     from ${S}.entity i where i.class = 'Item') as items,
    (select string_agg(s.data->>'title', ', ' order by s.data->>'title') from ${S}.entity s where s.class = 'Shop') as shops`);
  return r as unknown as { objects: Record<string, number>; versions: Record<string, number>; items: string; shops: string };
};

export default example({
  title: 'Квартира и перенос квартиры из командной строки',
  summary:
    '`letopis tenant create` заводит квартиру без программы, `letopis export` выгружает её в файл, который понимает ' +
    '`letopis load`, — так квартиру переносят в другой дом, в том числе с дома letopis 4.x на 5.x.',
  setup: 'none',
  covers: ['cli.tenant', 'cli.export'],
  steps: [
    {
      title: 'Дом, классы и квартира — командами',
      text:
        '`letopis tenant create <имя>` заводит квартиру; повтор с тем же именем — отказ и код 1, а с `--if-missing` — код 0 ' +
        'и прежняя квартира: шаг выкладки можно повторять. `letopis tenant list` печатает квартиры дома.',
      run: async ({ ADMIN_DSN, name }) => {
        dir = await mkdtemp(join(process.cwd(), 'letopis-cli-export-'));
        const model = join(dir, 'model.mjs');
        await writeFile(model, MODEL);
        pass = (JSON.parse((await cli(['setup', ...house(ADMIN_DSN, name), '--no-auth'])).out) as { pass: string }).pass;
        await cli(['sync', model, ...house(ADMIN_DSN, name), '--apply']);
        const created = await cli(['tenant', 'create', 'Склад', ...house(ADMIN_DSN, name)]);
        const again = await cli(['tenant', 'create', 'Склад', ...house(ADMIN_DSN, name)]);
        const missing = await cli(['tenant', 'create', 'склад', ...house(ADMIN_DSN, name), '--if-missing']);
        const list = await cli(['tenant', 'list', ...house(ADMIN_DSN, name)]);
        return {
          'create: код': created.code, 'create: created': (JSON.parse(created.out) as { created: boolean }).created,
          'повтор: код': again.code, 'повтор: отказ': again.err.split('\n')[0],
          '--if-missing: код': missing.code, '--if-missing: created': (JSON.parse(missing.out) as { created: boolean }).created,
          'квартиры': (JSON.parse(list.out) as { name: string }[]).map((t) => t.name),
        };
      },
    },
    {
      title: 'Данные с историей',
      text:
        'Приложение пишет магазины, товары (класс с ключом `sku`) и предложения — связи магазина и товара; часть цен ' +
        'правит, одно предложение удаляет. У объектов накопилась история.',
      run: async ({ ADMIN_DSN, admin, name }) => {
        const db = await connect(pass);
        const me = await db.in('Склад');
        const [north] = await me.Shop().create({ title: 'Север' }).rows();
        const [south] = await me.Shop().create({ title: 'Юг' }).rows();
        const items = [];
        for (let i = 1; i <= 4; i++) items.push((await me.Item().create({ sku: `A-${i}`, price: i * 10 }).rows())[0]);
        const offers = [];
        for (const it of items) {
          offers.push((await me.Offer().create({ qty: 1 }).Shop.set((Number(it.data.price) > 20 ? south : north).id).Item.set(it.id).rows())[0]);
        }
        await me.Item(items[0].id).update({ price: 15 }).rows();
        const shown = await me.Offer(offers[3].id).delete().rows();
        await me.Offer(offers[3].id).delete({ confirm: true, expect: shown }).rows();
        await db.close();
        const s = await summary(admin, `v2.${name}`);
        return { 'объектов': s.objects, 'версий': s.versions, 'товары': s.items };
      },
    },
    {
      title: 'letopis export',
      text:
        'Выгрузка печатает строки NDJSON (`--out` — в файл), а отчёт — строкой JSON в stderr. id объекта зависит от ' +
        'квартиры, поэтому магазин (класс без ключа) получает `$ext` — свой прежний id, товар узнаётся по ключу `sku`, а ' +
        'ссылка предложения — `{ $class, $ext }` или `{ $class, $key }`. С `--with-history` — все версии: `$rev`, `$at`, `$op`.',
      run: async ({ ADMIN_DSN, name }) => {
        const cur = await cli(['export', ...house(ADMIN_DSN, name), '--tenant', 'Склад']);
        const lines = cur.out.split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
        const file = join(dir, 'склад.ndjson');
        const hist = await cli(['export', ...house(ADMIN_DSN, name), '--tenant', 'Склад', '--with-history', '--out', file]);
        const rows = (await readFile(file, 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
        // строки идут по id, а id зависит от квартиры: берём предложение товара A-1, а не «первое»
        const offer = lines.find((r) => r.$class === 'Offer' && (r.Item as { $key?: string[] }).$key?.[0] === 'A-1')!;
        const report = (text: string) => { const r = JSON.parse(text) as { byClass: Record<string, number> }; return { ...r, byClass: Object.fromEntries(Object.entries(r.byClass).sort()) }; };
        return {
          'код': cur.code,
          'отчёт': report(cur.err),
          'магазин: $ext — прежний id': typeof lines.find((r) => r.$class === 'Shop')?.$ext === 'string',
          'товар: поля без $ext': Object.keys(lines.find((r) => r.$class === 'Item')!).sort(),
          'предложение: ссылка на товар': offer.Item,
          'предложение: ссылка на магазин — $ext': Object.keys(offer.Shop as object).sort(),
          'с историей: строк': rows.length,
          'с историей: виды версий': [...new Set(rows.map((r) => r.$op))].sort(),
          'отчёт с историей': report(hist.err),
        };
      },
    },
    {
      title: 'Перенос в другой дом: setup, sync, tenant create, load',
      text:
        'Во втором доме — те же классы (`sync` той же моделью), квартира — `tenant create`, данные — `load --with-history`. ' +
        'Объектов и версий столько же, цены и ссылки те же, удалённое предложение осталось удалённым (в истории есть, ' +
        'в нынешнем состоянии нет).',
      run: async ({ ADMIN_DSN, admin, name }) => {
        const other = `${name}_b`;
        try {
          await cli(['setup', ...house(ADMIN_DSN, other), '--no-auth']);
          await cli(['sync', join(dir, 'model.mjs'), ...house(ADMIN_DSN, other), '--apply']);
          await cli(['tenant', 'create', 'Склад', ...house(ADMIN_DSN, other)]);
          const l = await cli(['load', join(dir, 'склад.ndjson'), ...house(ADMIN_DSN, other), '--tenant', 'Склад', '--with-history']);
          const a = await summary(admin, `v2.${name}`);
          const b = await summary(admin, `v2.${other}`);
          return {
            'load: код': l.code,
            'загружено объектов': (JSON.parse(l.out) as { loaded: number }).loaded,
            'объектов как в первом доме': JSON.stringify(a.objects) === JSON.stringify(b.objects),
            'версий как в первом доме': JSON.stringify(a.versions) === JSON.stringify(b.versions),
            'товары, цены и ссылки': b.items,
            'товары как в первом доме': a.items === b.items,
            'магазины': b.shops,
          };
        } finally {
          await cli(['demolish', ...house(ADMIN_DSN, other), '--confirm', other]);
        }
      },
    },
    {
      title: 'Уборка',
      run: async ({ ADMIN_DSN, name }) => {
        await cli(['demolish', ...house(ADMIN_DSN, name), '--confirm', name]);
        await rm(dir, { recursive: true, force: true });
        return { 'дома снесены': true };
      },
    },
  ],
});
