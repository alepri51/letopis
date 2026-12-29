/**
 * Эталон #79 (29.12.2026, Issue alepri51/letopis#79; источник — решение владельца 29.12.2026 «Сделать отказ, ревизия 13»,
 * находка независимой проверки PR #80): SQL-файл установки, как и setup(), не трогает дом другой ревизии движка.
 * Вход: дом, поставленный файлом setupSql(name, { auth: false }); в комментарии схемы — ревизия на единицу меньше
 * (так выглядит дом 4.x для пакета 5.0), затем на единицу больше; файл выполняется заново.
 * Ожидаемое: дом старой ревизии — отказ «снесите его demolish() и постройте заново», дом новой — «обновите пакет»; число
 * функций и комментарий схемы после отказа те же; дом своей ревизии файл проходит повторно.
 */
import postgres from 'postgres';
import { setupSql, demolish, DDL_REVISION } from 'letopis/sql';
import { example } from '../_shared/example.ts';

let comment: string;

/** Выполнить файл установки одним соединением администратора; отказ — текст ошибки. */
async function runFile(adminDsn: string, name: string): Promise<string> {
  const one = postgres(adminDsn, { max: 1, onnotice: () => {} }); // файл сам открывает транзакции — одно соединение
  try {
    await one.unsafe(await setupSql(name, { auth: false }));
    return 'файл выполнен';
  } catch (e) {
    return (e as Error).message;
  } finally {
    await one.end();
  }
}

/** Число функций в схеме дома и комментарий схемы — чтобы увидеть, что отказ ничего не изменил. */
async function state(admin: postgres.Sql, schema: string) {
  const [r] = await admin`select (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = ${schema}) as functions, obj_description(oid, 'pg_namespace') as comment
    from pg_namespace where nspname = ${schema}`;
  return r as { functions: number; comment: string };
}

export default example({
  title: 'SQL-файл установки и дом другой ревизии',
  summary:
    'Файл установки (`setupSql`, `letopis sql`) проверяет ревизию дома так же, как `setup()`: дом прошлого мажора, ' +
    'например 4.x для пакета 5.0, он не трогает и советует снести его и построить заново.',
  setup: 'none',
  tables: [],
  covers: ['export.setupSql'],
  steps: [
    {
      title: 'Дом из файла установки',
      text: 'Администратор выполняет файл `setupSql(имя, { auth: false })` — в пустой базе получается дом своей ревизии.',
      run: async ({ ADMIN_DSN, admin, name, schema }) => {
        const res = await runFile(ADMIN_DSN, name);
        const s = await state(admin, schema);
        comment = s.comment;
        return { 'файл': res, 'ревизия в комментарии схемы': /ddl_revision=(\d+)/.exec(s.comment)?.[1], 'DDL_REVISION': DDL_REVISION };
      },
    },
    {
      title: 'Дом прошлой ревизии — отказ до любых изменений',
      text:
        'Изображаем дом ревизии на единицу меньше — так пакет 5.0 видит дом 4.x. Файл отказывает ещё до изменений схемы ' +
        'тем же текстом, что `setup()` (`boot.schema_old`): такой дом сносят `demolish()` и строят заново.',
      run: async ({ ADMIN_DSN, admin, name, schema }) => {
        await admin.unsafe(`comment on schema "${schema}" is 'letopis ddl_revision=${DDL_REVISION - 1}'`);
        const before = await state(admin, schema);
        const res = await runFile(ADMIN_DSN, name);
        const after = await state(admin, schema);
        return { 'файл': res, 'число функций не изменилось': before.functions === after.functions, 'комментарий схемы тот же': before.comment === after.comment };
      },
    },
    {
      title: 'Дом новой ревизии — обновите пакет',
      text: 'Дом, который построила более новая версия пакета, файл тоже не трогает (`boot.schema_newer`).',
      run: async ({ ADMIN_DSN, admin, name, schema }) => {
        await admin.unsafe(`comment on schema "${schema}" is 'letopis ddl_revision=${DDL_REVISION + 1}'`);
        return { 'файл': await runFile(ADMIN_DSN, name) };
      },
    },
    {
      title: 'Дом своей ревизии — повтор проходит',
      text: 'Свой дом файл накатывает заново, как повторный `setup()`: данные и роли на месте, ключ службы — новый.',
      run: async ({ ADMIN_DSN, admin, name, schema }) => {
        await admin.unsafe(`comment on schema "${schema}" is '${comment.replace(/'/g, "''")}'`);
        const res = await runFile(ADMIN_DSN, name);
        await demolish(ADMIN_DSN, name, { quiet: true }); // скрыть
        return { 'файл': res };
      },
    },
  ],
});
