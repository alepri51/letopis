// Вход: копия базы (строка CONCIERGE таблицы secret), журнал сервера с параметрами запросов (настройка letopis.token
// транзакции), err.cause ошибки базы с секретом в параметре, строка подключения к серверу в сети без sslmode.
// Ожидаемое: пропуск в доме хранится зашифрованным (letopis-sealed:v1:…, ни пароля роли, ни ключа lts_ в нём нет),
// повторный setup() тем же мастер-ключом отдаёт тот же пропуск, rotate — новый, и он работает (пароль роли уходит
// на сервер проверочным значением SCRAM); в letopis.token — sha256 токена, а не токен; у err.cause нет parameters;
// connect() к хосту в сети без sslmode=verify-full предупреждает, с verify-full — нет. Строку процесса `letopis mcp`
// пример не проверяет (самостоятельной программе нужен собранный пакет): проверено отдельным запуском 15.12.2026.
// Дата: 15.12.2026. Источник: закрытый разбор безопасности П3б.
import { createHash } from 'node:crypto';
import { setup } from 'letopis';
import { hub } from 'letopis/model';
import { z } from 'zod';
import { example } from '../_shared/example.ts';

const Note = hub('Note', { text: z.string() });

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
    'Пропуск консьержа хранится в доме зашифрованным паролем мастер-ключа; токен сессии уходит в базу хэшем; причина ' +
    'ошибки не несёт значений параметров; подключение по сети без проверки сертификата предупреждает.',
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
      title: 'Токен сессии в настройке транзакции — хэшем',
      run: async ({ me }) => {
        const [r] = await me.sql`select current_setting('letopis.token') as t`;
        const t = String(r.t);
        return { 'сам токен': t === me.token, 'sha256 токена': t === `sha256:${createHash('sha256').update(me.token!).digest('hex')}` };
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
        return {
          'без sslmode': plain.warnings.map((w) => w.replace(/^letopis: /, '').replace(/ \(.*/, '')),
          'текст': plain.warnings[0]?.includes('sslmode=none') ?? false,
          'verify-full': verified.warnings.length,
        };
      },
    },
  ],
});
