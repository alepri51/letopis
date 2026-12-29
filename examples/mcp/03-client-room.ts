/**
 * Эталон 5.0.1 (30.12.2026; источник — находки независимой проверки 5.0, решение владельца 30.12.2026 «взять пакетом
 * 5.0.1»): ИИ-агент через MCP у программы, которая вошла ключом жильца (connectRoom), и печать корня квартиры.
 * Вход: дом без модуля входа, две квартиры с заметками; служба выдаёт Анне ключ; программа — connectRoom({ dsn, schema,
 * apiKey }) пользователем программы; createMcpServer(me) без write.
 * Ожидаемое: сервер MCP создан (в 5.0.0 — invalid_data mcp.not_letopis_db); letopis_query отдаёт только заметки квартиры
 * Анны, инструмента записи нет; util.inspect корня connectRoom и корня консьержа db.in() печатает объект (в 5.0.0 —
 * invalid_query api.chain_not_rows «цепочка — не массив: 0…»).
 */
import { inspect } from 'node:util';
import { setup, demolish } from 'letopis/sql';
import { connect } from 'letopis/auth';
import { connectRoom } from 'letopis/client';
import { createMcpServer } from 'letopis/mcp';
import { hub } from 'letopis/model';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { Client } from '@modelcontextprotocol/client';
import { z } from 'zod';
import { example } from '../_shared/example.ts';

const Note = hub('Note', { fields: { text: z.string() } });
let dsn: string;
let pass: string;
let key: string;
let role: string;

export default example({
  title: 'ИИ-агент через MCP у программы с ключом жильца',
  summary:
    'Программа, которая вошла ключом жильца (`connectRoom`), отдаёт ИИ-агенту сервер MCP так же, как корень ' +
    '`db.open(ключ)`: агент работает с правами жильца и видит только его квартиру. Корень квартиры можно напечатать ' +
    '`console.log` — для отладки.',
  setup: 'none',
  tables: [],
  covers: ['export.connectRoom', 'mcp.createMcpServer', 'nuance.mcp-user-rights'],
  steps: [
    {
      title: 'Две квартиры и ключ Анны',
      text:
        'Дом без модуля входа с моделью заметок. Служба заводит квартиры «Ромашка» и «Лютик», в каждой по заметке, ' +
        'прописывает Анну в «Ромашку» и выдаёт ей ключ API методами консьержа. Программе выдана служебная роль дома.',
      run: async ({ ADMIN_DSN, admin, name }) => {
        pass = (await setup(ADMIN_DSN, name, { quiet: true, auth: false, models: [Note] })).pass;
        role = `${name}_app`; // скрыть
        await admin.unsafe(`drop role if exists "${role}"`); // скрыть
        await admin.unsafe(`create role "${role}" login password 'p_${name}'`); // скрыть
        await admin.unsafe(`grant "letopis_a_${name}" to "${role}"`);
        const u = new URL(ADMIN_DSN); // скрыть
        u.username = role; // скрыть
        u.password = `p_${name}`; // скрыть
        dsn = u.toString(); // скрыть
        const db = await connect(pass);
        for (const [t, text] of [['Ромашка', 'полить цветы'], ['Лютик', 'чужая заметка']]) {
          await db.createTenant(t);
          await (await db.in(t)).Note().create({ text }).rows();
        }
        const anna = await db.createAccount('Анна');
        await db.addMember(anna, 'Ромашка', ['owner']);
        ({ key } = await db.issueKey(anna, 'Ромашка', { name: 'агент' }));
        await db.close();
        return { 'ключ Анны выдан': key.startsWith('lts_') };
      },
    },
    {
      title: 'Сервер MCP от корня connectRoom',
      text:
        'Корень, который вернул `connectRoom`, — корень жильца: `createMcpServer(me)` принимает его, а агент получает ' +
        'инструменты чтения. Без `write: true` инструмента записи нет. Агент видит заметку «Ромашки» и не видит ' +
        'заметку «Лютика»: права проверяет база.',
      run: async ({ name }) => {
        const me = await connectRoom({ dsn, schema: name, apiKey: key, models: [Note] });
        const server = await createMcpServer(me);
        const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
        await server.connect(serverSide);
        const client = new Client({ name: 'документация', version: '1.0.0' });
        await client.connect(clientSide);
        const tools = (await client.listTools()).tools.map((t: { name: string }) => t.name);
        const res = (await client.callTool({ name: 'letopis_query', arguments: { class: 'Note' } })) as {
          structuredContent?: { data?: { rows: { data: { text: string } }[] } };
        };
        await client.close();
        await me.close();
        return { 'инструменты': tools, 'заметки, которые видит агент': res.structuredContent?.data?.rows.map((r) => r.data.text) };
      },
    },
    {
      title: 'console.log корня квартиры',
      text:
        'Корень квартиры печатается, как обычный объект: `console.log(me)` показывает схему и методы. Раньше печать ' +
        'обрывалась отказом «цепочка — не массив».',
      run: async ({ name }) => {
        const me = await connectRoom({ dsn, schema: name, apiKey: key });
        const db = await connect(pass);
        const room = await db.in('Ромашка');
        const printed = (x: unknown) => inspect(x, { depth: 0 }).includes(`schema: 'v2.${name}'`);
        const out = { 'корень connectRoom': printed(me), 'корень консьержа db.in()': printed(room) };
        await me.close();
        await db.close();
        return out;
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
