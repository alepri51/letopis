// Вход: запрос, который работает дольше разумного (pg_sleep), транзакция me.begin(), брошенная открытой, ожидание
// блокировки строки, которую держит другая транзакция, — у консьержа и у агента MCP.
// Ожидаемое: setup() по умолчанию ставит роли консьержа statement_timeout 60 с, lock_timeout 30 с,
// idle_in_transaction_session_timeout 2 мин; с setup({ timeouts }) долгий запрос отменяется через 1 с, брошенную
// транзакцию сервер закрывает через 1 с, ожидание блокировки обрывается через 300 мс; агент MCP с timeoutMs: 400 ждёт
// блокировку не дольше 200 мс; timeouts: false снимает пределы.
// Дата: 15.12.2026. Источник: закрытый разбор безопасности П3б.
import { setup, type House, type Room } from 'letopis';
import { createMcpServer } from 'letopis/mcp';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { Client } from '@modelcontextprotocol/client';
import { hub } from 'letopis/model';
import { z } from 'zod';
import { example } from '../_shared/example.ts';

const Item = hub('Item', { name: z.string(), n: z.number().int() });

let item: string, db2: House, me2: Room;

/** Настройки роли консьержа дома: имя → значение. */
const roleSettings = async (admin: import('postgres').Sql, name: string) =>
  Object.fromEntries((await admin`select unnest(s.setconfig) as kv from pg_db_role_setting s join pg_roles r on r.oid = s.setrole
    where r.rolname = ${`letopis_c_${name}`}`).map((r) => String(r.kv).split('=')).sort());

/** Сколько длился вызов и чем кончился: код ошибки или «прошло». */
async function timed(fn: () => Promise<unknown>) {
  const t0 = Date.now();
  const out = await fn().then(() => 'прошло', (e) => e.code ?? e.message);
  return { 'итог': out, ms: Date.now() - t0 };
}

export default example({
  title: 'Пределы времени: оператор, блокировка, брошенная транзакция, агент MCP',
  summary:
    'setup() ставит роли консьержа пределы времени: запрос, ожидание блокировки и транзакция без запросов не держат ' +
    'соединение пула бесконечно. Свои значения — setup({ timeouts }); агенту MCP — свой предел короче (timeoutMs).',
  tables: [],
  covers: ['setup.timeouts', 'mcpopt.timeoutMs'],
  models: [Item],
  steps: [
    {
      title: 'Пределы по умолчанию',
      text: 'Настройки роли консьержа после `setup()` без опций: оператор — 60 с, блокировка — 30 с, транзакция без запросов — 2 мин.',
      run: async ({ me, admin, name }) => {
        [{ id: item }] = await me.Item().create({ name: 'первый', n: 1 }).rows();
        return roleSettings(admin, name);
      },
    },
    {
      title: 'Свои пределы и долгий запрос',
      text:
        '`setup(…, { timeouts })` меняет настройки роли; они действуют с нового соединения — поэтому новый консьерж. ' +
        'Запрос дольше секунды отменяется.',
      run: async ({ ADMIN_DSN, name, pass, admin, annaKey, connect }) => {
        await setup(ADMIN_DSN, name, { quiet: true, timeouts: { statement: '1s', lock: '300ms', idleInTransaction: 1000 } });
        db2 = await connect(pass);
        me2 = await db2.open(annaKey);
        return { 'настройки': await roleSettings(admin, name), 'pg_sleep(3)': await timed(() => me2.sql`select pg_sleep(3)`) };
      },
      expect: {
        check: (r) => {
          if (r['pg_sleep(3)'].ms > 2500 || r['pg_sleep(3)']['итог'] === 'прошло') throw new Error(`запрос не отменён: ${JSON.stringify(r)}`);
        },
      },
    },
    {
      title: 'Ожидание блокировки',
      text: 'Анна держит строку в транзакции (`forUpdate`), вторая правка той же строки ждёт не дольше 300 мс.',
      run: async ({ me }) => {
        const tx = await me.begin();
        try {
          await tx.Item(item).forUpdate().first();
          return await timed(() => me2.Item(item).update({ n: 2 }).rows());
        } finally {
          await tx.rollback();
        }
      },
      expect: {
        check: (r) => {
          if (r.ms > 2000 || r['итог'] === 'прошло') throw new Error(`ожидание не оборвано: ${JSON.stringify(r)}`);
        },
      },
    },
    {
      title: 'Брошенная транзакция',
      text: 'Транзакция `me.begin()`, в которой больше секунды ничего не происходит, закрывается сервером: фиксация не проходит.',
      run: async () => {
        const tx = await me2.begin();
        await tx.Item(item).first();
        await new Promise((r) => setTimeout(r, 1500));
        return { 'фиксация': await tx.commit().then(() => 'прошла', (e) => e.code) };
      },
      expect: {
        check: (r) => {
          if (r['фиксация'] === 'прошла') throw new Error('брошенная транзакция зафиксировалась');
        },
      },
    },
    {
      title: 'Агент MCP — свой предел короче',
      text:
        '`createMcpServer(me, { timeoutMs: 400 })`: оператор вызова — не дольше 400 мс, ожидание блокировки — не дольше ' +
        'половины. Пока строка занята, правка агента отказывает сразу, а не ждёт пределов роли.',
      run: async ({ me }) => {
        const server = await createMcpServer(me, { write: true, timeoutMs: 400 });
        const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
        await server.connect(serverSide);
        const client = new Client({ name: 'документация', version: '1.0.0' });
        await client.connect(clientSide);
        const tx = await me.begin();
        try {
          await tx.Item(item).forUpdate().first();
          const t0 = Date.now();
          const res = (await client.callTool({ name: 'letopis_write', arguments: { op: 'update', class: 'Item', id: item, data: { n: 3 } } })) as {
            isError?: boolean; structuredContent?: { error?: { code: string } };
          };
          return { 'отказ': res.isError === true, 'код': res.structuredContent?.error?.code, 'быстрее секунды': Date.now() - t0 < 1000 };
        } finally {
          await tx.rollback();
          await client.close();
        }
      },
      expect: {
        check: (r) => {
          if (r['отказ'] !== true || r['быстрее секунды'] !== true) throw new Error(`агент ждал блокировку: ${JSON.stringify(r)}`);
        },
      },
    },
    {
      title: 'timeouts: false — без пределов',
      text: '`setup(…, { timeouts: false })` снимает все три настройки роли; повторный `setup()` без опции возвращает значения по умолчанию.',
      run: async ({ ADMIN_DSN, name, admin }) => {
        await setup(ADMIN_DSN, name, { quiet: true, timeouts: false });
        const off = await roleSettings(admin, name);
        await setup(ADMIN_DSN, name, { quiet: true });
        return { 'timeouts: false': off, 'снова по умолчанию': await roleSettings(admin, name) };
      },
    },
  ],
});
