// Вход: неверные пароли на контакт (свой и несуществующий) — по одному и 12 одновременно через три подключения
// консьержа; запросы кода и неверные коды на чужой контакт от другого человека (6 запросов и 10 неверных кодов), затем
// вход владельца контакта кодом; частые запросы кода на один контакт; частые запросы смены контакта на один адрес от
// двух аккаунтов; вход кодом из письма при включённом TOTP — сначала с неверным кодом приложения, затем с верным;
// неверные секреты пары ключ + секрет; короткий новый пароль; срок сессии больше 30 дней и сессия, начатая больше
// 30 дней назад; ключи без срока.
// Ожидаемое: пятая попытка паролем за 15 минут закрывает вход паролем на контакт на 15 минут: следующая, даже с верным
// паролем, — auth_failed (sql-access.auth_throttled, detail.until), а вход кодом открыт; у несуществующего контакта
// ответы те же, а строка счётчика у него одна; из 12 одновременных попыток до сверки пароля доходят ровно 5
// (api.auth_failed), остальные 7 — sql-access.auth_throttled. Вход кодом не запирается: неверный код — api.code_failed,
// пять неверных гасят сам код; новых кодов на контакт — не больше пяти за 15 минут, запрос сверх предела отвечает так
// же, а почтальон получает ещё раз действующий код (тот же код, resent: true); после 6 запросов и 10 неверных кодов
// другого человека владелец контакта входит кодом из последнего письма. Смена контакта: запросы другого аккаунта на тот
// же адрес не мешают; шестой запрос того же аккаунта — повтор действующего кода, им смена подтверждается. Код из письма
// без кода приложения — auth_failed (api.totp_required), с неверным кодом приложения — auth_failed, код письма при этом
// жив, и тот же код письма с верным кодом приложения входит (код приложения уходит в базу как есть, его сверяет сама
// база по секрету TOTP). Неверные секреты пары вход не закрывают: верный секрет после шести неверных входит. Пароль
// короче 8 знаков — invalid_data (access.password_policy); ttl сессии больше 30 дней — invalid_data; продление не
// выходит за 30 дней от входа; ключ API и пара ключ + секрет без ttl живут 365 дней.
// Дата: 15.12.2026. Источник: разбор безопасности 15.12.2026; раздельные счётчики пароля и кода, вход кодом без
// запирания контакта — решение владельца 15.12.2026.
import { totpCode } from 'letopis';
import { example } from '../_shared/example.ts';
import { inviteAndAccept, lastLetter, mail } from '../_shared/postman.ts';

/** Код и ключ отказа — или «вошла». */
const why = (p: Promise<unknown>) => p.then(() => 'вошла', (e) => `${e.code} (${e.key})`);
/** Код выдан — или код и ключ отказа. */
const issued = (p: Promise<unknown>) => p.then(() => 'выдан', (e) => `${e.code} (${e.key})`);
const DAY = 86_400_000;
/** Письма почтальона на адрес — вида kind. */
const letters = (address: string, kind: 'code' | 'contact') =>
  mail.filter((l) => l.to.address === address && l.message.kind === kind).map((l) => l.message as { code: string; resent?: true });
const days = (from: string, to: string | null) => (to ? Math.round((Date.parse(to) - Date.parse(from)) / DAY) : null);

export default example({
  title: 'Пределы входа: попытки, частота кодов, пароль, сроки сессий и ключей',
  summary:
    'Неверные пароли упираются в предел попыток на контакт, одновременные попытки считаются по очереди; вход кодом при ' +
    'этом открыт. Вход кодом не запирается: у каждого кода свой предел попыток, а сверх пяти новых кодов за 15 минут ' +
    'почтальон получает тот же действующий код ещё раз. Пара ключ + секрет не запирается. Новый пароль — от 8 знаков; ' +
    'сессия живёт не дольше 30 дней от входа; ключи по умолчанию — 365 дней.',
  tables: [],
  covers: ['house.open', 'house.requestCode', 'house.tenantsOf', 'db.changeContact', 'keys.enrollTotp', 'keys.verifyTotp', 'keys.setPassword', 'keys.issueApiKey', 'keys.issueKeySecret', 'db.refreshSession', 'error.auth_failed'],
  steps: [
    {
      title: 'Новый пароль — от 8 знаков',
      run: async ({ me }) => ({
        'кратко': await me.keys.setPassword({ password: 'кратко' }).then(() => 'задан', (e) => `${e.code} (${e.key})`),
        'Ромашка-Весна-2026': await me.keys.setPassword({ password: 'Ромашка-Весна-2026' }).then(() => 'задан', (e) => e.code),
      }),
    },
    {
      title: 'Сроки ключей по умолчанию — 365 дней',
      run: async ({ me }) => {
        await me.keys.issueApiKey({ name: 'склад' });
        await me.keys.issueKeySecret({ name: 'касса' });
        return (await me.keys.list()).filter((k) => k.kind === 'APIKEY' || k.kind === 'KEYSECRET')
          .map((k) => ({ kind: k.kind, 'дней': days(k.createdAt, k.expiresAt) }));
      },
    },
    {
      title: 'Срок сессии — не больше 30 дней',
      text:
        'ttl больше 30 дней — отказ. Сессия, начатая больше 30 дней назад, не продлевается: здесь время входа сдвинуто ' +
        'мастер-ключом, как будто вход был 31 день назад.',
      run: async ({ db, admin, schema }) => {
        const tooLong = await why(db.open({ email: 'anna@romashka.ru', password: 'Ромашка-Весна-2026', ttl: '31 days' }));
        const old = await db.open({ email: 'anna@romashka.ru', password: 'Ромашка-Весна-2026' });
        await admin.unsafe(`update "${schema}".secret set meta = meta || jsonb_build_object('login_at', now() - interval '31 days')
          where kind = 'SESSION' and material = "${schema}".token_hash($1)`, [old.token]);
        const refreshed = await old.refreshSession();
        return { 'ttl 31 день': tooLong, 'продление после 30 дней': Date.parse(refreshed) <= Date.now() ? 'не продлена' : 'продлена', 'дальше': await why(old.Account(old.account).first()) };
      },
    },
    {
      title: 'Неверные пароли подряд',
      text:
        'Пять попыток паролем за 15 минут без удачной — и вход паролем на этот контакт закрыт на 15 минут: шестая ' +
        'попытка отказывает даже с верным паролем. Вход кодом при этом открыт: этот счётчик его не закрывает. Для контакта, ' +
        'которого нет в доме, ответы те же; строка счётчика у него одна, сколько бы ни было попыток (её уберёт ' +
        '`maintain()`, когда пройдут окно и запрет).',
      run: async ({ db, admin, schema }) => {
        const anna: string[] = [];
        for (let i = 0; i < 5; i++) anna.push(await why(db.open({ email: 'anna@romashka.ru', password: `не тот ${i}` })));
        const right = await db.open({ email: 'anna@romashka.ru', password: 'Ромашка-Весна-2026' }).then(() => 'вошла', (e) => ({
          code: e.code, key: e.key, 'до': typeof e.detail?.until === 'string' ? 'есть' : 'нет' }));
        await db.requestCode({ email: 'anna@romashka.ru' });
        const byCode = await why(db.open({ email: 'anna@romashka.ru', code: lastLetter('anna@romashka.ru', 'code').code }));
        const ghost: string[] = [];
        for (let i = 0; i < 6; i++) ghost.push(await why(db.open({ email: 'nobody@romashka.ru', password: `не тот ${i}` })));
        const [{ n }] = await admin.unsafe(`select count(*)::int as n from "${schema}".secret
          where kind = 'LOCK' and meta->>'name' like 'auth:PASSWORD:email:nobody@%'`);
        return { 'Анна, 5 неверных': anna, 'Анна, верный шестым': right, 'Анна, вход кодом': byCode, 'несуществующий, 6 попыток': ghost, 'строк счётчика у несуществующего': n };
      },
    },
    {
      title: 'Неверные пароли одновременно',
      text:
        'Двенадцать неверных паролей на один контакт сразу, через три подключения консьержа. Решение «пропустить или ' +
        'отказать» база принимает под блокировкой строки счётчика, по очереди: до сверки пароля доходят ровно пять ' +
        'попыток (обычный отказ `api.auth_failed`), остальные семь — `sql-access.auth_throttled`.',
      run: async ({ db, me, pass, connect }) => {
        await inviteAndAccept(db, me, { email: 'vera@romashka.ru' }, ['owner'], { password: 'Вера-Пароль-2026', name: 'Вера' });
        const houses = [db, await connect(pass), await connect(pass)];
        const keys = await Promise.all(Array.from({ length: 12 }, (_, i) =>
          houses[i % 3].open({ email: 'vera@romashka.ru', password: `не тот ${i}` }).then(() => 'вошла', (e) => String(e.key))));
        const count = (k: string) => keys.filter((x) => x === k).length;
        return { 'дошли до сверки (api.auth_failed)': count('api.auth_failed'), 'отказ счётчиком (sql-access.auth_throttled)': count('sql-access.auth_throttled') };
      },
      expect: {
        check: (r) => {
          if (r['дошли до сверки (api.auth_failed)'] !== 5 || r['отказ счётчиком (sql-access.auth_throttled)'] !== 7) {
            throw new Error(`ожидалось 5 и 7: ${JSON.stringify(r)}`);
          }
        },
      },
    },
    {
      title: 'Чужие запросы и неверные коды не запирают вход кодом',
      text:
        'Другой человек знает контакт Бориса: запрашивает ему код, вводит десять неверных, затем запрашивает код ещё пять ' +
        'раз. Неверные вводы гасят сам код (пять попыток на код), контакт не запирается. Новых кодов на контакт — не ' +
        'больше пяти за 15 минут: шестой запрос нового кода не выпускает, а почтальон получает ещё раз действующий код ' +
        '(`resent: true`); ответ на запрос тот же. Борис входит кодом из последнего письма; вход паролем открыт тоже.',
      run: async ({ db, me }) => {
        await inviteAndAccept(db, me, { email: 'boris@romashka.ru' }, ['owner'], { password: 'Борис-2026!', name: 'Борис' });
        const email = 'boris@romashka.ru';
        const asked = [await issued(db.requestCode({ email }))];
        const wrong: string[] = [];
        for (let i = 0; i < 10; i++) wrong.push(await why(db.tenantsOf({ email, code: '000000' })));
        for (let i = 0; i < 5; i++) asked.push(await issued(db.requestCode({ email })));
        const box = letters(email, 'code');
        const last = box.at(-1)!;
        return {
          'запросы кода': asked,
          'неверные коды': { 'всего': wrong.length, 'ответы': [...new Set(wrong)] },
          'писем Борису': box.length,
          'последнее — повтор того же кода': last.resent === true && last.code === box.at(-2)!.code,
          'Борис, код из последнего письма': await why(db.open({ email, code: last.code })),
          'Борис, пароль': await why(db.open({ email, password: 'Борис-2026!' })),
        };
      },
    },
    {
      title: 'Код из письма и неверный код приложения',
      text:
        'У Глеба включён второй фактор (TOTP — код из приложения-аутентификатора). Вход кодом из письма с неверным кодом ' +
        'приложения — отказ, но код письма не сгорает: тот же код письма с верным кодом приложения входит. Код приложения ' +
        'база сверяет сама по секрету TOTP. Верный код здесь — следующего 30-секундного шага: код текущего уже принят при ' +
        'включении фактора.',
      run: async ({ db, me }) => {
        await inviteAndAccept(db, me, { email: 'gleb@romashka.ru' }, ['owner'], { password: 'Глеб-Пароль-2026', name: 'Глеб' });
        const gleb = await db.open({ email: 'gleb@romashka.ru', password: 'Глеб-Пароль-2026' });
        const { secret } = await gleb.keys.enrollTotp({ issuer: 'Ромашка' });
        const enabled = await gleb.keys.verifyTotp(totpCode(secret));
        await db.requestCode({ email: 'gleb@romashka.ru' });
        const code = lastLetter('gleb@romashka.ru', 'code').code;
        return {
          'фактор включён': enabled,
          'без кода приложения': await why(db.open({ email: 'gleb@romashka.ru', code })),
          'неверный код приложения': await why(db.open({ email: 'gleb@romashka.ru', code, totp: '000000' })),
          'верный код приложения': await why(db.open({ email: 'gleb@romashka.ru', code, totp: totpCode(secret, Date.now() + 30_000) })),
        };
      },
    },
    {
      title: 'Частота новых кодов на контакт',
      text:
        'Не больше пяти новых кодов за 15 минут на один контакт — есть он в доме или нет. Анне один код уже выпускали ' +
        '(вход кодом выше): из пяти новых запросов четыре выпускают новый код, пятый отправляет ещё раз действующий. ' +
        'Ответ на запрос всегда тот же; несуществующему контакту писем нет.',
      run: async ({ db }) => {
        const before = letters('anna@romashka.ru', 'code').length;
        const anna: string[] = [];
        for (let i = 0; i < 5; i++) anna.push(await issued(db.requestCode({ email: 'anna@romashka.ru' })));
        const box = letters('anna@romashka.ru', 'code').slice(before);
        const ghost: string[] = [];
        for (let i = 0; i < 6; i++) ghost.push(await issued(db.requestCode({ email: 'ghost@romashka.ru' })));
        return {
          'Анна, запросы 2–6': anna,
          'Анна, письма': box.map((m) => (m.resent ? 'повтор' : 'новый код')),
          'повтор — тот же код': box.at(-1)!.code === box.at(-2)!.code,
          'несуществующий, 6 запросов': ghost,
          'писем несуществующему': letters('ghost@romashka.ru', 'code').length,
        };
      },
    },
    {
      title: 'Смена контакта: частые запросы на один адрес',
      text:
        'Счёт запросов смены контакта — у пары «аккаунт, новый адрес»: шесть запросов Бориса на адрес, который хочет ' +
        'Дина, ей не мешают. Шестой запрос самой Дины нового кода не выпускает, а отправляет ещё раз действующий; им смена ' +
        'и подтверждается.',
      run: async ({ db, me }) => {
        await inviteAndAccept(db, me, { email: 'dina@romashka.ru' }, ['owner'], { password: 'Дина-Пароль-2026', name: 'Дина' });
        const dina = await db.open({ email: 'dina@romashka.ru', password: 'Дина-Пароль-2026' });
        const boris = await db.open({ email: 'boris@romashka.ru', password: 'Борис-2026!' });
        const to = { email: 'dina.new@romashka.ru' };
        const ask = (room: typeof dina) => room.changeContact(to).then(() => 'код отправлен', (e) => `${e.code} (${e.key})`);
        const other: string[] = [];
        for (let i = 0; i < 6; i++) other.push(await ask(boris));
        const own: string[] = [];
        for (let i = 0; i < 6; i++) own.push(await ask(dina));
        const last = letters('dina.new@romashka.ru', 'contact').at(-1)!;
        const done = await dina.changeContact({ ...to, code: last.code }).then((r) => ('contact' in r ? r.contact.address : 'нет'), (e) => `${e.code} (${e.key})`);
        return { 'Борис, 6 запросов': other, 'Дина, 6 запросов': own, 'последнее письмо — повтор': last.resent === true, 'Дина подтверждает': done };
      },
    },
    {
      title: 'Неверные секреты пары ключ + секрет',
      text:
        'Секрет пары — 192 случайных бита, поэтому счётчика неудач у пары нет: имя ключа не секрет, и запирание по ' +
        'неудачам мешало бы владельцу ключа. Верный секрет после шести неверных входит.',
      run: async ({ db, me }) => {
        const pair = await me.keys.issueKeySecret({ name: 'касса-2' });
        const tries: string[] = [];
        for (let i = 0; i < 6; i++) tries.push(await why(db.open({ key: pair.key, secret: `не тот ${i}` })));
        return { 'неверных': tries, 'верный седьмым': await why(db.open({ key: pair.key, secret: pair.secret })) };
      },
    },
  ],
});
