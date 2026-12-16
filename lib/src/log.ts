/**
 * Логирование letopis: события всех операций библиотеки в логгер приложения.
 *
 * Опции `connect(pass, { log, logLevel, redact })` и `setup(…, { log, logLevel, redact })`:
 * - `log` — функция `(событие) => void` или объект с методами `debug`, `info`, `warn`, `error` (pino, console): вызов
 *   `logger[уровень](событие, событие.event)`; метода уровня нет — `logger.log`, иначе событие пропускается;
 * - `logLevel` — порог: `'debug' | 'info' | 'warn' | 'error' | 'off'`, по умолчанию `'info'` (или уровень из
 *   `LETOPIS_LOG`). Событие ниже порога не собирается: проверка уровня — до построения объекта и текста цепочки;
 * - `redact` — ещё имена полей (без учёта регистра), значения которых маскируются.
 * Без `log` и при заданной `LETOPIS_LOG=<уровень>` события идут JSON-строками в stderr. Без того и другого слой выключен
 * (NOLOG): обёртки сразу отдают исходный вызов.
 *
 * Секреты маскируются всегда: поля с паролями, токенами, ключами, секретами и кредами (SECRET_KEY), пароль и ключ
 * консьержа (`letopis_key`, `letopis_bypass`) в строке подключения и пропуске, пароль в тексте SQL (`password '…'`), ключи
 * `lts_…` целиком в любом тексте; значения параметров SQL не пишутся вовсе — только их число. Ошибка
 * PostgreSQL (сама или причиной ошибки letopis) в событии — только SQLSTATE и имена объектов схемы: её текст, DETAIL,
 * WHERE, HINT и внутренний запрос могут нести значения и не пишутся; у ошибки letopis параметры value и text — '***',
 * поле data строк в подробностях (предпросмотр удаления, снимки restore) — '***'. Событие error штатного отказа (exists,
 * conflict, target_not_found, …; errorLevel) — уровня warn. В me.begin() события записи несут tx, а tx.commit транзакции
 * с записью — уровня info (detail.writes): фиксацию доказывает он, а не событие write. Исключение
 * в логгере не ломает операцию: событие пропускается, в stderr один раз на процесс — log.logger_failed.
 *
 * Каталог событий (имя, уровень, описание) — lib/src/messages/log.ts (LOG_EVENTS).
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { LetopisError, lerr, lmsg, setEnvWarnSink, type MsgKey } from './errors.js';
import { LOG_EVENTS, type LogEventLevel, type LogEventName } from './messages/index.js';
import type { LogEvent, LogFn, LogLevel, LogOptions, Logger } from './types.js';

export type { LogEventLevel, LogEventName } from './messages/index.js';

export type { LogEvent, LogFn, LogLevel, LogObject, LogOptions, Logger } from './types.js';

/** Поля события, которые задаёт место вызова. */
export type LogFields = Partial<Omit<LogEvent, 'ts' | 'event' | 'level'>> & { level?: LogEventLevel };

const RANK: Readonly<Record<LogEventLevel, number>> = { debug: 10, info: 20, warn: 30, error: 40 };
const LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error', 'off'];

/**
 * Имена полей с секретами: маскируются в любом месте detail всегда. Имя делится на слова (camelCase, snake_case,
 * kebab-case, точки, цифры): секрет — слово из SECRET_WORDS (password, newPassword, refresh_token, clientSecret …), пара
 * слов api/service + key (apiKey, api_key, serviceKey) или имя целиком из SECRET_EXACT. Слово, где «pass» — часть другого
 * слова (bypass, passage, passport, compass, isPassive), секретом не считается.
 */
const SECRET_WORDS = new Set(['password', 'passwords', 'passwd', 'passphrase', 'pwd', 'pass', 'secret', 'secrets', 'token', 'tokens',
  'apikey', 'apikeys', 'servicekey', 'authorization', 'cookie', 'cookies', 'credential', 'credentials', 'totp', 'otp']);
const SECRET_EXACT = new Set(['hash', 'material']);
const SECRET_PAIR = new Set(['api', 'service']);
const SECRET_STEM = /passw|passphrase|pwd|secret|token|api[-_]?keys?|service[-_]?keys?|credential|cookie|authorization/i;
const SECRET_KEY = {
  test(key: string): boolean {
    if (SECRET_EXACT.has(key.toLowerCase())) return true;
    // корни секретов подстрокой — и в склеенных именах (dbpassword, apitoken, x-api-key); голое «pass» сюда не входит,
    // поэтому bypass, passport, compass секретами не считаются
    if (SECRET_STEM.test(key)) return true;
    const words = key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/);
    return words.some((w, i) => SECRET_WORDS.has(w) || ((w === 'key' || w === 'keys') && i > 0 && SECRET_PAIR.has(words[i - 1]!)));
  },
};
/**
 * Учётные данные в строке подключения: схема://пользователь:пароль@хост — всё до последней `@` в части хоста
 * (пароль может содержать `@`, `:` и `/`).
 */
const DSN_USERINFO = /([a-z][a-z0-9+.-]*:\/\/)[^\s'"]*@(?=[^@\s'"]*(?:[\s'"]|$))/gi;
/**
 * Секрет параметром: `?password=…`, `&pass=…`, `password=…` в строке libpq; ключ консьержа и признак обхода в пропуске —
 * `letopis_key=…`, `letopis_bypass=…`.
 */
const KV_PASSWORD = /(\b(?:password|pass|passwd|pwd|sslpassword|letopis_key|letopis_bypass)\s*=\s*)(?:'(?:[^'\\]|\\.)*'|[^\s&;]+)/gi;
/** Пароль в тексте SQL: `password '…'`, `password E'…'`, `password $$…$$` / `$tag$…$tag$` (create/alter role). */
const SQL_PASSWORD = /(\bpassword\s+)(?:[eE]?'(?:[^'\\]|\\.|'')*'|(\$[A-Za-z_0-9]*\$)[\s\S]*?\2)/gi;
/** Ключ целиком (консьержа — 64, жильца — 48 шестнадцатеричных знаков после lts_); префикс из keys.list (8 знаков) — нет. */
const BARE_KEY = /\blts_[0-9a-f]{16,}/gi;

/** Строка без секретов: учётные данные и ключ консьержа в строке подключения, пароль параметром и в тексте SQL, ключи. */
export function maskText(s: string): string {
  if (!s.includes('://') && !/pass|pwd|letopis_|lts_/i.test(s)) return s;
  return s.replace(DSN_USERINFO, '$1***@').replace(KV_PASSWORD, '$1***').replace(SQL_PASSWORD, "$1'***'").replace(BARE_KEY, 'lts_***');
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}…(+${s.length - n})` : s);
const round = (ms: number): number => Math.round(ms * 10) / 10;

type Sink = (level: LogEventLevel, ev: LogEvent) => void;

/** Кто действует: квартира и аккаунт фасада — считаются в момент события. */
export interface LogBound {
  who?: () => { tenant?: string | null; account?: string | null };
  tx?: string;
  /** Счётчик операций записи явной транзакции (me.begin()): по нему уровень tx.commit — info, если запись была. */
  writes?: { n: number };
  /** Контекст приложения из me.with(ctx): поле ctx событий. */
  ctx?: Readonly<Record<string, unknown>>;
}

/** Настройки логгера подключения, общие для производных: порог медленной операции и DETAIL/HINT ошибок базы. */
export interface LogTuning {
  /** Порог медленной операции, мс (connect({ slowMs })): операция корня дольше — warning api.slow_op. */
  slowMs?: number;
  /** logDbDetail: DETAIL и HINT ошибки PostgreSQL — полем db события error при пороге debug. */
  dbDetail?: boolean;
}

/**
 * События операций, которые пишут (или могут писать — me.sql): в явной транзакции каждое увеличивает счётчик writes,
 * и её tx.commit идёт уровнем info с detail.writes.
 */
const WRITE_EVENTS: ReadonlySet<string> = new Set(['write', 'delete', 'restore', 'raw', 'load', 'acl.change', 'auth.credential',
  'auth.revoke', 'auth.logout', 'auth.invite', 'member.leave', 'account.delete', 'tenant.create', 'tenant.delete']);

/** Ошибки, уже записанные событием error: одна ошибка — одно событие, сколько бы обёрток её ни пробрасывали. */
const logged = new WeakSet<object>();
let loggerFailed = false;

function loggerFailure(e: unknown, event: string): void {
  if (loggerFailed) return;
  loggerFailed = true;
  try {
    // текст — маскированный, как у прочих событий: сбой приёмника мог унести в сообщение секрет
    process.stderr.write(`letopis: ${lmsg('log.logger_failed', { event, message: safeErrorText(e) })}\n`);
  } catch {
    // stderr недоступен — молчим: операцию это не прерывает
  }
}

/**
 * Ошибка PostgreSQL (PostgresError postgres.js, DatabaseError PGlite): пятизначный SQLSTATE и поле severity сервера.
 * Её текст (message), DETAIL, WHERE, HINT, внутренний запрос и позиция могут нести значения параметров и данных
 * («invalid input syntax for type uuid: "…"», «Key (email)=(…) already exists»), поэтому в событие они не идут никогда.
 */
function pgOf(x: unknown): Record<string, unknown> | undefined {
  if (x === null || typeof x !== 'object') return undefined;
  const o = x as Record<string, unknown>;
  if (typeof o.code !== 'string' || !/^[0-9A-Z]{5}$/.test(o.code)) return undefined;
  return o.name === 'PostgresError' || typeof o.severity === 'string' || typeof o.severity_local === 'string' ? o : undefined;
}

/** Из ошибки PostgreSQL — только SQLSTATE и имена объектов схемы (ограничение, таблица, колонка, схема, тип, функция сервера). */
function pgNames(o: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = { sqlstate: o.code as string };
  const pick = (to: string, ...from: string[]) => {
    for (const f of from) {
      const v = o[f];
      if (typeof v === 'string' && v !== '') {
        out[to] = v;
        return;
      }
    }
  };
  pick('constraint', 'constraint_name', 'constraint');
  pick('table', 'table_name', 'table');
  pick('column', 'column_name', 'column');
  pick('schema', 'schema_name', 'schema');
  pick('datatype', 'data_type_name', 'dataType');
  pick('routine', 'routine');
  return out;
}

/**
 * Текст ошибки для предупреждения или события: у ошибки PostgreSQL — только «PostgreSQL <SQLSTATE>» (без её текста),
 * у прочих — текст без паролей.
 */
export function safeErrorText(e: unknown): string {
  const pg = pgOf(e);
  if (pg) return `PostgreSQL ${pg.code as string}`;
  return maskText(e instanceof Error ? e.message : String(e));
}

/** Причина ошибки для события: имя, текст, код — без стека и параметров запроса; у ошибки PostgreSQL — без её текста. */
function causeOf(c: unknown): LogEvent['cause'] | undefined {
  if (c === undefined || c === null) return undefined;
  const pg = pgOf(c);
  if (pg) {
    // code — SQLSTATE; рядом имена объектов схемы (constraint, table, column, …), но не текст базы
    const { sqlstate, ...names } = pgNames(pg);
    const out: NonNullable<LogEvent['cause']> = { name: typeof pg.name === 'string' ? pg.name : 'PostgresError', message: lmsg('log.db_error', { sqlstate }), code: sqlstate };
    return Object.assign(out, names);
  }
  if (c instanceof Error) {
    const code = (c as { code?: unknown }).code;
    return { name: c.name, message: maskText(c.message), ...(typeof code === 'string' ? { code } : {}) };
  }
  return { message: maskText(String(c)) };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Параметры текста ошибки, которые несут значение аргумента или текст PostgreSQL: в событии — '***'. */
const VALUE_PARAMS = ['value', 'text'] as const;

/** Текст ошибки letopis для события: параметры-значения (VALUE_PARAMS) — '***', прочее — как в ошибке. */
function safeMessage(e: LetopisError): string {
  const p = e.params;
  if (!e.key || !p || !VALUE_PARAMS.some((k) => Object.hasOwn(p, k))) return e.message;
  const masked: Record<string, unknown> = { ...p };
  for (const k of VALUE_PARAMS) if (Object.hasOwn(masked, k)) masked[k] = '***';
  // префикс «letopis: <код>: » — из самой ошибки: заменяется только текст записи каталога
  const orig = lmsg(e.key as MsgKey, p);
  const safe = lmsg(e.key as MsgKey, masked);
  return e.message.endsWith(orig) ? e.message.slice(0, e.message.length - orig.length) + safe : safe;
}

/**
 * Подробности ошибки для события: у строк (предпросмотр удаления, снимки restore, строки отказа) поле `data` — '***': в событии
 * error — id, класс, версия, действие, но не значения полей.
 */
function stripData(v: unknown, depth = 0): unknown {
  if (depth > 6 || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x) => stripData(x, depth + 1));
  if (v instanceof Date || v instanceof Error || ArrayBuffer.isView(v)) return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) out[k] = k === 'data' && x !== null && typeof x === 'object' ? '***' : stripData(x, depth + 1);
  return out;
}

/**
 * Коды штатных отказов: исход, который приложение ожидает и показывает пользователю (повтор по ключу, устаревшее
 * предпросмотр, чужой или удалённый объект, нет прав или сессии). Их событие error — уровня warn; invalid_data — только с
 * нарушениями данных (ValidationError, err.issues), а не неверная опция вызова.
 */
const EXPECTED_CODES: ReadonlySet<string> = new Set([
  'exists', 'conflict', 'target_not_found', 'not_deleted', 'delete_restricted', 'acl_denied', 'tenant_denied',
  'no_session', 'duplicate', 'deleted', 'confirmation_required', 'auth_failed', 'last_owner',
]);

/** Уровень события error: warn — штатный отказ (EXPECTED_CODES, нарушения данных), иначе error. */
export function errorLevel(e: unknown): LogEventLevel {
  if (!(e instanceof LetopisError)) return 'error';
  if (EXPECTED_CODES.has(e.code)) return 'warn';
  return e.code === 'invalid_data' && Array.isArray((e as { issues?: unknown }).issues) ? 'warn' : 'error';
}

/**
 * Поля события error по ошибке: код, ключ каталога, текст, подробности, причина. Ошибка PostgreSQL (сама или причиной)
 * — только SQLSTATE и имена объектов схемы: её текст, DETAIL, WHERE и HINT в событие не идут.
 */
export function errorFields(e: unknown): LogFields {
  if (e instanceof LetopisError) {
    return {
      code: e.code, ...(e.key ? { key: e.key } : {}), msg: safeMessage(e),
      // detail не объектом при причине из PostgreSQL — сырой DETAIL базы (не JSON): в событие не идёт
      ...(e.detail !== undefined && (isObj(e.detail) || !pgOf(e.cause))
        ? { detail: isObj(e.detail) ? stripData(e.detail) as Record<string, unknown> : { value: stripData(e.detail) } } : {}),
      ...(e.cause !== undefined ? { cause: causeOf(e.cause) } : {}),
    };
  }
  const pg = pgOf(e);
  if (pg) {
    const names = pgNames(pg);
    const cause = (e as { cause?: unknown }).cause;
    return {
      code: names.sqlstate, msg: lmsg('log.db_error', { sqlstate: names.sqlstate }),
      detail: { name: typeof pg.name === 'string' ? pg.name : 'PostgresError', ...names },
      ...(cause !== undefined ? { cause: causeOf(cause) } : {}),
    };
  }
  if (e instanceof Error) {
    const code = (e as { code?: unknown }).code;
    return {
      ...(typeof code === 'string' ? { code } : {}), msg: e.message, detail: { name: e.name },
      ...(e.cause !== undefined ? { cause: causeOf(e.cause) } : {}),
    };
  }
  return { msg: String(e) };
}

/**
 * Логгер подключения: приёмник, порог, имена полей для маскировки и привязка (кто действует, метка транзакции).
 * Производные фасады (корни квартир, me.begin(), батч) получают child() — тот же приёмник и порог.
 */
export class Log {
  constructor(private readonly sink: Sink | null, private readonly min: number, private readonly redactKeys: ReadonlySet<string>,
    private readonly bound: LogBound = {}, private readonly tuning: LogTuning = {}) {}

  /** Порог медленной операции, мс (undefined — не задан). */
  get slowMs(): number | undefined {
    return this.tuning.slowMs;
  }

  /** Контекст приложения из me.with(ctx) (undefined — без контекста). */
  get ctx(): Readonly<Record<string, unknown>> | undefined {
    return this.bound.ctx;
  }

  /** Хоть одно событие может уйти (есть приёмник и порог не off). */
  get enabled(): boolean {
    return this.sink !== null && this.min <= RANK.error;
  }

  /** Логгер задан (log или LETOPIS_LOG): предупреждения идут в него, а не в console.warn. */
  get active(): boolean {
    return this.sink !== null;
  }

  /** Метка транзакции привязки. */
  get tx(): string | undefined {
    return this.bound.tx;
  }

  /** Операций записи в явной транзакции привязки (undefined — привязки к me.begin() нет). */
  get writes(): number | undefined {
    return this.bound.writes?.n;
  }

  /** Учесть удавшуюся операцию в счётчике записи транзакции — до проверки порога, событие может и не уйти. */
  mark(event: string): void {
    if (this.bound.writes && WRITE_EVENTS.has(event)) this.bound.writes.n++;
  }

  /** Уровень проходит порог. */
  level(l: LogEventLevel): boolean {
    return this.sink !== null && RANK[l] >= this.min;
  }

  /** Событие (его уровень по каталогу) проходит порог — проверка до сборки полей. */
  wants(event: LogEventName): boolean {
    return this.level(LOG_EVENTS[event].level);
  }

  child(b: LogBound): Log {
    return this.sink === null ? this : new Log(this.sink, this.min, this.redactKeys, { ...this.bound, ...b }, this.tuning);
  }

  /** Событие: уровень — из каталога (или fields.level); ниже порога — ничего. */
  emit(event: LogEventName, f: LogFields = {}): void {
    const level = f.level ?? LOG_EVENTS[event].level;
    if (!this.level(level)) return;
    let ev: LogEvent;
    try {
      ev = this.build(level, event, f);
    } catch {
      return;
    }
    try {
      this.sink!(level, ev);
    } catch (e) {
      loggerFailure(e, event);
    }
  }

  /**
   * Событие error по ошибке; одна ошибка — одно событие. Уровень — errorLevel: штатный отказ (exists, conflict,
   * target_not_found, нарушения данных и т. п.) — warn, прочее — error.
   */
  error(e: unknown, f: LogFields = {}): void {
    const level = errorLevel(e);
    if (!this.level(level)) return;
    if (e !== null && typeof e === 'object') {
      if (logged.has(e)) return;
      logged.add(e);
    }
    this.emit('error', { ...f, ...errorFields(e), ...this.dbOf(e), level });
  }

  /**
   * DETAIL и HINT ошибки PostgreSQL (сама или причиной) — только с logDbDetail и порогом debug: в DETAIL бывают значения
   * данных. Текст маскируется (пароли, ключи, строки подключения) и обрезается.
   */
  private dbOf(e: unknown): { db?: { detail?: string; hint?: string } } {
    if (!this.tuning.dbDetail || !this.level('debug')) return {};
    const pg = pgOf(e) ?? (e !== null && typeof e === 'object' ? pgOf((e as { cause?: unknown }).cause) : undefined);
    if (!pg) return {};
    const text = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? clip(maskText(v), 1000) : undefined);
    const detail = text(pg.detail), hint = text(pg.hint);
    return detail || hint ? { db: { ...(detail ? { detail } : {}), ...(hint ? { hint } : {}) } } : {};
  }

  /** Предупреждение: событие warning (ключ каталога и текст). */
  warning(key: string | undefined, msg: string, detail?: Record<string, unknown>): void {
    this.emit('warning', { ...(key ? { key } : {}), msg, ...(detail ? { detail } : {}) });
  }

  /** Имя поля — секрет: всегда или по redact. */
  secret(key: string): boolean {
    return SECRET_KEY.test(key) || this.redactKeys.has(key.toLowerCase());
  }

  /** Значение для события: секреты — '***', строки без паролей, массивы и вложенность ограничены. */
  clean(v: unknown, depth = 0, key?: string): unknown {
    if (key !== undefined && v !== undefined && v !== null && v !== false && this.secret(key)) return '***';
    if (typeof v === 'string') return clip(maskText(v), 1000);
    if (typeof v === 'bigint') return String(v);
    if (typeof v === 'function' || typeof v === 'symbol') return undefined;
    if (v === null || typeof v !== 'object') return v;
    if (depth >= 6) return '…';
    if (v instanceof Date) return v.toISOString();
    if (ArrayBuffer.isView(v)) return `[${v.byteLength} bytes]`;
    if (v instanceof Error) return causeOf(v);
    if (Array.isArray(v)) {
      const out = v.slice(0, 50).map((x) => this.clean(x, depth + 1));
      if (v.length > 50) out.push(`…+${v.length - 50}`);
      return out;
    }
    const out: Record<string, unknown> = {};
    let n = 0;
    for (const [k, x] of Object.entries(v)) {
      if (++n > 100) {
        out['…'] = `+${Object.keys(v).length - 100}`;
        break;
      }
      const c = this.clean(x, depth + 1, k);
      if (c !== undefined) out[k] = c;
    }
    return out;
  }

  private build(level: LogEventLevel, event: string, f: LogFields): LogEvent {
    let who: { tenant?: string | null; account?: string | null } | undefined;
    try {
      who = this.bound.who?.();
    } catch {
      who = undefined;
    }
    const ev: Record<string, unknown> = { ts: new Date().toISOString(), level, event };
    const put = (k: string, v: unknown) => {
      if (v !== undefined && v !== null && v !== '') ev[k] = v;
    };
    put('op', f.op);
    put('ms', f.ms === undefined ? undefined : round(f.ms));
    put('tenant', f.tenant ?? who?.tenant);
    put('account', f.account ?? who?.account);
    put('tx', f.tx ?? this.bound.tx);
    if (this.bound.ctx) put('ctx', this.clean(this.bound.ctx));
    put('chain', f.chain === undefined ? undefined : clip(maskText(f.chain), 2000));
    put('rows', f.rows);
    put('code', f.code);
    put('key', f.key);
    put('msg', f.msg === undefined ? undefined : clip(maskText(f.msg), 2000));
    if (f.detail !== undefined) put('detail', this.clean(f.detail));
    put('cause', f.cause);
    put('db', f.db);
    return ev as unknown as LogEvent;
  }
}

/** Логирование выключено: ни приёмника, ни событий. */
export const NOLOG = new Log(null, Infinity, new Set());

/** JSON-строка события: bigint — строкой. */
const json = (ev: LogEvent): string => JSON.stringify(ev, (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v));

/** Логгер-функция: события JSON-строками в stderr (LETOPIS_LOG, флаг CLI --log). */
export const stderrLog: LogFn = (ev) => {
  process.stderr.write(`${json(ev)}\n`);
};

function sinkOf(logger: Logger): Sink {
  if (typeof logger === 'function') {
    return (_l, ev) => {
      const r = logger(ev) as { then?: unknown } | undefined;
      // асинхронный логгер: отказ промиса — не необработанное отклонение
      if (r && typeof r.then === 'function') (r as Promise<unknown>).then(undefined, (e: unknown) => loggerFailure(e, ev.event));
    };
  }
  return (level, ev) => {
    const m = logger[level] ?? logger.log;
    if (typeof m !== 'function') return;
    const r = m.call(logger, ev, ev.event) as { then?: unknown } | undefined;
    if (r && typeof r.then === 'function') (r as Promise<unknown>).then(undefined, (e: unknown) => loggerFailure(e, ev.event));
  };
}

/**
 * Уровень из LETOPIS_LOG: `debug|info|warn|error`; `1`, `true`, `yes`, `on` и прочее непустое — `info`; не задана, пусто,
 * `0`, `false`, `no`, `off` — логирования по переменной нет.
 */
export function envLevel(v: string | undefined = process.env.LETOPIS_LOG): LogEventLevel | undefined {
  const s = (v ?? '').trim().toLowerCase();
  if (!s || s === '0' || s === 'false' || s === 'no' || s === 'off') return undefined;
  return s in RANK ? (s as LogEventLevel) : 'info';
}

const shown = (v: unknown): string => (typeof v === 'string' ? `'${v}'` : typeof v === 'number' || typeof v === 'boolean' || v == null ? String(v) : typeof v);

/**
 * Логгер по опциям: log (или stderr по LETOPIS_LOG), порог logLevel (или из LETOPIS_LOG, иначе 'info'), redact. Неверные
 * опции — invalid_data (log.bad_level, log.bad_logger, log.bad_redact) до подключения.
 */
export function makeLog(o: LogOptions = {}, tuning: Omit<LogTuning, 'dbDetail'> = {}): Log {
  const { log: logger, logLevel, redact, logDbDetail } = o;
  if (logLevel !== undefined && !LEVELS.includes(logLevel)) throw lerr('log.bad_level', { value: shown(logLevel) });
  if (logger !== undefined && typeof logger !== 'function' && (logger === null || typeof logger !== 'object')) throw lerr('log.bad_logger');
  if (redact !== undefined && (!Array.isArray(redact) || redact.some((x) => typeof x !== 'string'))) throw lerr('log.bad_redact');
  if (logDbDetail !== undefined && typeof logDbDetail !== 'boolean') throw lerr('log.bad_db_detail', { value: shown(logDbDetail) });
  const env = envLevel();
  const sink = logger !== undefined ? sinkOf(logger) : env !== undefined ? sinkOf(stderrLog) : null;
  if (!sink) return NOLOG;
  const level = logLevel ?? env ?? 'info';
  const slowMs = typeof tuning.slowMs === 'number' && Number.isFinite(tuning.slowMs) ? tuning.slowMs : undefined;
  return new Log(sink, level === 'off' ? Infinity : RANK[level], new Set((redact ?? []).map((k) => k.toLowerCase())), {},
    { ...(slowMs !== undefined ? { slowMs } : {}), ...(logDbDetail ? { dbDetail: true } : {}) });
}

let envCache: { v: string | undefined; log: Log } | null = null;
/** Логгер по одной LETOPIS_LOG — для мест без подключения (предупреждения, createTenant). */
export function envLog(): Log {
  const v = process.env.LETOPIS_LOG;
  if (!envCache || envCache.v !== v) envCache = { v, log: makeLog({}) };
  return envCache.log;
}

// предупреждения без подключения (lwarn без log) — в логгер LETOPIS_LOG, если он задан
setEnvWarnSink(envLog);

let txSeq = 0;
/** Метка транзакции: b — me.begin(), t — me.transaction(); номер в процессе. */
export const nextTx = (kind: 'b' | 't'): string => `${kind}${(++txSeq).toString(36)}`;

/** Строка подключения (и пропуск) без пароля, ключа консьержа (letopis_key) и признака обхода (letopis_bypass). */
export const maskDsn = (dsn: string | undefined): string | undefined => {
  if (dsn === undefined) return undefined;
  // В журнал — только схема, хост, порт и база: без пользователя, пароля и параметров строки (letopis_key, letopis_bypass
  // и прочих); строка не разбирается — маскированный текст (maskText прячет и letopis_key=…, и letopis_bypass=…).
  try {
    const u = new URL(dsn);
    return `${u.protocol}//${u.host}${u.pathname}`;
  } catch {
    return maskText(dsn);
  }
};

/** Контекст me.with(ctx) текущей операции: события sql исполнителя (общего для подключения) берут его отсюда. */
const ctxStore = new AsyncLocalStorage<Readonly<Record<string, unknown>>>();

/** fn в контексте логгера фасада (если он есть): запросы SQL внутри получают ctx в событиях sql. */
export function withCtx<T>(log: Log, fn: () => T): T {
  const c = log.ctx;
  return c ? ctxStore.run(c, fn) : fn();
}

/** Предупреждение api.slow_op, если операция op шла дольше порога slowMs логгера. */
export function slowOp(log: Log, op: string | undefined, ms: number): void {
  const slow = log.slowMs;
  if (slow === undefined || op === undefined || !(ms > slow)) return;
  try {
    log.emit('warning', { op, ms, key: 'api.slow_op', msg: `letopis: ${lmsg('api.slow_op', { op, ms: ms.toFixed(0) })}` });
  } catch {
    // предупреждение не собралось — операция всё равно удалась
  }
}

/**
 * Операция с событием: время, событие успеха (done может дополнить поля, сменить событие или вернуть null — без
 * события) и error при отказе. Выключенный логгер — сам вызов без обёртки.
 */
export async function traced<T>(log: Log, event: LogEventName | null, f: LogFields, fn: () => Promise<T>,
  done?: (r: T) => (LogFields & { event?: LogEventName }) | null | undefined): Promise<T> {
  if (!log.enabled) return fn();
  const t0 = performance.now();
  let r: T;
  try {
    r = await withCtx(log, fn);
  } catch (e) {
    log.error(e, { ...f, ms: performance.now() - t0 });
    throw e;
  }
  slowOp(log, f.op, performance.now() - t0);
  if (event || done) {
    try {
      const extra = done ? done(r) : undefined;
      if (extra !== null) {
        const { event: ev2, ...rest } = extra ?? ({} as LogFields & { event?: LogEventName });
        const name = ev2 ?? event;
        if (name) log.mark(name);
        if (name && log.wants(name)) log.emit(name, { ...f, ms: performance.now() - t0, ...rest });
      }
    } catch {
      // событие не собралось — операция всё равно удалась
    }
  }
  return r;
}

/** Синхронный вызов: ошибка — событие error и проброс (шаги и модификаторы цепочки, Proxy фасада). */
export function guarded<T>(log: Log, f: LogFields | (() => LogFields), fn: () => T): T {
  if (!log.enabled) return fn();
  try {
    return fn();
  } catch (e) {
    log.error(e, typeof f === 'function' ? f() : f);
    throw e;
  }
}

/** Что записать о вызове метода API: событие и поля; null — без события (ошибка пишется всё равно). */
export type CallSpec = (args: unknown[], result: unknown, before: unknown) => (LogFields & { event: LogEventName }) | null;

/**
 * Обёртка API-объекта (me.acl): каждый метод — время, событие по spec и error при отказе. pre — снимок до вызова
 * (spec получает его третьим аргументом). Выключенный логгер — тот же объект.
 */
export function instrument<T extends object>(api: T, log: Log, area: string, specs: Readonly<Record<string, CallSpec>>,
  pre: Readonly<Record<string, () => unknown>> = {}): T {
  if (!log.enabled) return api;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(api)) {
    const v = (api as Record<string, unknown>)[k];
    if (typeof v !== 'function') {
      out[k] = v;
      continue;
    }
    const spec = specs[k];
    const op = `${area}.${k}`;
    out[k] = async (...args: unknown[]) => {
      let before: unknown;
      try {
        before = pre[k]?.();
      } catch {
        before = undefined;
      }
      const t0 = performance.now();
      let r: unknown;
      try {
        r = await (v as (...a: unknown[]) => unknown).apply(api, args);
      } catch (e) {
        log.error(e, { op, ms: performance.now() - t0 });
        throw e;
      }
      if (spec) {
        try {
          const s = spec(args, r, before);
          if (s) {
            const { event, ...rest } = s;
            log.mark(event);
            if (log.wants(event)) log.emit(event, { op, ms: performance.now() - t0, ...rest });
          }
        } catch {
          // событие не собралось — вызов всё равно удался
        }
      }
      return r;
    };
  }
  return out as T;
}

// ---------------------------------------------------------------------------
// SQL: событие sql на каждый запрос (уровень debug)
// ---------------------------------------------------------------------------

/** Текст запроса для события: одной строкой, без паролей, не длиннее 2000 символов. */
export function sqlText(text: string): string {
  return clip(maskText(text.replace(/\s+/g, ' ').trim()), 2000);
}

/** Строк в ответе postgres.js (массив с count или число затронутых). */
function rowsOf(x: unknown): number | undefined {
  if (Array.isArray(x)) {
    const c = (x as { count?: unknown }).count;
    return typeof c === 'number' ? Math.max(c, x.length) : x.length;
  }
  return undefined;
}

/** Запрос postgres.js: событие sql по его завершении (время от постановки), без значений параметров. */
function watchQuery(log: Log, q: unknown, text: string, params: number): void {
  const t0 = performance.now();
  const ctx = ctxStore.getStore();
  const sink = ctx ? log.child({ ctx }) : log;
  const query = q as { resolve?: (x: unknown) => unknown; reject?: (e: unknown) => unknown } | null;
  const send = (rows: number | undefined, sqlstate?: unknown) => sink.emit('sql', {
    ms: performance.now() - t0, ...(rows !== undefined ? { rows } : {}),
    detail: { text: sqlText(text), params, ...(typeof sqlstate === 'string' ? { sqlstate } : {}) },
  });
  if (!query || typeof query.resolve !== 'function' || typeof query.reject !== 'function') {
    send(undefined);
    return;
  }
  const resolve = query.resolve;
  const reject = query.reject;
  query.resolve = (x: unknown) => {
    try {
      send(rowsOf(x));
    } catch {
      // событие не собралось — ответ всё равно уходит
    }
    return resolve(x);
  };
  query.reject = (e: unknown) => {
    try {
      send(undefined, (e as { code?: unknown } | null)?.code);
    } catch {
      // как выше
    }
    return reject(e);
  };
}

const isTemplate = (a: unknown): a is TemplateStringsArray => Array.isArray(a) && Array.isArray((a as { raw?: unknown }).raw);

/**
 * Пул postgres.js (или зарезервированное соединение, транзакция), каждый запрос которого даёт событие sql: шаблон
 * sql`…`, unsafe(), а также соединения reserve() и транзакции begin()/savepoint(). Только при пороге debug — иначе тот
 * же объект. Значения параметров в событие не попадают.
 */
export function traceSql<S extends object>(sql: S, log: Log): S {
  if (!log.wants('sql')) return sql;
  const wrap = <X extends object>(target: X): X => new Proxy(target, {
    apply(t, self, args: unknown[]) {
      const r = Reflect.apply(t as unknown as (...a: unknown[]) => unknown, self, args);
      if (isTemplate(args[0])) watchQuery(log, r, args[0].reduce((a, s, i) => (i ? `${a}$${i}${s}` : s), ''), args.length - 1);
      return r;
    },
    get(t, p) {
      const v = Reflect.get(t, p, t) as unknown;
      if (typeof v !== 'function') return v;
      const fn = v as (...a: unknown[]) => unknown;
      if (p === 'unsafe') {
        return (text: string, params?: unknown[], o?: unknown) => {
          const r = fn.call(t, text, params, o);
          watchQuery(log, r, String(text), Array.isArray(params) ? params.length : 0);
          return r;
        };
      }
      if (p === 'reserve') return async (...a: unknown[]) => wrap((await fn.apply(t, a)) as object);
      if (p === 'begin' || p === 'savepoint') {
        return (...a: unknown[]) => fn.apply(t, a.map((x) => (typeof x === 'function'
          ? (tx: object) => (x as (tx: object) => unknown)(wrap(tx)) : x)));
      }
      return v;
    },
  });
  return wrap(sql);
}
