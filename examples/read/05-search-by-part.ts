/**
 * Эталон #102 и #103 (30.12.2026, Issues alepri51/letopis#102 и #103; источник — план 5.1, одобренный владельцем
 * 30.12.2026, задачи 3 и 4): быстрый поиск по части слова при правилах строк (RLS).
 * Вход: модель Address с `search: ['text']`; 400 адресов «Ромашки», из них три с «Ленина 1», один закрыт для роли staff;
 * адрес с «Ленина 1» в чужой квартире «Лютик»; Борис — staff «Ромашки» с правом читать адреса, кроме закрытых.
 * Ожидаемое: setup() строит один индекс pg_trgm на поле text класса Address; план запроса поиска берёт этот индекс;
 * Анна находит свои три адреса, Борис — два (закрытый скрыт правилом), адрес «Лютика» не находит никто из «Ромашки»;
 * без индекса ответ тот же построчно; повторный setup() второго индекса не строит, без индекса — строит заново; снятие
 * search убирает индекс; search по нестроковому полю — invalid_class (sql-core.search_field_type).
 */
import { setup, syncModels, ilike } from 'letopis';
import type { Room } from 'letopis';
import { hub } from 'letopis/model';
import { z } from 'zod';
import { example } from '../_shared/example.ts';

const Address = hub('Address', { text: z.string(), closed: z.boolean().default(false) }, { search: ['text'] });
let boris: Room;

const why = (e: unknown) => `${(e as { code: string }).code} (${(e as { key: string }).key})`;
const texts = (rows: readonly { data: Record<string, unknown> }[]) => rows.map((r) => String(r.data.text)).sort();

export default example({
  title: 'Быстрый поиск по части слова',
  summary:
    'Опция класса `search` включает быстрый поиск по части слова (`like`, `ilike`) по строковым полям: `setup()` строит ' +
    'индекс pg_trgm, поиск находит кандидатов по нему и сам проверяет права каждой строки. Ответ тот же, что без индекса: ' +
    'чужая квартира и строки, закрытые правилом, не видны.',
  models: [Address],
  tables: [],
  covers: ['class.search', 'export.ilike'],
  steps: [
    {
      title: 'Индекс поиска построил setup()',
      text:
        'У модели `Address` — `search: [\'text\']`. При подготовке примера `setup(ADMIN_DSN, имя, { models })` записал ' +
        'класс и построил индекс pg_trgm по полю `text` только для строк класса `Address` (частичный индекс). Имя индекса — ' +
        '`entity_search_` и хэш пары «класс, поле», в комментарии — какое поле он ищет.',
      run: async ({ admin, schema }) => {
        const rows = await admin.unsafe(`select i.indexname as name, obj_description(c.oid, 'pg_class') as about,
            position('gin_trgm_ops' in i.indexdef) > 0 as trgm, position('WHERE (class = ''Address''::text)' in i.indexdef) > 0 as partial
          from pg_indexes i join pg_class c on c.relname = i.indexname and c.relnamespace = (select oid from pg_namespace where nspname = $1)
          where i.schemaname = $1 and i.indexname like 'entity\\_search\\_%'`, [schema]);
        return rows.map((r) => ({ 'поле': r.about, 'pg_trgm': r.trgm, 'только Address': r.partial }));
      },
    },
    {
      title: 'Анна ищет адрес по части строки',
      text:
        'В «Ромашке» 400 адресов, «Ленина 1» есть в трёх, один из них закрыт (`closed: true`). В чужой квартире «Лютик» — ' +
        'тоже «ул. Ленина 1». Анна — owner, ей видны все строки своей квартиры: `ilike` находит три адреса без учёта ' +
        'регистра, адрес «Лютика» в ответ не попадает.',
      run: async ({ db, me }) => {
        const rows = Array.from({ length: 397 }, (_, i) => ({ text: `ул. Садовая ${i + 1}` }));
        rows.push({ text: 'ул. Ленина 1' }, { text: 'ул. Ленина 12' }, { text: 'пр. Ленина 1а' });
        for (const r of rows) await me.Address().create(r).rows();
        await me.Address({ text: 'пр. Ленина 1а' }).update({ closed: true }).rows();
        await db.createTenant('Лютик');
        await (await db.in('Лютик')).Address().create({ text: 'ул. Ленина 1' }).rows();
        const found = await me.Address({ text: ilike('%ленина 1%') }).rows();
        return { 'адресов в Ромашке': await me.Address().count(), 'нашла': texts(found) };
      },
    },
    {
      title: 'План запроса берёт индекс',
      text:
        'Внутренний поиск строит для класса запрос с условием `(data->>\'text\') ilike …` и `class = \'Address\'` — оно ' +
        'совпадает с выражением и условием индекса, поэтому база может читать кандидатов по индексу, а не весь класс. Здесь ' +
        'тот же запрос показан через `explain` мастер-ключом. Адресов в примере сотни, и базе дешевле пройти класс по его ' +
        'индексу, поэтому индекс класса на время скрыт — в транзакции, которая откатывается; на сотнях тысяч строк база ' +
        'берёт индекс поиска сама (замер `bench/platform.mjs`). Сама внутренняя функция поиска (`find_ids`) от имени Анны ' +
        'отдаёт только три кандидата из 400 адресов, а с пределом — не больше него: цепочка с `limit` без сортировки передаёт ' +
        'ей предел, и права проверяются не у всех совпадений, а пока не наберётся нужное число строк.',
      run: async ({ admin, schema, name, me }) => {
        const S = `"${schema}"`;
        const asAnna = (q: string) => admin.begin(async (tx) => {
          await tx.unsafe(`set local role "letopis_a_${name}"`);
          await tx.unsafe(`select set_config('letopis.token', $1, true)`, [me.token]);
          return tx.unsafe(q);
        });
        const cond = `'[{"f": "text", "op": "ilike", "p": "%ленина 1%"}]'::jsonb`;
        const [all] = await asAnna(`select count(*)::int as n from ${S}.find_ids(array['Address'], null, null, null, null, false, ${cond})`);
        const [two] = await asAnna(`select count(*)::int as n from ${S}.find_ids(array['Address'], null, null, null, null, false, ${cond}, 2)`);
        await admin.unsafe(`analyze ${S}.entity`);
        const plan = await admin.begin(async (tx) => {
          await tx.unsafe(`drop index ${S}.entity_class_tenant`);
          await tx.unsafe(`set local enable_seqscan = off`);
          const r = await tx.unsafe(`explain select e.id from ${S}.entity e where e.class = 'Address' and (e.data->>'text') ilike '%ленина 1%'`);
          throw Object.assign(new Error('откат'), { plan: r });
        }).catch((e: { plan?: { 'QUERY PLAN': string }[] }) => e.plan ?? []);
        const text = plan.map((r) => String(r['QUERY PLAN'])).join('\n');
        return { 'индекс поиска в плане': /Bitmap Index Scan on entity_search_/.test(text), 'кандидатов от find_ids': all.n, 'с пределом 2': two.n };
      },
    },
    {
      title: 'Борис не видит закрытый адрес',
      text:
        'Борис — staff «Ромашки»: Анна разрешила роли staff читать адреса, кроме закрытых. Поиск по индексу проверяет права ' +
        'каждой найденной строки тем же правилом, что RLS, поэтому Борис находит два адреса — закрытый скрыт.',
      run: async ({ db, me }) => {
        await me.acl.grant({ role: 'staff', read: 'Address' });
        await me.acl.deny({ role: 'staff', read: { class: 'Address', data: { closed: true } } });
        const id = await db.createAccount('Борис');
        await db.addMember(id, 'Ромашка', ['staff']);
        const { key } = await db.issueKey(id, 'Ромашка', { name: 'Борис' });
        boris = await db.open({ apiKey: key });
        return { 'нашёл': texts(await boris.Address({ text: ilike('%ленина 1%') }).rows()) };
      },
    },
    {
      title: 'Без индекса — тот же ответ, повторный setup() строит его заново',
      text:
        'Индекс снят вручную: поиск идёт перебором класса и отдаёт те же строки. Повторный `setup()` сверяет индексы со ' +
        'строками `Class` и строит недостающий (`search.created`); ещё один `setup()` ничего не меняет — поля `search` в ' +
        'ответе нет.',
      run: async ({ admin, schema, name, me, ADMIN_DSN }) => {
        const S = `"${schema}"`;
        const withIndex = texts(await boris.Address({ text: ilike('%ленина 1%') }).rows());
        const [ix] = await admin.unsafe(`select indexname from pg_indexes where schemaname = $1 and indexname like 'entity\\_search\\_%'`, [schema]);
        await admin.unsafe(`drop index ${S}."${ix.indexname}"`);
        const without = texts(await boris.Address({ text: ilike('%ленина 1%') }).rows());
        const anna = texts(await me.Address({ text: ilike('%ленина 1%') }).rows());
        const again = await setup(ADMIN_DSN, name, { quiet: true });
        const once = await setup(ADMIN_DSN, name, { quiet: true });
        return {
          'Борис без индекса': without, 'совпало с индексом': JSON.stringify(without) === JSON.stringify(withIndex),
          'Анна без индекса': anna, 'повторный setup построил': again.search?.created, 'ещё один setup': once.search ?? 'ничего',
        };
      },
    },
    {
      title: 'Снять search — индекс уходит; поле не строка — отказ',
      text:
        'Модель без `search` записана тем же `setup({ models })`: индекс больше никому не нужен и снят (`search.dropped`). ' +
        'В `search` — только строковые поля: число база отклоняет при записи класса — `invalid_class`.',
      run: async ({ name, me, ADMIN_DSN }) => {
        const Plain = hub('Address', { text: z.string(), closed: z.boolean().default(false) });
        const r = await setup(ADMIN_DSN, name, { quiet: true, models: [Plain] });
        const Bad = hub('Flat', { rooms: z.number().int() }, { search: ['rooms'] });
        const bad = await syncModels(me, [Bad]).then(() => 'записан', why);
        return { 'снято индексов': r.search?.dropped.length ?? 0, 'search по числу': bad };
      },
    },
  ],
});
