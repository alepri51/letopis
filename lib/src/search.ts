/**
 * Индексы поиска по части слова (`search` описания класса).
 *
 * Сравнение текста по шаблону (like, ilike) не помечено leakproof, поэтому под RLS PostgreSQL не берёт для него индекс:
 * поиск идёт через find_ids() (70-read.sql) — функцию владельца без RLS, которая сама проверяет права каждой строки.
 * Ей нужен частичный индекс pg_trgm на каждое поле поиска каждого класса: `(data->>'поле') gin_trgm_ops where class =
 * 'Класс'`. Строит его этот модуль — из setup() и letopis sync, по мастер-ключу: индекс на таблице владельца строится без
 * блокировки записи (`create index concurrently`) только вне транзакции и от роли владельца, а у программы со служебной
 * ролью дома таких прав нет. Набор индексов выводится из строк Class всех квартир: индекс есть — у какого-то класса с
 * этим именем поле в search; ни у одного — индекс снимается.
 */
import { createHash } from 'node:crypto';
import postgres from 'postgres';
import { lerr } from './errors.js';

/** Что сделала сверка индексов поиска. */
export interface SearchIndexReport {
  /** Построенные индексы: `Класс.поле`. */
  created: string[];
  /** Снятые индексы (поле ушло из search всех классов с этим именем): имя индекса. */
  dropped: string[];
}

const PREFIX = 'entity_search_';

const quoteIdent = (s: string) => `"${s.replace(/"/g, '""')}"`;
const quoteLiteral = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** Имя индекса поля поиска: префикс и хэш пары «класс, поле» — имя класса и поля может быть длинным и кириллическим. */
export function searchIndexName(cls: string, field: string): string {
  return PREFIX + createHash('md5').update(`${cls}\u0000${field}`).digest('hex').slice(0, 16);
}

/**
 * Сверить индексы поиска дома `schema` (полное имя схемы) со строками Class: недостающие построить, лишние и
 * недостроенные (прерванный `concurrently` оставляет индекс INVALID) снять. Соединение — мастер-ключ: расширение pg_trgm
 * ставит он, индексы — роль владельца схемы. Повтор ничего не меняет.
 */
export async function syncSearchIndexes(adminDsn: string, schema: string): Promise<SearchIndexReport> {
  const sql = postgres(adminDsn, { max: 1, onnotice: () => {} });
  const report: SearchIndexReport = { created: [], dropped: [] };
  const S = quoteIdent(schema);
  try {
    await sql.unsafe(`set statement_timeout = 0`);
    const [own] = await sql.unsafe<{ owner: string | null }[]>(
      `select pg_get_userbyid(nspowner) as owner from pg_namespace where nspname = $1`, [schema]);
    if (!own?.owner) return report;
    const owner = own.owner;
    await sql.unsafe(`set role ${quoteIdent(owner)}`);
    // поля поиска: развёрнутое описание (resolved) — с учётом предков; у абстрактного класса строк нет
    const want = await sql.unsafe<{ cls: string; field: string }[]>(`
      select distinct e.data->'resolved'->>'name' as cls, f.field
      from ${S}.entity e cross join lateral jsonb_array_elements_text(coalesce(e.data->'resolved'->'search', '[]')) f(field)
      where e.class = 'Class' and not coalesce((e.data->'resolved'->>'abstract')::boolean, false)
      order by 1, 2`);
    const have = await sql.unsafe<{ name: string; valid: boolean }[]>(`
      select c.relname as name, i.indisvalid as valid
      from pg_index i join pg_class c on c.oid = i.indexrelid join pg_class t on t.oid = i.indrelid
      join pg_namespace n on n.oid = t.relnamespace
      where n.nspname = $1 and t.relname = 'entity' and starts_with(c.relname, $2)`, [schema, PREFIX]);
    const wanted = new Map(want.map((w) => [searchIndexName(w.cls, w.field), w]));
    for (const h of have) {
      if (wanted.has(h.name) && h.valid) {
        wanted.delete(h.name);
        continue;
      }
      await sql.unsafe(`drop index concurrently if exists ${S}.${quoteIdent(h.name)}`);
      if (!wanted.has(h.name)) report.dropped.push(h.name);
    }
    if (!wanted.size) return report;
    // расширение — от мастер-ключа: у владельца схемы может не быть права CREATE в базе
    await sql.unsafe(`reset role`);
    let [ext] = await sql.unsafe<{ nsp: string }[]>(`
      select n.nspname as nsp from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pg_trgm'`);
    if (!ext) {
      try {
        await sql.unsafe(`create extension if not exists pg_trgm`);
      } catch (e) {
        throw lerr('boot.search_extension', { reason: (e as Error).message }, { cause: e });
      }
      [ext] = await sql.unsafe<{ nsp: string }[]>(`
        select n.nspname as nsp from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pg_trgm'`);
    }
    await sql.unsafe(`grant usage on schema ${quoteIdent(ext.nsp)} to ${quoteIdent(owner)}`).catch(() => {});
    await sql.unsafe(`set role ${quoteIdent(owner)}`);
    for (const [name, w] of wanted) {
      // выражение и условие — как в запросе find_ids: (e.data->>'поле') … and e.class = 'Класс'
      await sql.unsafe(`create index concurrently if not exists ${quoteIdent(name)} on ${S}.entity
        using gin ((data->>${quoteLiteral(w.field)}) ${quoteIdent(ext.nsp)}.gin_trgm_ops) where class = ${quoteLiteral(w.cls)}`);
      await sql.unsafe(`comment on index ${S}.${quoteIdent(name)} is ${quoteLiteral(`letopis search: ${w.cls}.${w.field}`)}`);
      report.created.push(`${w.cls}.${w.field}`);
    }
    return report;
  } finally {
    await sql.end({ timeout: 5 }).catch(() => {});
  }
}
