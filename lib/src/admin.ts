/**
 * Эксплуатация: maintain. Всё проверяет база: функция владельца 90-time.sql сама сверяет права
 * (letopis_allowed('letopis.maintain'): подключение по мастер-ключу — суперпользователь или роль, которая может стать
 * владельцем схемы, — либо право letopis.maintain у актора сессии по правилам System: сид даёт его консьержу).
 */
import { lerr, lmsg, optionsArg, shown, warnText } from './errors.js';
import { limitMs, runTx, txLimits, type Executor, type TxContext } from './tx.js';

export interface MaintainReport {
  /** Другой процесс уже обслуживает установку (держит строку-замок обслуживания): этот вызов ничего не делал. */
  skipped: boolean;
  /** Удалено сессий: истёкших и погашенных (выход, отзыв, смена пароля, отключение или удаление аккаунта). */
  sessions: number;
  /**
   * Удалено одноразовых секретов: кодов (вход `requestCode`, смена контакта) — истёкших, использованных, заменённых
   * новым и исчерпавших попытки — **и истёкших приглашений** (одно число на оба вида; погашенное приглашение считается,
   * когда истечёт его срок).
   */
  codes: number;
  /** Заполнение очереди сигналов PostgreSQL (0…1); больше половины — предупреждение. */
  queue: number;
}

/** Опции maintain(). */
export interface MaintainOptions {
  /**
   * Предел времени каждой порции (statement_timeout и lock_timeout её транзакции): целое число миллисекунд или строка
   * `'500ms'`, `'30s'`, `'5min'`, `'1h'`; 0 — без предела. По умолчанию — без предела: пределы роли консьержа
   * (`setup({ timeouts })`) на обслуживание не действуют.
   */
  timeout?: number | string;
}

const MAINTAIN_OPTIONS = { timeout: true } as const satisfies Record<keyof MaintainOptions, true>;

/** Строк каждого вида за одну порцию (транзакцию) обслуживания. */
const MAINTAIN_BATCH = 5000;

export interface AdminCtx {
  /** Схема в кавычках. */
  S: string;
  txc: TxContext;
  exec: Executor;
}

/**
 * Обслуживание: истёкшие и погашенные сессии, одноразовые коды, строки-замки удалённых семейств, отжившие счётчики
 * попыток входа и заполнение очереди сигналов — порциями: каждая порция — своя транзакция, не больше 5000 строк каждого
 * вида; порции идут, пока работа не кончится. Каждая порция короткая и укладывается в предел времени; удалённое
 * порцией остаётся удалённым, даже если следующую отменит предел, — большая очередь уменьшается от запуска к запуску.
 * Из нескольких процессов работает один: maintain() базы первым делом берёт строку-замок обслуживания (lock_try: for
 * update skip locked строки secret, которую посторонняя роль не займёт), и та снимается с фиксацией порции. Сеансовая
 * блокировка за пулом в режиме транзакций (PgBouncer) оставалась бы на серверном соединении, которое пул отдаёт другим
 * клиентам, — и обслуживание молча вставало бы (skipped у всех). Строку-замок держит другой процесс — skipped (если это
 * случилось на первой порции; позже — отчёт о сделанном).
 */
export async function maintain(a: AdminCtx, opts?: MaintainOptions): Promise<MaintainReport> {
  if (a.exec.explicit) throw lerr('time.maintain_in_tx');
  optionsArg('maintain', 'maintain(options)', opts, MAINTAIN_OPTIONS);
  const ms = limitMs(opts?.timeout ?? 0);
  if (ms === null) throw lerr('api.limit_value', { where: 'maintain', name: 'timeout', value: shown(opts?.timeout) });
  const report: MaintainReport = { skipped: false, sessions: 0, codes: 0, queue: 0 };
  for (let round = 0; ; round++) {
    const [{ r }] = await txLimits.run({ statementMs: ms, lockMs: ms },
      () => runTx(a.txc, (q) => q.unsafe(`select ${a.S}.maintain($1) as r`, [MAINTAIN_BATCH])));
    if (r === null) {
      if (round === 0) return { skipped: true, sessions: 0, codes: 0, queue: 0 };
      break;
    }
    const b = r as { sessions: number; codes: number; deleted?: number; queue: number; more?: boolean };
    report.sessions += b.sessions;
    report.codes += b.codes;
    report.queue = Number(b.queue);
    // круг ничего не удалил — дальше ходить незачем, даже если база ответила more
    if (!b.more || !b.deleted) break;
  }
  const warn = queueWarning(report.queue);
  // логгер задан — событие warning (time.signal_queue), иначе console.warn
  if (warn) warnText(warn, 'time.signal_queue', a.txc.log, { queue: report.queue });
  return report;
}

/** Предупреждение о заполненной очереди сигналов: больше половины — зависший слушатель. */
export function queueWarning(queue: number): string | null {
  return queue > 0.5 ? `letopis: ${lmsg('time.signal_queue', { pct: (queue * 100).toFixed(0) })}` : null;
}

/**
 * Короткая форма интервала — '500ms', '30s', '15m', '1h', '1d' (дробное число тоже) — в миллисекундах; другая строка —
 * null. Срок ttl ключей и сессий (auth.ts, ttlOf).
 */
export function shortIntervalMs(v: string): number | null {
  const m = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)$/.exec(v.trim());
  return m ? Number(m[1]) * { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2] as 'ms']! : null;
}
