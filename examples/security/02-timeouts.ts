// Вход: запрос, который работает дольше разумного (pg_sleep), транзакция me.begin(), брошенная открытой, ожидание
// блокировки строки, которую держит другая транзакция, — у консьержа и у агента MCP; очередь обслуживания из 300 000
// истёкших сессий: одним оператором с пределом 10 мс и через maintain() с пределом 100 мс на порцию.
// Ожидаемое: setup() по умолчанию ставит роли консьержа statement_timeout 60 с, lock_timeout 30 с,
// idle_in_transaction_session_timeout 2 мин; с setup({ timeouts }) долгий запрос отменяется через 1 с — код timeout,
// брошенную транзакцию сервер закрывает через 1 с, ожидание блокировки обрывается через 300 мс — код lock_timeout; агент
// MCP с timeoutMs: 400 ждёт блокировку не дольше 200 мс — тот же код lock_timeout; одно удаление всей очереди
// не укладывается в 10 мс, а maintain({ timeout: 100 }) удаляет её порциями по 5000 строк — все 300 000;
// setup({ models, syncTimeout: '10min' }) записывает модель, неверный syncTimeout — invalid_data (api.limit_value);
// timeouts: false снимает пределы.
// Дата: 15.12.2026. Источник: разбор безопасности 15.12.2026.
import { setup, type House, type Room } from 'letopis';
import { createMcpServer } from 'letopis/mcp';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { Client } from '@modelcontextprotocol/client';
import { hub } from 'letopis/model';
import { z } from 'zod';
import { example } from '../_shared/example.ts';

const Item = hub('Item', { name: z.string(), n: z.number().int() });
const ItemNote = hub('Item', { name: z.string(), n: z.number().int(), note: z.string().optional() });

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
    'соединение пула бесконечно; отказ — коды timeout и lock_timeout. Свои значения — setup({ timeouts }); агенту MCP — ' +
    'свой предел короче (timeoutMs); обслуживание идёт порциями со своим пределом (maintain({ timeout })).',
  tables: [],
  covers: ['setup.timeouts', 'setup.syncTimeout', 'mcpopt.timeoutMs', 'house.maintain', 'error.timeout', 'error.lock_timeout'],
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
        'Запрос дольше секунды отменяется — код `timeout`.',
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
      text: 'Анна держит строку в транзакции (`forUpdate`), вторая правка той же строки ждёт не дольше 300 мс — код `lock_timeout`.',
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
        const { rev } = (await me.Item(item).first())!;
        const tx = await me.begin();
        try {
          await tx.Item(item).forUpdate().first();
          const t0 = Date.now();
          const res = (await client.callTool({ name: 'letopis_write', arguments: { op: 'update', class: 'Item', id: item, rev, data: { n: 3 } } })) as {
            isError?: boolean; structuredContent?: { error?: { code: string; message?: string } };
          };
          return { 'отказ': res.isError === true, 'код': res.structuredContent?.error?.code, 'быстрее секунды': Date.now() - t0 < 1000 };
        } finally {
          await tx.rollback();
          await client.close();
        }
      },
      expect: {
        check: (r) => {
          if (r['отказ'] !== true || r['код'] !== 'lock_timeout' || r['быстрее секунды'] !== true) throw new Error(`агент ждал блокировку: ${JSON.stringify(r)}`);
        },
      },
    },
    {
      title: 'Обслуживание большой очереди — порциями',
      text:
        'В очереди обслуживания 300 000 истёкших сессий (их вставляет мастер-ключ). Одно удаление всей очереди не ' +
        'укладывается в короткий предел оператора 10 мс: столько строк за это время не удалит ни одна машина. ' +
        '`maintain({ timeout: 100 })` удаляет её порциями по 5000 строк, каждая — своей транзакцией и своим оператором ' +
        'с пределом 100 мс, и проходит: удалённое порцией остаётся удалённым, даже если следующую отменит предел.',
      run: async ({ admin, schema }) => {
        const S = `"${schema}"`; // скрыть
        await admin.unsafe(`insert into ${S}.secret (account, tenant, kind, material, expires_at)
          select a.account, a.tenant, 'SESSION', sha256(convert_to(gen_random_uuid()::text, 'UTF8')), now() - interval '1 hour'
          from (select account, tenant from ${S}.secret where kind = 'SESSION' limit 1) a, generate_series(1, 300000)`);
        const once = await admin.begin(async (tx) => {
          await tx.unsafe(`set local statement_timeout = '10ms'`);
          await tx.unsafe(`delete from ${S}.secret where kind = 'SESSION' and expires_at <= clock_timestamp()`);
          throw new Error('откат');
        }).then(() => 'прошло', (e) => (e.code === '57014' ? 'отменено пределом' : e.message));
        const r = await db2.maintain({ timeout: 100 });
        const [{ n }] = await admin.unsafe(`select count(*)::int as n from ${S}.secret
          where kind = 'SESSION' and expires_at <= clock_timestamp()`);
        return { 'одним оператором': once, 'maintain: удалено сессий': r.sessions, 'осталось истёкших': n };
      },
      expect: {
        check: (r) => {
          if (r['одним оператором'] !== 'отменено пределом' || r['maintain: удалено сессий'] < 300000 || r['осталось истёкших'] !== 0) {
            throw new Error(`ожидалось: одним оператором — отмена, порциями — всё: ${JSON.stringify(r)}`);
          }
        },
      },
    },
    {
      title: 'Запись моделей — со своим пределом',
      text:
        'Модели `setup({ models })` пишутся своей транзакцией со своим пределом `syncTimeout` — по умолчанию без предела: ' +
        'ужесточение класса проверяет все его строки и может идти дольше предела роли консьержа. Неверное значение — ' +
        '`invalid_data` до любых изменений.',
      run: async ({ ADMIN_DSN, name }) => {
        const keep = { statement: '1s', lock: '300ms', idleInTransaction: 1000 };
        const ok = await setup(ADMIN_DSN, name, { quiet: true, timeouts: keep, models: [ItemNote], syncTimeout: '10min' });
        const bad = await setup(ADMIN_DSN, name, { quiet: true, timeouts: keep, models: [ItemNote], syncTimeout: 'скоро' })
          .then(() => 'прошло', (e) => `${e.code} (${e.key})`);
        return { 'syncTimeout: 10min': ok.models?.updated, 'syncTimeout: скоро': bad };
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
