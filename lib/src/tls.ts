/**
 * Проверка строки подключения на сетевой риск: TLS без проверки сертификата к серверу не на этой машине (connect и
 * setup предупреждают).
 */

/**
 * Подключение по сети без проверки сертификата сервера: хост строки подключения — не эта машина (не localhost, не
 * 127.0.0.0/8, не ::1, не сокет Unix), а sslmode — не verify-full и не verify-ca. null — риска нет или строку не
 * разобрать (её разбор — дело postgres.js).
 */
export function tlsRisk(dsn: string): { host: string; mode: string } | null {
  let u: URL;
  try {
    u = new URL(dsn);
  } catch {
    return null;
  }
  const hosts = decodeURIComponent(u.hostname || process.env.PGHOST || 'localhost').replace(/^\[|\]$/g, '').split(',');
  const local = (h: string) => h === '' || h === 'localhost' || h.startsWith('/') || /^127\./.test(h) || h === '::1' || h.endsWith('.localhost');
  if (u.searchParams.has('host') && u.searchParams.get('host')!.startsWith('/')) return null;
  if (hosts.every((h) => local(h.split(':')[0]))) return null;
  const mode = (u.searchParams.get('sslmode') ?? u.searchParams.get('ssl') ?? process.env.PGSSLMODE ?? 'none').toLowerCase();
  if (mode === 'verify-full' || mode === 'verify-ca') return null;
  return { host: hosts.join(','), mode };
}
