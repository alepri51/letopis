// Эталон #52 (16.12.2026, Issue alepri51/letopis#52; источник — критерии задачи и решение владельца 16.12.2026 «Выключение
// JIT» опцией, умолчание не меняется).
// Вход: дом примера; setup() без опции, setup({ jit: false }), снова setup() без опции, setup({ jit: 'no' }).
// Ожидаемое: без опции у роли консьержа настройки jit нет и в соединении пропуска jit = on (умолчание сервера);
// с jit: false — настройка роли jit=off и в новом соединении jit = off; повторный setup() без опции снимает её — снова on;
// jit: 'no' — invalid_data (boot.setup_jit), настройки роли не меняются.
import { setup } from 'letopis';
import { example } from '../_shared/example.ts';

/** Настройка jit роли консьержа дома (null — не задана). */
const roleJit = async (admin: import('postgres').Sql, name: string) =>
  (await admin`select kv from (select unnest(s.setconfig) as kv from pg_db_role_setting s join pg_roles r on r.oid = s.setrole
    where r.rolname = ${`letopis_c_${name}`}) x where kv like 'jit=%'`)[0]?.kv ?? null;

export default example({
  title: 'JIT роли консьержа: setup({ jit: false })',
  summary:
    'PostgreSQL компилирует планы тяжёлых запросов (JIT): на больших таблицах это может стоить до трети секунды на ' +
    'запрос, зато ускоряет тяжёлые срезы. По умолчанию letopis оставляет решение серверу; setup({ jit: false }) ' +
    'выключает JIT для соединений пропуска, повторный setup() без опции возвращает умолчание.',
  tables: [],
  covers: ['setup.jit'],
  steps: [
    {
      title: 'По умолчанию — как на сервере',
      text: 'После `setup()` без опции у роли консьержа настройки `jit` нет: соединение пропуска видит умолчание сервера.',
      run: async ({ me, admin, name }) => {
        const [r] = await me.sql`show jit`;
        return { 'настройка роли': await roleJit(admin, name), 'jit в соединении': r.jit };
      },
    },
    {
      title: 'Выключить: jit: false',
      text: '`setup(…, { jit: false })` ставит роли консьержа `jit = off`. Настройка роли действует с нового соединения — поэтому новый консьерж.',
      run: async ({ ADMIN_DSN, name, pass, admin, annaKey, connect }) => {
        await setup(ADMIN_DSN, name, { quiet: true, jit: false });
        const db = await connect(pass);
        try {
          const me = await db.open(annaKey);
          const [r] = await me.sql`show jit`;
          return { 'настройка роли': await roleJit(admin, name), 'jit в соединении': r.jit };
        } finally {
          await db.close();
        }
      },
    },
    {
      title: 'Вернуть умолчание: setup() без опции',
      text: 'Повторный `setup()` без `jit` снимает настройку роли, как `timeouts` — применяется при каждом `setup()`.',
      run: async ({ ADMIN_DSN, name, pass, admin, annaKey, connect }) => {
        await setup(ADMIN_DSN, name, { quiet: true });
        const db = await connect(pass);
        try {
          const me = await db.open(annaKey);
          const [r] = await me.sql`show jit`;
          return { 'настройка роли': await roleJit(admin, name), 'jit в соединении': r.jit };
        } finally {
          await db.close();
        }
      },
    },
    {
      title: 'Неверное значение',
      text: 'Не `true` и не `false` — `invalid_data` до любых изменений.',
      run: async ({ ADMIN_DSN, name, admin }) => {
        const e = await setup(ADMIN_DSN, name, { quiet: true, jit: 'no' as never }).then(() => null, (x) => x);
        return { code: e?.code, key: e?.key, 'настройка роли': await roleJit(admin, name) };
      },
    },
  ],
});
