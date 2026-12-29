// Эталон #54 (16.12.2026, Issue alepri51/letopis#54; источник — критерии задачи и решение владельца 16.12.2026 «Источник
// значения»).
// Вход: квартира «Ромашка» с моделью магазина; файлы NDJSON с покупателями (Customer, внешний ключ $ext).
// Ожидаемое: строки с $reason и $agent — у версии каждой строки свои reason и agent (Ольга — «прайс 12.2026» от «crm»,
// Пётр — «ручная правка» от «оператор»); повтор строки с --existing update — у новой версии свой reason и agent;
// --with-history — у каждой версии свой reason; файл без этих полей — agent «letopis load», reason нет (как раньше);
// $reason не строкой — отказ invalid_data «$reason — строка до 1000 символов», ничего не записано.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { example } from '../_shared/example.ts';
import { cli } from '../_shared/cli.ts';
import { shopModels } from '../_shared/shop.ts';

let dir: string;

/** Файл NDJSON во временной папке: объект JSON на строку. */
async function ndjson(file: string, rows: Record<string, unknown>[]): Promise<string> {
  const path = join(dir, file);
  await writeFile(path, rows.map((r) => JSON.stringify(r)).join('\n'));
  return path;
}

/** Код выхода и первая строка ошибки letopis (без отчёта: его числа видны в версиях). */
function code(r: { code: number; out: string; err: string }) {
  return r.code === 0 ? { 'код выхода': 0 } : { 'код выхода': r.code, 'ошибка': r.err.split('\n').find((l) => /^letopis: [a-z_]+: /.test(l)) ?? r.err };
}

/** Версии покупателя строкой: номер, операция, email, источник (agent) и причина (reason). */
const history = async (me: { Customer: (f: Record<string, unknown>) => { versions: () => Promise<Record<string, unknown>[]> } }, name: string) =>
  (await me.Customer({ name }).versions()).map((v) => `v${v.rev} ${v.op} ${(v.data as { email: string }).email}: agent ${v.agent ?? '—'}, reason ${v.reason ?? '—'}`);

export default example({
  title: 'Источник значения при загрузке: $reason и $agent',
  summary:
    'У каждой версии объекта есть источник (agent) и причина (reason). Загрузчик по умолчанию ставит всем строкам один ' +
    'источник — «letopis load» или --agent. Служебные поля строки $reason и $agent задают их для версии этой строки: ' +
    'так у каждого значения видно, откуда оно пришло.',
  models: shopModels,
  tables: [],
  covers: ['nuance.load-row-source'],
  steps: [
    {
      title: 'Две строки — два источника',
      text: '`$reason` — причина (до 1000 символов), `$agent` — источник (до 200 символов). Они пишутся в версию строки, а не в данные.',
      run: async ({ ADMIN_DSN, name, me }) => {
        dir = await mkdtemp(join(tmpdir(), 'letopis-source-'));
        const f = await ndjson('customers.ndjson', [
          { $class: 'Customer', $ext: 'src-1', $reason: 'прайс 12.2026', $agent: 'crm', name: 'Ольга', email: 'olga@mail.ru' },
          { $class: 'Customer', $ext: 'src-2', $reason: 'ручная правка', $agent: 'оператор', name: 'Пётр', email: 'petr@mail.ru' },
        ]);
        const r = code(await cli(['load', f, '--dsn', ADMIN_DSN, '--schema', name, '--tenant', 'Ромашка']));
        return { ...r, 'Ольга': await history(me as never, 'Ольга'), 'Пётр': await history(me as never, 'Пётр') };
      },
    },
    {
      title: 'Обновление: --existing update',
      text: 'Повтор строки с `--existing update` пишет новую версию — со своими `$reason` и `$agent`.',
      run: async ({ ADMIN_DSN, name, me }) => {
        const f = await ndjson('update.ndjson', [
          { $class: 'Customer', $ext: 'src-1', $reason: 'письмо клиента', $agent: 'почта', name: 'Ольга', email: 'olga@ya.ru' },
        ]);
        const r = code(await cli(['load', f, '--dsn', ADMIN_DSN, '--schema', name, '--tenant', 'Ромашка', '--existing', 'update']));
        return { ...r, 'Ольга': await history(me as never, 'Ольга') };
      },
    },
    {
      title: 'Перенос истории: у каждой версии своя причина',
      text: 'С `--with-history` каждая строка — версия объекта: `$reason` и `$agent` относятся к своей версии.',
      run: async ({ ADMIN_DSN, name, me }) => {
        const f = await ndjson('history.ndjson', [
          { $class: 'Customer', $ext: 'src-3', $rev: 1, $at: '2025-01-10T09:00:00Z', $reason: 'анкета', $agent: 'сайт', name: 'Иван', email: 'ivan@old.ru' },
          { $class: 'Customer', $ext: 'src-3', $rev: 2, $at: '2025-06-01T12:00:00Z', $reason: 'смена почты', name: 'Иван', email: 'ivan@mail.ru' },
        ]);
        const r = code(await cli(['load', f, '--dsn', ADMIN_DSN, '--schema', name, '--tenant', 'Ромашка', '--with-history', '--agent', 'архив']));
        return { ...r, 'Иван': await history(me as never, 'Иван') };
      },
    },
    {
      title: 'Файл без этих полей — как раньше',
      text: 'Без `$reason` и `$agent` источник — «letopis load» (или `--agent`), причины нет.',
      run: async ({ ADMIN_DSN, name, me }) => {
        const f = await ndjson('plain.ndjson', [{ $class: 'Customer', $ext: 'src-4', name: 'Анна', email: 'anna@mail.ru' }]);
        const r = code(await cli(['load', f, '--dsn', ADMIN_DSN, '--schema', name, '--tenant', 'Ромашка']));
        return { ...r, 'Анна': await history(me as never, 'Анна') };
      },
    },
    {
      title: 'Неверное значение — отказ',
      text: '`$reason` не строкой (или длиннее 1000 символов) — `invalid_data`, загрузка не пишет ничего.',
      run: async ({ ADMIN_DSN, name, me }) => {
        const f = await ndjson('bad.ndjson', [
          { $class: 'Customer', $ext: 'src-5', name: 'Олег', email: 'oleg@mail.ru' },
          { $class: 'Customer', $ext: 'src-6', $reason: 42, name: 'Нина', email: 'nina@mail.ru' },
        ]);
        const r = code(await cli(['load', f, '--dsn', ADMIN_DSN, '--schema', name, '--tenant', 'Ромашка']));
        await rm(dir, { recursive: true, force: true });
        return { ...r, 'записано': await me.Customer({ name: 'Олег' }).count() };
      },
    },
  ],
});
