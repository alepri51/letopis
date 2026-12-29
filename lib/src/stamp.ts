/**
 * Ревизия и штамп движка (5.0, ADR 0001): то, что нужно и установщику (up.ts), и подключению (core.ts). Отдельно от
 * установщика, чтобы клиент (`letopis/client`) не загружал setup() и его зависимости.
 */
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { lerr, lmsg, type MsgKey } from './errors.js';
import { sqlCatalog } from './messages/index.js';

/** Каталог SQL пакета: модули core и auth, сиды, миграции. */
export const SQL_DIR = fileURLToPath(new URL('../sql/', import.meta.url));

/**
 * Первая ревизия движка, которую пакет открывает и обновляет: схема ниже неё или без штампа ревизии — отказ с подсказкой
 * demolish(). Поднимается только в мажоре (README, «Версии и совместимость»).
 */
export const FIRST_REVISION = 13;

/**
 * Отказ на схеме старой ревизии (0 — штампа ревизии нет): такой дом пакет не обновляет, его сносит demolish() и заново
 * строит setup(). build() зовёт её до любых изменений, connect() — до входа по ключу.
 */
export function refuseOld(schema: string, rev: number): void {
  if (rev < FIRST_REVISION) throw lerr('boot.schema_old', { schema, rev, want: FIRST_REVISION });
}

/**
 * Модули SQL (ADR 0001): `core` — база (данные, права, ключи и сессии), `auth` — вход (пароль, коды, приглашения, TOTP,
 * внешний вход); вход ставится только поверх базы и после неё.
 */
export const SQL_MODULES = ['core', 'auth'] as const;
export type SqlModule = typeof SQL_MODULES[number];

/**
 * Файлы движка по модулям и номеру: `core/10-core.sql` … `core/99-revision.sql`, затем `auth/10-login.sql` …; сиды
 * демо-домена сюда не входят. upTo — номер последнего файла базы (пошаговые проверки): с ним модуль входа не ставится.
 */
export async function engineFiles(upTo = 99, modules: readonly SqlModule[] = SQL_MODULES): Promise<string[]> {
  const out: string[] = [];
  for (const m of modules) {
    if (m !== 'core' && upTo < 99) continue;
    const files = (await readdir(join(SQL_DIR, m))).filter((f) => /^\d{2}-[a-z0-9.-]+\.sql$/.test(f)).sort();
    out.push(...files.filter((f) => m !== 'core' || Number(f.slice(0, 2)) <= upTo).map((f) => `${m}/${f}`));
  }
  return out;
}

/** Штамп движка: версия пакета и хэш файлов ядра (`99-revision.sql` пишет его в комментарий схемы). */
export interface EngineStamp {
  version: string;
  sql: string;
}

let stamp: EngineStamp | undefined;

/**
 * Штамп движка этого пакета. Хэш — по исходному тексту файлов ядра до подстановок (переводы строк — LF) и по каталогу
 * сообщений базы (разделы sql-*, подстановка @MESSAGES@): одна и та же сборка даёт один штамп при любых опциях
 * установки, а версия пакета без правок SQL и этих разделов штамп не меняет.
 */
export async function engineStamp(): Promise<EngineStamp> {
  if (stamp) return stamp;
  const h = createHash('sha256');
  for (const f of await engineFiles()) h.update(`${f}\n${(await readFile(join(SQL_DIR, f), 'utf8')).replace(/\r\n/g, '\n')}\n`);
  h.update(`@MESSAGES@\n${JSON.stringify(sqlCatalog())}\n`);
  const version = (createRequire(import.meta.url)('../package.json') as { version: string }).version;
  return (stamp = { version, sql: h.digest('hex').slice(0, 16) });
}

/** Сравнение версий semver (метаданные сборки не учитываются): меньше нуля, ноль, больше нуля. */
function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [core, pre] = v.split('+')[0].split(/-(.*)/s);
    return { core: core.split('.').map(Number), pre: pre ? pre.split('.') : [] };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) if ((x.core[i] ?? 0) !== (y.core[i] ?? 0)) return (x.core[i] ?? 0) - (y.core[i] ?? 0);
  if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length; // выпуск старше своих предварительных версий
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined || q === undefined) return p === undefined ? -1 : 1;
    if (p === q) continue;
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    if (pn && qn) return Number(p) - Number(q);
    if (pn !== qn) return pn ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

/**
 * Штамп схемы (комментарий схемы) против файлов ядра пакета — текст предупреждения или null. Ревизия та же, а
 * функции поставила другая версия движка: после обновления пакета не накатили setup().
 */
export async function stampDrift(schema: string, comment: string): Promise<string | null> {
  const code = await engineStamp().catch(() => null); // файлов ядра рядом со сборкой нет — сверять не с чем
  if (!code || /\bsql=([0-9a-f]+)/.exec(comment)?.[1] === code.sql) return null;
  const was = /\bengine=(\S+)/.exec(comment)?.[1];
  // схему обновила версия новее пакета — или в штампе нет версии (его правили руками: штамп setup() пишет всегда с
  // версией), другая сборка той же версии, другая версия
  const key: MsgKey = was && compareVersions(was, code.version) > 0 ? 'boot.stamp_newer'
    : !was ? 'boot.stamp_unknown' : was === code.version ? 'boot.stamp_other_build' : 'boot.stamp_other_version';
  return 'letopis: ' + lmsg(key, { schema, version: code.version, ...(was ? { was } : {}) });
}
