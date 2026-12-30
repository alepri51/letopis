/**
 * Клиент квартиры без консьержа (5.0, задача #72; ADR 0001): программа подключается своей строкой подключения (пользователь,
 * которому выдана служебная роль дома) и ключом API жильца или готовой сессией — и работает цепочками в его квартире.
 * Пропуск консьержа, установщик и модуль входа клиенту не нужны: ключ сверяет база (`login_apikey`), квартиру и права —
 * тоже она (`ctx()`, RLS).
 */
import { badArg, lerr, checkOptions } from './errors.js';
import { openDb, roomOf, type ConnectOptions, type Db, type TypedDb } from './core.js';
import { ttlGuard, ttlOf } from './auth.js';
import type { AnyModelLike } from './typed.js';
import type { KeyInfo, KeysApi } from './house.js';
import { internalsOf, registerDb } from './internal.js';

/**
 * Ключи жильца у подключения по ключу: список, выпуск и отзыв своих ключей в этой квартире. Выпуск и отзыв база
 * разрешает только после недавнего входа паролем или кодом — у сессии по ключу его нет (acl_denied, sql-access.bind_denied):
 * чужой и свой украденный ключ отзывает служба (db.revokeKey).
 */
export type ClientKeysApi = Pick<KeysApi, 'list' | 'issueApiKey' | 'issueKeySecret' | 'revoke' | 'setEnabled'>;
/** Что есть у корня connectRoom сверх цепочек: квартира, аккаунт жильца и его ключи. */
export interface ClientRoomExtra {
  readonly tenantName: string;
  readonly account: string;
  readonly keys: ClientKeysApi;
}
/** Свойства корня жильца (house.ts, RoomExtra), которых у подключения по ключу нет: отказ api.client_room_only. */
const ABSENT = new Set(['concierge', 'invite', 'invites', 'revokeInvite', 'changeContact', 'changeName', 'deleteTenant', 'leave',
  'deleteAccount', 'closeAll', 'refreshSession']);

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

export function connectRoom<const M extends readonly AnyModelLike[]>(opts: RoomConnectOptions & { models: M }): Promise<TypedDb<M> & ClientRoomExtra>;
export function connectRoom(opts: RoomConnectOptions): Promise<Db & ClientRoomExtra>;
/**
 * Корень квартиры жильца по строке подключения и ключу API (или токену сессии). Неверный, отозванный или чужой ключ,
 * жилец без прописки — `auth_failed`. `close()` закрывает пул; сессию, открытую по ключу, ещё и гасит.
 */
export async function connectRoom(opts: RoomConnectOptions): Promise<Db & ClientRoomExtra> {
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
    const room = await roomOf(root, token !== undefined ? { token } : { checked: true });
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
    const run = (text: string, params: unknown[] = []) => room.db.transaction((tx) => tx.unsafe(text, params as never[]));
    const keys: ClientKeysApi = {
      list: async () => (await run(`select id, kind, ident, enabled, meta, to_jsonb(created_at) #>> '{}' as "createdAt",
        to_jsonb(expires_at) #>> '{}' as "expiresAt" from ${S}.key_list()`)).map((r) => ({ ...r })) as unknown as KeyInfo[],
      issueApiKey: async (a) => {
        const ttl = ttlOf(a?.ttl, 'keys.issueApiKey');
        const [r] = await ttlGuard(run(`select * from ${S}.key_issue_apikey($1, $2::interval)`, [a?.name ?? null, ttl]), a?.ttl, 'keys.issueApiKey');
        return { key: String(r.key), id: String(r.id) };
      },
      issueKeySecret: async (a) => {
        const ttl = ttlOf(a?.ttl, 'keys.issueKeySecret');
        const [r] = await ttlGuard(run(`select * from ${S}.key_issue_keysecret($1, $2::interval)`, [a?.name ?? null, ttl]), a?.ttl, 'keys.issueKeySecret');
        return { key: String(r.key), secret: String(r.secret), id: String(r.id) };
      },
      revoke: async (id, o) => Boolean((await run(`select ${S}.key_revoke($1, $2) as ok`, [id, o?.keepCurrent ?? true]))[0].ok),
      setEnabled: async (id, enabled, o) => {
        if (typeof enabled !== 'boolean') throw badArg('keys.setEnabled(…, enabled)', enabled, 'api.arg_expect_boolean');
        return Boolean((await run(`select ${S}.key_set_enabled($1, $2, $3) as ok`, [id, enabled, o?.keepCurrent ?? true]))[0].ok);
      },
    };
    // как у корня жильца (db.open): квартира, аккаунт и ключи; прочие свойства корня жильца — понятный отказ, а не
    // «свойство транзакции begin()» (проверка 5.0 по сценариям, #85)
    const proxy = new Proxy(room.db, {
      get: (t, prop, r) => {
        if (prop === 'close') return close;
        if (prop === 'tenantName') return room.who.tenantName;
        if (prop === 'account') return room.who.account;
        if (prop === 'keys') return keys;
        if (typeof prop === 'string' && ABSENT.has(prop)) throw lerr('api.client_room_only', { name: prop });
        return Reflect.get(t, prop, r);
      },
    }) as Db & ClientRoomExtra;
    // модули пакета (letopis/mcp) узнают корень жильца по реестру фасадов: обёртку — со свойствами room.db и пометкой
    // жильца (ключ службы отказан выше), иначе createMcpServer отвечал mcp.not_letopis_db
    const info = internalsOf(room.db);
    if (info) registerDb(proxy, { ...info, resident: true });
    return proxy;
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
