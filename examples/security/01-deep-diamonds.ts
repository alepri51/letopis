// Вход: жилец с правом записи строит граф «ромбами» — 25 уровней по два узла, каждый узел ссылается на оба узла
// уровнем выше (50 узлов под корнем, 2^24 — почти 17 миллионов путей от корня до нижнего уровня), — и зовёт deep() от корня;
// затем deep(1001).
// Ожидаемое: deep() обходит узлы, а не пути — 50 строк, у каждой наименьшая глубина, ответ меньше чем за 5 секунд;
// deep(1001) — invalid_query до запроса (предел глубины — 1000).
// Дата: 15.12.2026. Источник: закрытый разбор безопасности П3б.
import { hub, many } from 'letopis/model';
import { z } from 'zod';
import { example } from '../_shared/example.ts';

const Node = hub('Node', { name: z.string() }, { ends: { Up: many('Node', { onDelete: 'unset' }) } });

let root: string;

export default example({
  title: 'deep() на графе с ромбами: обход по узлам и предел глубины',
  summary:
    'deep() обходит узлы, а не пути: узел, до которого дошли раньше, дальше не идёт, поэтому цена обхода растёт с числом ' +
    'узлов и связей, а не с числом путей. Глубина — не больше 1000.',
  tables: [],
  covers: ['chain.deep', 'error.invalid_query'],
  models: [Node],
  steps: [
    {
      title: '25 уровней ромбов',
      text:
        'Корень, под ним по два узла на уровень; каждый узел ссылается на оба узла уровнем выше. Узлов — 51 с корнем, путей от корня ' +
        'до нижнего уровня — 2^24, почти 17 миллионов.',
      run: async ({ me }) => {
        [{ id: root }] = await me.Node().create({ name: 'корень' }).rows();
        let up = [root];
        for (let level = 1; level <= 25; level++) {
          const [a] = await me.Node().create({ name: `${level}a` }).Up.add(up).rows();
          const [b] = await me.Node().create({ name: `${level}b` }).Up.add(up).rows();
          up = [a.id, b.id];
        }
        return { 'узлов': await me.Node().count() };
      },
    },
    {
      title: 'deep() от корня',
      text: 'Обход по узлам: 50 строк — все узлы под корнем, у каждой — наименьшая глубина (`$depth`), ответ — быстро.',
      run: async ({ me }) => {
        const t0 = Date.now();
        const rows = await me.Node(root).Node().deep().rows();
        const ms = Date.now() - t0;
        const depths = rows.map((r) => r.$depth as number);
        return {
          'строк': rows.length,
          'глубины': `${Math.min(...depths)}…${Math.max(...depths)}`,
          'нижний уровень': rows.filter((r) => r.$depth === 25).map((r) => r.data.name).sort(),
          'быстрее 5 секунд': ms < 5000,
        };
      },
      expect: {
        check: (r) => {
          if (r['строк'] !== 50 || r['быстрее 5 секунд'] !== true) throw new Error(`ожидалось 50 строк быстрее 5 с: ${JSON.stringify(r)}`);
        },
      },
    },
    {
      title: 'deep(1001) — больше предела',
      text: 'Глубина обхода — не больше 1000: отказ `invalid_query` сразу, до запроса.',
      run: async ({ me }) => me.Node(root).Node().deep(1001).rows(),
      expect: { error: 'invalid_query' },
    },
  ],
});
