/**
 * Клиент квартиры без консьержа (5.0, задача #72; ADR 0001): программа подключается своей строкой подключения (пользователь,
 * которому выдана служебная роль дома) и ключом API жильца или готовой сессией — и работает цепочками в его квартире.
 * Пропуск консьержа, установщик и модуль входа клиенту не нужны: ключ сверяет база (`login_apikey`), квартиру и права —
 * тоже она (`ctx()`, RLS).
 */
import { lerr, checkOptions } from './errors.js';
import { openDb, roomOf, type ConnectOptions, type Db, type TypedDb } from './core.js';
import type { AnyModelLike } from './typed.js';

/** Опции connectRoom(): подключение (как у консьержа, без обхода RLS) и ключ API жильца или токен его сессии. */
export interface RoomConnectOptions extends Omit<ConnectOptions, 'apiKey' | 'allowBypassRls'> {
  /** Ключ API жильца (`lts_…`): его обменивают на сессию, а истёкшую сессию — заново. */
  apiKey?: string;
  /** Токен уже открытой сессии жильца (например, `login_apikey(ключ)` из SQL). Его не продлевают и не гасят. */
  token?: string;
}

const ROOM_OPTIONS = {
  dsn: true, schema: true, apiKey: true, token: true,
  notifyIntervalMs: true, max: true, onQuery: true, slowMs: true, models: true, listen: true,
  cache: true, log: true, logLevel: true, redact: true, logDbDetail: true,
} satisfies Record<keyof RoomConnectOptions, true>;

export function connectRoom<const M extends readonly AnyModelLike[]>(opts: RoomConnectOptions & { models: M }): Promise<TypedDb<M>>;
export function connectRoom(opts: RoomConnectOptions): Promise<Db>;
/**
 * Корень квартиры жильца по строке подключения и ключу API (или токену сессии). Неверный, отозванный или чужой ключ,
 * жилец без прописки — `auth_failed`. `close()` закрывает пул; сессию, открытую по ключу, ещё и гасит.
 */
export async function connectRoom(opts: RoomConnectOptions): Promise<Db> {
  checkOptions('connectRoom', opts, ROOM_OPTIONS);
  const { apiKey, token, ...conn } = opts ?? ({} as RoomConnectOptions);
  if ((apiKey === undefined) === (token === undefined) || [apiKey, token].some((v) => v !== undefined && (typeof v !== 'string' || v === ''))) {
    throw lerr('api.room_key');
  }
  const root = await openDb({ ...conn, ...(apiKey !== undefined ? { apiKey } : {}) }).catch((e: unknown) => {
    // ключ не открыл сессию — тот же отказ, что у входа жильца: по ответу не узнать, есть ли такой ключ
    if ((e as { key?: string } | null)?.key === 'api.token_not_active') throw lerr('api.auth_failed');
    throw e;
  });
  try {
    const room = await roomOf(root, token !== undefined ? { token } : {});
    if (!room || room.who.service) throw lerr('api.auth_failed');
    const S = `"${root.schema.replace(/"/g, '""')}"`;
    let closed = false;
    const close = async () => {
      if (closed) return;
      closed = true;
      // сессию, открытую здесь по ключу, — погасить: токен больше никому не нужен
      if (apiKey !== undefined) await room.db.transaction((tx) => tx.unsafe(`select ${S}.session_logout()`)).catch(() => {});
      await root.close();
    };
    return new Proxy(room.db, {
      get: (t, prop, r) => (prop === 'close' ? close : Reflect.get(t, prop, r)),
    });
  } catch (e) {
    // отказ после входа по ключу (ключ службы, не жилец) — сессию, которую успел открыть вход, тоже погасить
    if (apiKey !== undefined) {
      const S = `"${root.schema.replace(/"/g, '""')}"`;
      await root.transaction((tx) => tx.unsafe(`select ${S}.session_logout()`)).catch(() => {});
    }
    await root.close().catch(() => {});
    throw e;
  }
}
