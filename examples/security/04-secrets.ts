// Вход: копия базы (строка CONCIERGE таблицы secret; хранимые хэши ключа API, секрета пары и токена сессии) — зашифрованная и записанная открытым текстом; setup() другим
// мастер-ключом (другая роль администратора со своим паролем); журнал сервера с параметрами запросов (настройка
// letopis.token транзакции); ошибка базы при входе ключом API и ошибка базы без своего кода letopis, у которых в
// параметрах запроса был секрет; строка подключения к серверу в сети без проверки сертификата.
// Ожидаемое: пропуск в доме хранится зашифрованным (letopis-sealed:v1:…, ни пароля роли, ни ключа lts_ в нём нет),
// повторный setup() тем же мастер-ключом отдаёт тот же пропуск, rotate — новый, и он работает (пароль роли уходит на
// сервер проверочным значением SCRAM); пропуск, записанный открытым текстом, следующий setup() шифрует, сам пропуск не
// меняется; setup() другим мастер-ключом без rotate — auth_failed (boot.pass_sealed), пропуск в доме прежний; в
// letopis.token — хэш токена (первый шаг, sha256 с меткой домена), а не токен; хранимое значение material (его прочитал
// владелец, как прочитал бы его любой с копией базы), поданное на вход прямым вызовом функций базы ролью консьержа, —
// отказ для ключа API, пары ключ + секрет и токена сессии, а первый шаг хэша (так передаёт библиотека) входит; ни в тексте, ни в detail, ни в cause ошибки нет значения ключа API или
// параметра запроса, у cause нет parameters; connect() к хосту в сети без sslmode=verify-full предупреждает, с
// verify-full и с sslrootcert=system — нет. Строку процесса `letopis mcp` пример не проверяет (самостоятельной
// программе нужен собранный пакет): проверено отдельным запуском 15.12.2026.
// Дата: 15.12.2026. Источник: разбор безопасности 15.12.2026.
import { createHash } from 'node:crypto';
import postgres from 'postgres';
import { setup } from 'letopis';
import { hub } from 'letopis/model';
import { z } from 'zod';
import { example } from '../_shared/example.ts';

const Note = hub('Note', { text: z.string() });

let current: string;

/** Первый шаг хэша секрета — sha256 с меткой домена (так значение передаёт библиотека). */
const h1 = (v: string) => createHash('sha256').update(`letopis:secret:${v}`, 'utf8').digest('hex');

/** Строка CONCIERGE дома: начало и есть ли в ней части пропуска. */
async function stored(admin: import('postgres').Sql, schema: string, pass: string) {
  const [r] = await admin.unsafe(`select convert_from(material, 'UTF8') as m from "${schema}".secret where kind = 'CONCIERGE'`);
  const m = String(r.m);
  const u = new URL(pass);
  return { 'начало': m.slice(0, 18), 'пароль роли в ней': m.includes(decodeURIComponent(u.password)), 'ключ lts_ в ней': m.includes(u.searchParams.get('letopis_key')!) };
}

export default example({
  title: 'Секреты: пропуск в копии базы, токен в журнале, причина ошибки, TLS',
  summary:
    'Пропуск консьержа хранится в доме зашифрованным паролем мастер-ключа; токен сессии, ключи, коды и токены приглашений ' +
    'уходят в базу хэшем; ошибка не несёт значений параметров запроса; подключение по сети без проверки сертификата ' +
    'предупреждает.',
  tables: [],
  covers: ['export.setup', 'export.connect', 'db.sql'],
  models: [Note],
  steps: [
    {
      title: 'Пропуск в доме — зашифрован',
      text: 'Строка `CONCIERGE` — `letopis-sealed:v1:…`: копия базы без пароля мастер-ключа пропуска не открывает.',
      run: async ({ admin, schema, pass }) => stored(admin, schema, pass),
    },
    {
      title: 'Повторный setup() — тот же пропуск; rotate — новый, и он работает',
      run: async ({ ADMIN_DSN, name, pass, admin, schema, connect }) => {
        const again = await setup(ADMIN_DSN, name, { quiet: true });
        const fresh = await setup(ADMIN_DSN, name, { quiet: true, rotate: true });
        const db = await connect(fresh.pass);
        const tenants = (await db.tenants()).map((t) => t.name);
        return { 'тот же': again.pass === pass, 'новый после rotate': fresh.pass !== pass, 'новый открывает дом': tenants, 'хранится': await stored(admin, schema, fresh.pass) };
      },
    },
    {
      title: 'Пропуск открытым текстом — setup() шифрует его',
      text:
        'Строку `CONCIERGE` записали открытым текстом (так хранили пропуск до шифрования). Следующий `setup()` тем же ' +
        'мастер-ключом шифрует её; сам пропуск не меняется, и приложение с ним работает дальше.',
      run: async ({ ADMIN_DSN, name, admin, schema }) => {
        current = (await setup(ADMIN_DSN, name, { quiet: true })).pass;
        await admin.unsafe(`update "${schema}".secret set material = convert_to($1, 'UTF8') where kind = 'CONCIERGE'`, [current]);
        const before = await stored(admin, schema, current);
        const again = await setup(ADMIN_DSN, name, { quiet: true });
        return { 'было': before, 'стало': await stored(admin, schema, current), 'пропуск тот же': again.pass === current };
      },
    },
    {
      title: 'Другой мастер-ключ без rotate — отказ',
      text:
        'Пропуск зашифрован паролем мастер-ключа. `setup()` с другим мастер-ключом (другая роль администратора со своим ' +
        'паролем) его не открывает: без `rotate` — отказ `boot.pass_sealed`, пропуск в доме не меняется.',
      run: async ({ ADMIN_DSN, name, admin, schema }) => {
        const role = 'letopis_other_admin';
        await admin.unsafe(`drop role if exists ${role}`);
        await admin.unsafe(`create role ${role} superuser login password 'другой-пароль-2026'`);
        try {
          const other = new URL(ADMIN_DSN);
          other.username = role;
          other.password = encodeURIComponent('другой-пароль-2026');
          const refused = await setup(other.toString(), name, { quiet: true }).then(() => 'прошло', (e) => `${e.code} (${e.key})`);
          const [r] = await admin.unsafe(`select convert_from(material, 'UTF8') as m from "${schema}".secret where kind = 'CONCIERGE'`);
          const same = (await setup(ADMIN_DSN, name, { quiet: true })).pass === current;
          return { 'другим мастер-ключом': refused, 'в доме — зашифрованный': String(r.m).startsWith('letopis-sealed:v1:'), 'прежний мастер-ключ открывает тот же': same };
        } finally {
          await admin.unsafe(`drop role if exists ${role}`);
        }
      },
    },
    {
      title: 'Токен сессии в настройке транзакции — хэшем',
      run: async ({ me }) => {
        const [r] = await me.sql`select current_setting('letopis.token') as t`;
        const t = String(r.t);
        return { 'сам токен': t === me.token, 'хэш токена (первый шаг)': t === `sha256:${h1(me.token!)}` };
      },
    },
    {
      title: 'Хранимый хэш на вход не подать',
      text:
        'В `secret.material` лежит второй шаг хэша: sha256 от того, что передаёт библиотека. Здесь хранимые значения ' +
        'ключа API, секрета пары и токена сессии прочитал владелец — как прочитал бы их любой с копией базы — и подал ' +
        'прямо в функции входа ролью консьержа, в форме `sha256:<hex>`, которую база принимает от библиотеки. Отказ: база ' +
        'считает поданное первым шагом и сверяет его sha256 с хранимым. Первый шаг (так передаёт библиотека) входит. ' +
        'Отказ функции базы библиотека отдаёт как `auth_failed`.',
      run: async ({ me, admin, schema }) => {
        const S = `"${schema}"`;
        const { key } = await me.keys.issueApiKey({ name: 'копия' });
        const pair = await me.keys.issueKeySecret({ name: 'копия-пара' });
        const material = async (where: string, args: string[]) =>
          String((await admin.unsafe(`select encode(material, 'hex') as m from ${S}.secret where ${where}`, args))[0]!.m);
        const apiStored = await material(`kind = 'APIKEY' and deleted_at is null and ident = left($1, 12)`, [key]);
        const pairStored = await material(`kind = 'KEYSECRET' and deleted_at is null and ident = $1`, [pair.key]);
        const sessStored = await material(`kind = 'SESSION' and material = ${S}.token_hash($1)`, [me.token!]);
        const u = new URL(current);
        const concierge = u.searchParams.get('letopis_key')!;
        for (const p of ['letopis_schema', 'letopis_key', 'letopis_bypass']) u.searchParams.delete(p);
        const raw = postgres(u.toString(), { max: 1, onnotice: () => {} });
        const verdict = (ok: boolean) => (ok ? 'вошла' : 'отказ');
        try {
          const apikey = async (form: string) =>
            verdict((await raw.unsafe(`select ${S}.login_apikey($1) as t`, [`sha256:${form}:${key.slice(0, 12)}`]))[0]!.t !== null);
          const keysecret = (form: string) => raw.begin(async (tx) => {
            const [{ t }] = await tx.unsafe(`select ${S}.login_apikey($1) as t`, [concierge]);
            await tx.unsafe(`select set_config('letopis.token', $1, true)`, [t]);
            return verdict((await tx.unsafe(`select ${S}.login_keysecret($1, $2) as r`, [pair.key, `sha256:${form}`]))[0]!.r !== null);
          });
          const session = (form: string) => raw.begin(async (tx) => {
            await tx.unsafe(`select set_config('letopis.token', $1, true)`, [`sha256:${form}`]);
            return verdict((await tx.unsafe(`select (${S}.ctx()).account as a`))[0]!.a === me.account);
          });
          return {
            'ключ API': { 'хранимое': await apikey(apiStored), 'первый шаг': await apikey(h1(key)) },
            'пара ключ + секрет': { 'хранимое': await keysecret(pairStored), 'первый шаг': await keysecret(h1(pair.secret)) },
            'токен сессии': { 'хранимое': await session(sessStored), 'первый шаг': await session(h1(me.token!)) },
          };
        } finally {
          await raw.end();
        }
      },
    },
    {
      title: 'Причина ошибки — без значений параметров',
      run: async ({ me }) => {
        const e = await me.sql`select ${'секрет-123'}::uuid as id`.then(() => null, (x) => x);
        return { code: e.code, 'cause.code': e.cause?.code, 'cause.query': typeof e.cause?.query, 'cause.parameters': e.cause?.parameters ?? null };
      },
    },
    {
      title: 'Ошибка при входе ключом API — без ключа',
      text:
        'Вход ключом API со сроком сессии больше 30 дней отклоняет база. Ключ уходит в базу хэшем, а у ошибки нет ' +
        'значений параметров запроса: ни в тексте, ни в `detail`, ни в `cause` самого ключа нет. То же у ошибки базы, ' +
        'для которой у letopis нет своего кода (здесь — деление на ноль): `cause` — копия ошибки postgres.js без ' +
        '`parameters`.',
      run: async ({ me, connect }) => {
        const db = await connect(current);
        const { key } = await me.keys.issueApiKey({ name: 'отчёты' });
        const e = await db.open({ apiKey: key, ttl: '31 days' }).then(() => null, (x) => x);
        const everything = [e.message, JSON.stringify(e.detail ?? null), JSON.stringify(e.cause ?? null), e.cause?.message,
          String(e.cause?.query), JSON.stringify(e.cause?.parameters ?? null), JSON.stringify(e.cause?.args ?? null)].join('\n');
        const raw = await me.sql`select 1 / 0 where ${'секрет-456'} <> ''`.then(() => null, (x) => x);
        return {
          'вход': `${e.code} (${e.key})`,
          'ключ в ошибке': everything.includes(key),
          'cause.parameters': e.cause?.parameters ?? null,
          'без кода letopis: code': raw.code,
          'без кода letopis: parameters': raw.parameters ?? null,
          'без кода letopis: секрет в ошибке': JSON.stringify(raw).includes('секрет-456'),
        };
      },
    },
    {
      title: 'Подключение по сети без проверки сертификата — предупреждение',
      text:
        'Хост не на этой машине, `sslmode` не `verify-full`: `connect()` предупреждает до подключения. С `verify-full` — ' +
        'нет. Сервера по этому адресу нет: подключение отказывает через секунду, нам нужно только предупреждение.',
      run: async ({ pass, warnings, connect }) => {
        const remote = (mode?: string) => {
          const u = new URL(pass);
          u.hostname = '10.255.255.1';
          u.searchParams.set('connect_timeout', '1');
          if (mode) u.searchParams.set('sslmode', mode);
          return u.toString();
        };
        const plain = await warnings(() => connect(remote()).then(() => 'подключено', () => 'нет сервера'));
        const verified = await warnings(() => connect(remote('verify-full')).then(() => 'подключено', () => 'нет сервера'));
        const system = await warnings(() => {
          const u = new URL(remote());
          u.searchParams.set('sslrootcert', 'system');
          return connect(u.toString()).then(() => 'подключено', () => 'нет сервера');
        });
        return {
          'без sslmode': plain.warnings.map((w) => w.replace(/^letopis: /, '').replace(/ \(.*/, '')),
          'текст': plain.warnings[0]?.includes('sslmode=none') ?? false,
          'verify-full': verified.warnings.length,
          'sslrootcert=system': system.warnings.length,
        };
      },
    },
  ],
});
