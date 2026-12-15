// Вход: перебор пароля на контакт (свой и несуществующий), перебор кода входа с повторным выпуском кода, частые запросы
// кода на один контакт, перебор секрета пары ключ + секрет; короткий новый пароль; срок сессии больше 30 дней и сессия,
// начатая больше 30 дней назад; ключи без срока.
// Ожидаемое: пятая неудача паролем за 15 минут закрывает вход паролем на контакт (и для несуществующего — тот же ответ):
// следующая попытка, даже с верным паролем, — auth_failed (sql-access.auth_throttled, detail.until); десять неверных
// кодов за час на контакт закрывают вход кодом, повторный выпуск кода счёт не сбрасывает; шестой код за 15 минут на один
// контакт — отказ; пятая неудача секретом закрывает вход этим ключом; пароль короче 8 знаков — invalid_data
// (access.password_policy); ttl сессии больше 30 дней — invalid_data; продление не выходит за 30 дней от входа; ключ API
// и пара ключ + секрет без ttl живут 365 дней.
// Дата: 15.12.2026. Источник: закрытый разбор безопасности П3б.
import { example } from '../_shared/example.ts';
import { inviteAndAccept, lastLetter } from '../_shared/postman.ts';

/** Код и ключ отказа — или «вошла». */
const why = (p: Promise<unknown>) => p.then(() => 'вошла', (e) => `${e.code} (${e.key})`);
/** Код выдан — или код и ключ отказа. */
const issued = (p: Promise<unknown>) => p.then(() => 'выдан', (e) => `${e.code} (${e.key})`);
const DAY = 86_400_000;
const days = (from: string, to: string | null) => (to ? Math.round((Date.parse(to) - Date.parse(from)) / DAY) : null);

export default example({
  title: 'Пределы входа: попытки, частота кодов, пароль, сроки сессий и ключей',
  summary:
    'Перебор пароля, кода и секрета упирается в пределы попыток на контакт и на ключ; коды на один контакт выпускаются ' +
    'не чаще пяти за 15 минут; новый пароль — от 8 знаков; сессия живёт не дольше 30 дней от входа; ключи по умолчанию — ' +
    '365 дней.',
  tables: [],
  covers: ['house.open', 'house.requestCode', 'keys.setPassword', 'keys.issueApiKey', 'keys.issueKeySecret', 'db.refreshSession', 'error.auth_failed'],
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
          where kind = 'SESSION' and material = sha256(convert_to($1, 'UTF8'))`, [old.token]);
        const refreshed = await old.refreshSession();
        return { 'ttl 31 день': tooLong, 'продление после 30 дней': Date.parse(refreshed) <= Date.now() ? 'не продлена' : 'продлена', 'дальше': await why(old.Account(old.account).first()) };
      },
    },
    {
      title: 'Перебор пароля',
      text:
        'Пять неверных паролей за 15 минут — и вход паролем на этот контакт закрыт на 15 минут: шестая попытка отказывает ' +
        'даже с верным паролем. Для контакта, которого нет в доме, ответы те же.',
      run: async ({ db }) => {
        const anna: string[] = [];
        for (let i = 0; i < 5; i++) anna.push(await why(db.open({ email: 'anna@romashka.ru', password: `не тот ${i}` })));
        const right = await db.open({ email: 'anna@romashka.ru', password: 'Ромашка-Весна-2026' }).then(() => 'вошла', (e) => ({
          code: e.code, key: e.key, 'до': typeof e.detail?.until === 'string' ? 'есть' : 'нет' }));
        const ghost: string[] = [];
        for (let i = 0; i < 6; i++) ghost.push(await why(db.open({ email: 'nobody@romashka.ru', password: `не тот ${i}` })));
        return { 'Анна, 5 неверных': anna, 'Анна, верный шестым': right, 'несуществующий, 6 попыток': ghost };
      },
    },
    {
      title: 'Перебор кода с повторным выпуском',
      text:
        'Неверные коды считаются на контакт, а не только на код: новый код счёт не сбрасывает. После десяти неверных за час ' +
        'вход кодом закрыт и с верным кодом.',
      run: async ({ db }) => {
        const tries: string[] = [];
        for (let round = 0; round < 2; round++) {
          await db.requestCode({ email: 'anna@romashka.ru' });
          for (let i = 0; i < 5; i++) tries.push(await why(db.tenantsOf({ email: 'anna@romashka.ru', code: '000000' })));
        }
        await db.requestCode({ email: 'anna@romashka.ru' });
        const code = lastLetter('anna@romashka.ru', 'code').code;
        return { 'неверных': tries.length, 'последний неверный': tries.at(-1), 'верный код': await why(db.open({ email: 'anna@romashka.ru', code })) };
      },
    },
    {
      title: 'Частота кодов на контакт',
      text: 'Не больше пяти кодов за 15 минут на один контакт — есть он в доме или нет: шестой запрос отказывает.',
      run: async ({ db }) => {
        const anna: string[] = [];
        for (let i = 0; i < 3; i++) anna.push(await issued(db.requestCode({ email: 'anna@romashka.ru' })));
        const ghost: string[] = [];
        for (let i = 0; i < 6; i++) ghost.push(await issued(db.requestCode({ email: 'ghost@romashka.ru' })));
        return { 'Анна, запросы 4–6': anna, 'несуществующий, 6 запросов': ghost };
      },
    },
    {
      title: 'Перебор секрета пары ключ + секрет',
      text: 'Пять неверных секретов за 15 минут закрывают вход этим ключом на 15 минут — и с верным секретом.',
      run: async ({ db, me }) => {
        const boris = await inviteAndAccept(db, me, { email: 'boris@romashka.ru' }, ['owner'], { password: 'Борис-2026!', name: 'Борис' });
        const pair = await boris.keys.issueKeySecret({ name: 'касса' });
        const tries: string[] = [];
        for (let i = 0; i < 5; i++) tries.push(await why(db.open({ key: pair.key, secret: `не тот ${i}` })));
        return { 'неверных': tries, 'верный шестым': await why(db.open({ key: pair.key, secret: pair.secret })) };
      },
    },
  ],
});
