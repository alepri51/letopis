// Эталон: сессия ключа API и пары ключ + секрет кончается не позже срока самого ключа.
// Вход: ключ API и пара ключ + секрет Анны со сроком 2 секунды; вход ими с ttl '7 days'; через 3 секунды —
// чтение, продление и новый вход тем же ключом. Отдельно — ключ без срока (365 дней) и его отзыв.
// Ожидаемое: срок сессии ключа не позже срока ключа; после истечения ключа чтение и refreshSession — no_session,
// новый вход — auth_failed; сессия паролем с ttl '7 days' — прежние 168 часов; отзыв ключа сразу гасит его сессию.
// Дата: 27.12.2026. Источник: решение Александра Привалова 27.12.2026 «Да, исправить» (сессия входа по ключу
// кончается не позже ключа) и обещание lib/README.md «Сессия ключа API или пары ключ + секрет — не дольше срока самого ключа».
import type { Room } from 'letopis';
import { example } from '../_shared/example.ts';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hoursLeft = (at: string) => Math.round((new Date(at).getTime() - Date.now()) / 3_600_000);
const outcome = (p: Promise<unknown>, ok: string) => p.then(() => ok, (e) => e.code);

let apiKey: { key: string; id: string };
let pair: { key: string; secret: string; id: string };
let botA: Room;
let botP: Room;

export default example({
  title: 'Сессия ключа кончается вместе с ключом',
  summary:
    'Ключ API и пара ключ + секрет выдаются на срок (ttl при выдаче). Сессия, открытая таким ключом, гаснет не позже ' +
    'самого ключа, даже если при входе попросили больший ttl, и refreshSession не продлит её за срок ключа. Ключ ' +
    'истёк — открытый корень отвечает no_session, новый вход этим ключом — auth_failed. Отзыв ключа гасит его сессии сразу.',
  tables: ['secret'],
  covers: [
    'keys.issueApiKey', 'keys.issueKeySecret', 'house.open', 'db.refreshSession', 'keys.revoke', 'error.no_session',
    'error.auth_failed', 'nuance.key-session-ends-with-key', 'nuance.revoked-session-empty',
  ],
  steps: [
    {
      title: 'Ключ на 2 секунды, вход на 7 дней: сессия — не дольше ключа',
      text:
        'Анна выдаёт ключ API и пару ключ + секрет на 2 секунды (`ttl: 2`) и входит ими, прося сессию на 7 дней ' +
        '(`ttl: \'7 days\'`). Срок сессии (`expires_at` строки `SESSION` в `secret`) — не позже срока ключа, а ' +
        '`refreshSession({ ttl: \'7 days\' })` дальше ключа его не двигает. Вход паролем с тем же `ttl` получает, как и ' +
        'прежде, полные 7 дней (168 часов).',
      run: async ({ db, me, annaKey, admin, schema }) => {
        apiKey = await me.keys.issueApiKey({ name: 'на минуту', ttl: 2 });
        pair = await me.keys.issueKeySecret({ name: 'касса на минуту', ttl: 2 });
        botA = await db.open({ apiKey: apiKey.key, ttl: '7 days' });
        botP = await db.open({ key: pair.key, secret: pair.secret, ttl: '7 days' });
        const notLater = async (cred: string) => {
          const [r] = await admin.unsafe(
            `select bool_and(s.expires_at <= k.expires_at) as ok from "${schema}".secret s
               join "${schema}".secret k on k.id = (s.meta->>'cred')::uuid
              where s.kind = 'SESSION' and s.deleted_at is null and s.meta->>'cred' = $1`, [cred]);
          return r.ok;
        };
        // сроки — сразу после входа, до продления: прежний refreshSession сам подрезал срок до ключа
        const sessionA = await notLater(apiKey.id);
        const sessionP = await notLater(pair.id);
        const refreshedA = await botA.refreshSession({ ttl: '7 days' });
        const [keyA] = await admin.unsafe(`select expires_at from "${schema}".secret where id = $1`, [apiKey.id]);
        const byPassword = await db.open({ ...annaKey, ttl: '7 days' });
        return {
          'сессия ключа API не дольше ключа': sessionA,
          'сессия пары не дольше ключа': sessionP,
          'refreshSession 7 дней — не дальше ключа': new Date(refreshedA).getTime() <= new Date(keyA.expires_at).getTime(),
          'вход паролем на 7 дней, часов': hoursLeft(await byPassword.refreshSession()),
        };
      },
    },
    {
      title: 'Ключ истёк: сессия погасла, продлить и войти снова нельзя',
      text:
        'Через 3 секунды оба ключа истекли. Корень, открытый ключом, на чтение отвечает `no_session` — сессия погасла ' +
        'вместе с ключом. `refreshSession()` — тоже `no_session`: продлить нечего. Новый вход тем же ключом — ' +
        '`auth_failed`.',
      run: async ({ db }) => {
        await wait(3_000);
        return {
          'чтение: сессия ключа API': await botA.member().rows().then((r) => r.length, (e) => e.code),
          'чтение: сессия пары': await botP.member().rows().then((r) => r.length, (e) => e.code),
          'продлить: сессия ключа API': await outcome(botA.refreshSession(), 'продлена'),
          'продлить: сессия пары': await outcome(botP.refreshSession(), 'продлена'),
          'новый вход ключом API': await outcome(db.open({ apiKey: apiKey.key }), 'вошёл'),
          'новый вход парой': await outcome(db.open({ key: pair.key, secret: pair.secret }), 'вошёл'),
        };
      },
    },
    {
      title: 'Ключ без срока в запросе и отзыв',
      text:
        'Ключ, выданный без `ttl`, живёт 365 дней — сессия им получает обычные 7 дней (168 часов). ' +
        '`keys.revoke(id)` гасит сессии ключа сразу: корень отвечает `no_session`, новый вход — `auth_failed`.',
      run: async ({ db, me }) => {
        const k = await me.keys.issueApiKey({ name: 'склад' });
        const bot = await db.open({ apiKey: k.key });
        const hours = hoursLeft(await bot.refreshSession());
        await me.keys.revoke(k.id);
        return {
          'сессия ключа на 365 дней, часов': hours,
          'чтение после отзыва': await bot.member().rows().then((r) => r.length, (e) => e.code),
          'вход отозванным ключом': await outcome(db.open({ apiKey: k.key }), 'вошёл'),
        };
      },
    },
  ],
});
