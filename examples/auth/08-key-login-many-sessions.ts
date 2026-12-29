// Эталон: вход по ключу API не перебирает все сессии дома.
// Вход: ключ API Анны; семь входов им подряд — в пустом доме и после того, как мастер-ключ вставил 300 000 сессий
// (половина погашена) и обновил статистику таблицы.
// Ожидаемое: каждый вход открывает квартиру Анны; медиана входа в большом доме дольше, чем в пустом, меньше чем на
// 15 мс. Прежде функция входа искала строку только что выданной сессии без условия «не погашена», частичный индекс
// сессий не подходил, и каждый вход читал таблицу секретов целиком — на 300 000 сессий около 40 мс сверху.
// Отдельно — три попытки войти жильцом по ключу консьержа (из его пропуска): каждая — auth_failed, живых сессий
// не прибавилось (выданную сессию функция входа сразу гасит).
// Дата: 29.12.2026. Источник: задача #64 (находка независимой проверки пакета 4.2.0).
import { example } from '../_shared/example.ts';

let apiKey: { key: string; id: string };
let extra = 0;
let seen = '';

/** Медиана семи входов ключом, мс; сколько из них открыли квартиру. */
async function logins(db: import('letopis').House, key: string) {
  const ms: number[] = [];
  let ok = 0;
  for (let i = 0; i < 7; i++) {
    const t0 = performance.now();
    const bot = await db.open({ apiKey: key });
    ms.push(performance.now() - t0);
    if ((await bot.member().rows()).length > 0) ok++;
  }
  ms.sort((a, b) => a - b);
  return { median: ms[3], ok };
}

export default example({
  title: 'Вход по ключу при большом числе сессий',
  summary:
    'Вход по ключу API выдаёт новую сессию и сразу находит её строку по хэшу токена. Поиск идёт по частичному индексу ' +
    'живых сессий, поэтому время входа не растёт с числом сессий в доме.',
  tables: [],
  covers: ['keys.issueApiKey', 'house.open', 'error.auth_failed'],
  steps: [
    {
      title: 'Вход ключом: в пустом доме и при 300 000 сессий',
      text:
        'Анна выдаёт ключ API и входит им семь раз подряд. Затем мастер-ключ вставляет в `secret` 300 000 сессий ' +
        '(`kind = \'SESSION\'`, половина погашена) и обновляет статистику таблицы, и Анна снова входит семь раз. ' +
        'Каждый вход открывает её квартиру, а медиана входа почти не меняется: строку новой сессии база находит по ' +
        'индексу живых сессий (на 4.2.0 каждый вход читал всю таблицу — около 40 мс сверху).',
      run: async ({ db, me, admin, schema }) => {
        const S = `"${schema}"`; // скрыть
        apiKey = await me.keys.issueApiKey({ name: 'касса' });
        const empty = await logins(db, apiKey.key);
        await admin.unsafe(`insert into ${S}.secret (account, tenant, kind, material, expires_at, deleted_at)
          select a.account, a.tenant, 'SESSION', sha256(convert_to(g::text || gen_random_uuid()::text, 'UTF8')),
                 now() + interval '1 day', case when g % 2 = 0 then now() end
          from (select account, tenant from ${S}.secret where kind = 'SESSION' limit 1) a, generate_series(1, 300000) g`);
        await admin.unsafe(`analyze ${S}.secret`);
        const full = await logins(db, apiKey.key);
        extra = Math.round(full.median - empty.median); // скрыть
        seen = `пустой дом ${empty.median.toFixed(1)} мс, большой ${full.median.toFixed(1)} мс`; // скрыть
        const [{ n }] = await admin.unsafe(`select count(*)::int as n from ${S}.secret where kind = 'SESSION'`);
        return {
          'сессий в доме не меньше 300 000': n >= 300000,
          'входов открыли квартиру': empty.ok + full.ok,
          'в большом доме вход дольше меньше чем на 15 мс': extra < 15,
        };
      },
      expect: {
        check: (r) => {
          if (!r['в большом доме вход дольше меньше чем на 15 мс'] || r['входов открыли квартиру'] !== 14) {
            throw new Error(`вход по ключу: в большом доме дольше на ${extra} мс (${seen}), ${JSON.stringify(r)}`);
          }
        },
      },
    },
    {
      title: 'Ключ консьержа квартиру жильца не открывает',
      text:
        'Ключ консьержа (он в пропуске `letopis_key`) — тоже ключ API, но квартиры у него нет: `db.open({ apiKey })` ' +
        'с ним — `auth_failed`. Функция входа успевает выдать сессию и тут же гасит её, поэтому число живых сессий ' +
        'в доме не меняется.',
      run: async ({ db, pass, admin, schema }) => {
        const S = `"${schema}"`; // скрыть
        const key = new URL(pass).searchParams.get('letopis_key')!;
        const live = async () => (await admin.unsafe(`select count(*)::int as n from ${S}.secret
          where kind = 'SESSION' and deleted_at is null`))[0].n;
        const before = await live();
        const tries: string[] = [];
        for (let i = 0; i < 3; i++) tries.push(await db.open({ apiKey: key }).then(() => 'вошёл', (e) => e.code));
        return { 'попытки входа': tries, 'живых сессий прибавилось': (await live()) - before };
      },
    },
  ],
});
