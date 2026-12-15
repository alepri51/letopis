/**
 * Хэши секретов входа (токены сессий, ключи API, секреты пар, коды, токены приглашений) — в два шага, как token_hash
 * в 20-context.sql:
 *   H1 = sha256('letopis:secret:' ‖ значение) — его библиотека передаёт в базу вместо значения (`sha256:<hex H1>`):
 *        журнал сервера с параметрами запросов значения не хранит;
 *   H2 = sha256(H1) — его база хранит в secret.material и с ним сверяет.
 * Хранимое H2 на вход не подать: база примет его как H1 и сверит sha256(H2) с H2 — не совпадёт. Поэтому копия базы
 * входа не даёт.
 */
import { createHash } from 'node:crypto';

/** Метка домена первого шага: H1 одного значения в Летописи не совпадает с sha256 того же значения в других системах. */
const DOMAIN = 'letopis:secret:';

/** H1 значения — байты. */
const h1 = (v: string): Buffer => createHash('sha256').update(DOMAIN + v, 'utf8').digest();

/** Значение для параметра запроса: `sha256:<64 hex H1>`. */
export const secretParam = (v: string): string => `sha256:${h1(v).toString('hex')}`;

/** H2 значения в hex — то, что лежит в secret.material (тег сессии в сигнале session:<16 hex> — его начало). */
export const storedHashHex = (v: string): string => createHash('sha256').update(h1(v)).digest('hex');
