// Вход: 1) граф из 25 уровней по два узла, каждый узел ссылается на оба узла уровнем выше (50 узлов под корнем,
// около 17 миллионов разных путей от корня до нижнего уровня), — deep() от корня; 2) широкое дерево: корень и 8 уровней по 5000
// узлов (40 000 узлов, каждый ссылается на один узел уровнем выше), записанное загрузчиком, — deep() от корня;
// 3) deep(1001).
// Ожидаемое: deep() обходит узлы, а не пути, и проверяет «узел уже найден» поиском по набору, а не просмотром списка:
// в 1) — 50 строк с наименьшей глубиной, в 2) — 40 000 строк, глубины 1…8; оба ответа быстрее 5 секунд; 3) —
// invalid_query до запроса (предел глубины — 1000).
// Дата: 15.12.2026. Источник: разбор безопасности 15.12.2026.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hub, many } from 'letopis/model';
import { z } from 'zod';
import { example } from '../_shared/example.ts';
import { cli } from '../_shared/cli.ts';

const Node = hub('Node', { name: z.string() }, { ends: { Up: many('Node', { onDelete: 'unset' }) } });

let root: string;

export default example({
  title: 'deep() на графе с общими потомками и на широком дереве: обход по узлам и предел глубины',
  summary:
    'deep() обходит узлы, а не пути: узел, до которого дошли раньше, дальше не идёт, а проверка «уже найден» — поиск по ' +
    'набору, поэтому цена обхода растёт с числом узлов и связей, а не с числом путей и не с квадратом числа узлов. ' +
    'Глубина — не больше 1000.',
  tables: [],
  covers: ['chain.deep', 'error.invalid_query'],
  models: [Node],
  steps: [
    {
      title: '25 уровней, у каждого узла два родителя',
      text:
        'Корень, под ним по два узла на уровень; каждый узел ссылается на оба узла уровнем выше. Узлов — 51 с корнем, путей от корня ' +
        'до нижнего уровня — почти 17 миллионов.',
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
      title: 'Широкое дерево: 40 000 узлов',
      text:
        'Корень и 8 уровней по 5000 узлов, каждый узел ссылается на один узел уровнем выше. Дерево пишет загрузчик ' +
        '(`letopis load`): так быстрее, чем по одному. `deep()` от корня отдаёт все 40 000 узлов: на каждом уровне ' +
        'проверка «узел уже найден» — поиск по набору найденных, а не просмотр их списка, и ответ — за секунды.',
      run: async ({ ADMIN_DSN, name, me }) => {
        const dir = await mkdtemp(join(tmpdir(), 'letopis-deep-')); // скрыть
        const file = join(dir, 'tree.ndjson');
        const lines = [JSON.stringify({ $class: 'Node', $ext: 'w', name: 'широкий корень' })];
        for (let level = 1; level <= 8; level++) {
          for (let i = 0; i < 5000; i++) {
            const parent = level === 1 ? 'w' : `w${level - 1}-${i}`;
            lines.push(JSON.stringify({ $class: 'Node', $ext: `w${level}-${i}`, name: `${level}-${i}`, Up: [{ $ext: parent }] }));
          }
        }
        await writeFile(file, lines.join('\n'));
        const load = await cli(['load', file, '--dsn', ADMIN_DSN, '--schema', name, '--tenant', 'Ромашка']);
        await rm(dir, { recursive: true, force: true }); // скрыть
        if (load.code !== 0) throw new Error(load.err);
        const top = await me.Node({ name: 'широкий корень' }).first();
        const t0 = Date.now();
        const rows = await me.Node(top!.id).Node().deep().rows();
        const ms = Date.now() - t0;
        const perLevel: Record<number, number> = {};
        for (const r of rows) perLevel[r.$depth as number] = (perLevel[r.$depth as number] ?? 0) + 1;
        return { 'загружено': JSON.parse(load.out).loaded, 'строк': rows.length, 'по глубинам': perLevel, 'быстрее 5 секунд': ms < 5000 };
      },
      expect: {
        check: (r) => {
          if (r['строк'] !== 40000 || r['быстрее 5 секунд'] !== true) throw new Error(`ожидалось 40 000 строк быстрее 5 с: ${JSON.stringify(r)}`);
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
