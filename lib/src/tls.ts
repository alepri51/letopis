/**
 * Проверка строки подключения на сетевой риск: TLS без проверки сертификата к серверу не на этой машине (connect и
 * setup предупреждают).
 *
 * Как postgres.js (3.4) читает TLS из строки подключения: `sslmode=verify-full` (и любое значение, кроме `disable`,
 * `require`, `allow`, `prefer`) — проверка сертификата и имени сервера по хранилищу удостоверяющих центров Node.js
 * (свой центр — переменная окружения NODE_EXTRA_CA_CERTS); `sslrootcert=system` — то же; `require`, `allow`,
 * `prefer` — шифрование без проверки. Путь к файлу в `sslrootcert` postgres.js не читает: параметр уходит серверу как
 * настройка сеанса, и подключение отказывает.
 */

/** Режимы без проверки сертификата у postgres.js; остальные (verify-full, verify-ca, true) — с проверкой. */
const NO_VERIFY = new Set(['none', 'disable', 'false', 'require', 'allow', 'prefer']);

/** Хост — эта машина: пусто, localhost, 127.0.0.0/8, ::1, *.localhost, сокет Unix (путь). */
const isLocal = (h: string): boolean =>
  h === '' || h === 'localhost' || h.startsWith('/') || /^127\./.test(h) || h === '::1' || h.endsWith('.localhost');

/**
 * Подключение по сети без проверки сертификата сервера: хосты строки подключения (из адреса или из параметра `host`,
 * как у libpq; несколько — через запятую) — не только эта машина, а режим TLS (`sslmode`, `ssl`, окружение PGSSL) —
 * без проверки сертификата (нет, disable, require, allow, prefer) и `sslrootcert` — не system. null — риска нет или
 * строку не разобрать (её разбор — дело postgres.js).
 */
export function tlsRisk(dsn: string): { host: string; mode: string } | null {
  // хосты — как их разбирает postgres.js (parseUrl): между `://` и первым `/` или `?`, после `@`; несколько — через запятую
  let hostPart = '';
  let u: URL;
  try {
    hostPart = dsn.slice(dsn.indexOf('://') + 3).split(/[?/]/)[0] ?? '';
    hostPart = decodeURIComponent(hostPart.slice(hostPart.indexOf('@') + 1));
    u = new URL(dsn.replace(hostPart, hostPart.split(',')[0] ?? ''));
  } catch {
    return null;
  }
  // параметр host (форма libpq: postgres:///db?host=…) — тоже хост; адрес и параметр вместе — проверяем оба
  const fromParam = u.searchParams.get('host') ?? '';
  const raw = [hostPart, fromParam].filter(Boolean).join(',') || process.env.PGHOST || 'localhost';
  const hosts = raw.split(',').map((h) => h.trim()).filter(Boolean)
    .map((h) => (h.startsWith('/') ? h : h.replace(/^\[([^\]]*)\](:\d+)?$/, '$1').replace(/^([^:]*):\d+$/, '$1')));
  if (!hosts.length || hosts.every(isLocal)) return null;
  if (u.searchParams.get('sslrootcert') === 'system') return null;
  // окружение — как у postgres.js: PGSSL (PGSSLMODE он не читает)
  const mode = (u.searchParams.get('sslmode') ?? u.searchParams.get('ssl') ?? process.env.PGSSL ?? 'none').toLowerCase();
  if (!NO_VERIFY.has(mode)) return null;
  return { host: hosts.filter((h) => !isLocal(h)).join(','), mode };
}
